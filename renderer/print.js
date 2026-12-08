// Hidden print page (electron/printwin.js, Windows printing): draws PDF pages with the app's own
// pdf.js at 600 dpi and shows each at its exact size in points, so Chromium prints it 1:1.
import { loadPdf } from './lib/pdfx.js';

const DPI = 600;
const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

window.__snsPrint = {
  /** Page sizes in points: [{ w, h }] (rotation applied). */
  async sizes(b64) {
    const doc = await loadPdf(bytesOf(b64));
    const out = [];
    for (let i = 0; i < doc.numPages; i++) {
      const vp = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      out.push({ w: vp.width, h: vp.height });
    }
    return out;
  },

  /** Draw these pages (0-based, all the same size) and set @page to that size. Returns { w, h, px }. */
  async prepare(b64, pages) {
    const doc = await loadPdf(bytesOf(b64));
    for (const old of document.querySelectorAll('img.pg')) { URL.revokeObjectURL(old.src); old.remove(); }
    let size = null;
    for (const i of pages) {
      const page = await doc.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: DPI / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const img = new Image();
      img.className = 'pg';
      img.src = URL.createObjectURL(blob);
      await img.decode();
      img.style.width = `${base.width}pt`; img.style.height = `${base.height}pt`;
      document.body.appendChild(img);
      size ||= { w: base.width, h: base.height, px: [canvas.width, canvas.height] };
    }
    document.getElementById('pagesize').textContent = `@page { size: ${size.w}pt ${size.h}pt; margin: 0; }`;
    return size;
  },
};
document.documentElement.dataset.ready = '1';
