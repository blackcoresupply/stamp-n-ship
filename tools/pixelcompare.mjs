// Rendering a rectangle of a PDF page at 600 dpi and comparing two renders pixel by pixel.
// Shared by test:pixels and tools/check-crop.mjs --pixels. Node only (@napi-rs/canvas).
import { PDFDocument } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { composeEnvelope, layoutStamps } from '../renderer/lib/compose.js';

export const DPI = 600;

/** Render rect {x,y,w,h} (PDF space) of a page with its corner on pixel (0,0). */
export async function renderRect(bytes, pageIndex, rect, dpi = DPI) {
  const scale = dpi / 72;
  const doc = await loadPdf(bytes);
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const top = base.height - (rect.y + rect.h);
  const vp = page.getViewport({ scale, offsetX: -rect.x * scale, offsetY: -top * scale });
  const w = Math.floor(rect.w * scale), h = Math.floor(rect.h * scale);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

/** Pixels that differ (any channel by more than 8 of 255), ignoring a 2 px edge. */
export function compare(a, b) {
  let diff = 0, total = 0, worst = 0;
  for (let y = 2; y < a.h - 2; y++) for (let x = 2; x < a.w - 2; x++) {
    const i = (y * a.w + x) * 4;
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    worst = Math.max(worst, d);
    if (d > 8) diff++;
    total++;
  }
  return { diff, total, worst };
}

export const inked = img => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 128) n++; return n; };

/**
 * The app's output for one stamp at 100%, placed on a blank page the size of the sheet's page at
 * the very coordinates the stamp has on the sheet, compared with the sheet itself at 600 dpi.
 * Same geometry for the rasteriser, so every pixel must match. Returns { diff, total, worst, ink }.
 */
export async function stampPixelsVsSheet(sheetBytes, pageIndex, rect) {
  const sheet = await PDFDocument.load(sheetBytes);
  const { width, height } = sheet.getPage(pageIndex).getSize();
  const blankDoc = await PDFDocument.create();
  blankDoc.addPage([width, height]);
  const blank = await blankDoc.save();
  const placement = { scalePct: 100, anchor: 'top-right', marginRightMm: 2.0, marginTopMm: 1.3, gapMm: 3 };
  const home = layoutStamps(width, height, [rect], placement)[0];
  const out = await composeEnvelope({ envelopeBytes: blank, pageIndex: 0, placement,
    stamps: [{ sheetBytes, pageIndex, rect }], offset: { dx: rect.x - home.x, dy: rect.y - home.y } });
  const src = await renderRect(sheetBytes, pageIndex, rect);
  const got = await renderRect(out.bytes, 0, out.stampRects[0]);
  return { ...compare(src, got), ink: inked(src) };
}
