// Thin wrapper around pdf.js for reading + rendering.
// Uses the legacy build so the same module also runs under Node for the test harness.
import * as pdfjsLib from '../../node_modules/pdfjs-dist/legacy/build/pdf.mjs';

const isBrowser = typeof window !== 'undefined';
if (isBrowser) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    new URL('../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
}
// Metrics for the 14 standard PDF fonts, which marketplace envelopes use without embedding.
// In the browser it is a URL; under Node pdf.js reads it as a file path.
const fontsUrl = new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url);
const STANDARD_FONTS = isBrowser ? fontsUrl.href
  : (await import('node:url')).fileURLToPath(fontsUrl).replace(/[\\/]?$/, '/');

export async function loadPdf(bytes) {
  // pdf.js takes ownership of the buffer it is handed and can detach it, which
  // would leave the caller's copy empty. Always give it a private copy.
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  const data = new Uint8Array(view);
  return await pdfjsLib.getDocument({
    data, isEvalSupported: false, standardFontDataUrl: STANDARD_FONTS,
  }).promise;
}

/** Text items for a page in PDF user space (origin bottom-left). */
export async function pageText(doc, pageIndex) {
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = it.transform;
    const size = Math.hypot(t[2], t[3]) || Math.abs(t[3]) || 10;
    items.push({
      str: it.str, x: t[4], y: t[5],
      w: it.width || 0, h: it.height || size, size,
      vertical: Math.abs(t[1]) > Math.abs(t[0]),
    });
  }
  return { width: vp.width, height: vp.height, items };
}

/** True if the page paints any image or form XObject. A fresh Cardmarket envelope paints none. */
export async function pageHasGraphics(doc, pageIndex) {
  const page = await doc.getPage(pageIndex + 1);
  const ops = await page.getOperatorList();
  const OPS = pdfjsLib.OPS;
  const marks = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject,
                         OPS.paintImageXObjectRepeat, OPS.paintJpegXObject,
                         OPS.paintFormXObjectBegin]);
  return ops.fnArray.some(fn => marks.has(fn));
}

export async function renderPage(doc, pageIndex, canvas, cssWidth) {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const dpr = window.devicePixelRatio || 1;
  const scale = cssWidth / base.width;
  const vp = page.getViewport({ scale: scale * dpr });
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  canvas.style.width = cssWidth + 'px';
  canvas.style.height = Math.round(base.height * scale) + 'px';
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  return { scale, pdfWidth: base.width, pdfHeight: base.height };
}

export const MM = 72 / 25.4;
export const ptToMm = (pt) => pt / MM;
export const mmToPt = (mm) => mm * MM;

/** Render just a rectangle of a page (PDF space, origin bottom-left) into a canvas. */
/** Rasterise a whole page once into a detached canvas, for pixel probing. */
export async function rasterisePage(doc, pageIndex, targetWidthPx = 1240) {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const scale = targetWidthPx / base.width;
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { canvas, ctx, scale, pdfWidth: base.width, pdfHeight: base.height };
}

export async function renderRegion(doc, pageIndex, rect, canvas, cssWidth) {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const dpr = window.devicePixelRatio || 1;
  const scale = (cssWidth / rect.w) * dpr;
  const topLeftY = base.height - (rect.y + rect.h);
  const vp = page.getViewport({ scale, offsetX: -rect.x * scale, offsetY: -topLeftY * scale });
  canvas.width = Math.round(rect.w * scale);
  canvas.height = Math.round(rect.h * scale);
  canvas.style.width = cssWidth + 'px';
  canvas.style.height = Math.round(cssWidth * rect.h / rect.w) + 'px';
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
}
