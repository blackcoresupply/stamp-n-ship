'use strict';
// Printing a PDF through Chromium at actual size (Windows; see electron/print.js for why).
// A hidden, sandboxed window (renderer/print.html) draws the pages with the app's pdf.js at
// 600 dpi; webContents.print then prints them with the page size set to the PDF page's exact
// size in microns, no margins and scale 100, silently to the chosen printer. Pages of another
// size go in their own job. printToPdf does the same into a PDF, so tests can check the size.
const fs = require('fs');
const { ptToMicrons } = require('./print');

const CHUNK = 10;      // pages drawn and printed per job, to keep memory bounded on big batches

/** Consecutive pages of the same size, at most CHUNK per group: [{ pages, w, h }]. */
function groupPages(sizes, chunk = CHUNK) {
  const groups = [];
  sizes.forEach((s, i) => {
    const g = groups[groups.length - 1];
    if (g && g.pages.length < chunk && Math.abs(g.w - s.w) < 0.01 && Math.abs(g.h - s.h) < 0.01) g.pages.push(i);
    else groups.push({ pages: [i], w: s.w, h: s.h });
  });
  return groups;
}

function createChromiumPrinter({ BrowserWindow, pageFile }) {
  async function withWindow(fn) {
    const w = new BrowserWindow({ show: false, width: 900, height: 700,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false } });
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      await w.loadFile(pageFile);
      await w.webContents.executeJavaScript('new Promise(r => { const t = () => window.__snsPrint ? r() : setTimeout(t, 20); t(); })');
      return await fn(w);
    } finally { if (!w.isDestroyed()) w.destroy(); }
  }
  const call = (w, name, ...args) => w.webContents.executeJavaScript(`window.__snsPrint.${name}(...${JSON.stringify(args)})`);

  /** Each group of pages as one job, through `job(w, size)`. */
  async function eachGroup(file, job) {
    const b64 = fs.readFileSync(file).toString('base64');
    return withWindow(async (w) => {
      const out = [];
      for (const g of groupPages(await call(w, 'sizes', b64))) {
        const size = await call(w, 'prepare', b64, g.pages);
        out.push(await job(w, size, g));
      }
      return out;
    });
  }

  /** Print silently to deviceName at actual size. Resolves when every job is handed to the printer. */
  function printFile(file, { deviceName, copies = 1 }) {
    return eachGroup(file, (w, size) => new Promise((resolve, reject) => {
      w.webContents.print({
        silent: true, deviceName, copies, printBackground: true, color: true, landscape: false,
        margins: { marginType: 'none' }, scaleFactor: 100,
        pageSize: { width: ptToMicrons(size.w), height: ptToMicrons(size.h) },
      }, (ok, reason) => (ok ? resolve(size) : reject(new Error(`The printer did not take the job: ${reason || 'unknown reason'}.`))));
    }));
  }

  /** The same pages as PDFs (one per job), with the same size settings, for tests. */
  function printToPdf(file) {
    return eachGroup(file, async (w, size, g) => ({
      size, pages: g.pages.length,
      bytes: await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, landscape: false,
        margins: { top: 0, bottom: 0, left: 0, right: 0 }, pageSize: { width: size.w / 72, height: size.h / 72 } }),
    }));
  }

  return { printFile, printToPdf };
}

module.exports = { CHUNK, groupPages, createChromiumPrinter };
