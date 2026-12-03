// The last word on a stamp's cut: render it with every clip removed and refuse it if any ink
// lands outside its cell (audit N1). Run once per stamp at import (and for stamps imported
// before this check existed); the result is stored per stamp and both ways of making an
// envelope refuse a stamp that has not passed.
//
// Needs a canvas, so it runs in the renderer (document.createElement) or under Node with an
// injected createCanvas (@napi-rs/canvas in the tests and tools/check-crop.mjs).
import { buildStampAsset, StampCutError } from './cropstamp.js';
import { tokenize } from './pdfcontent.js';

const PAD_PT = 60;          // how far around the cell the render looks for stray ink
const EDGE_PT = 2;          // anti-aliasing slack along the cell edge
const INK = 230;            // a pixel darker than this in any channel is ink
export const CHECK_DPI = 150;

/** Remove clipping (W, W*) from a content stream, keeping everything else byte for byte. */
function unclip(bytes) {
  const ops = tokenize(bytes);
  const parts = [];
  let at = 0;
  for (const o of ops) {
    if (o.op !== 'W' && o.op !== 'W*') continue;
    parts.push(bytes.subarray(at, o.start));
    at = o.end;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
  let k = 0;
  for (const p of parts) { out.set(p, k); k += p.length; out[k++] = 32; }
  return out;
}

/** The asset with every clip gone, every form's bounds and the page widened by PAD_PT. */
async function unclippedCopy(assetBytes, rect, lib) {
  const { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFArray } = lib;
  const doc = await PDFDocument.load(assetBytes);
  const ctx = doc.context;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Form')) continue;
    const dict = {};
    for (const [k, v] of obj.dict.entries()) {
      const key = k.decodeText();
      if (!['Length', 'Filter', 'DecodeParms', 'BBox'].includes(key)) dict[key] = v;
    }
    dict.BBox = ctx.obj([-1e5, -1e5, 1e5, 1e5]);
    ctx.assign(ref, ctx.flateStream(unclip(lib.decodePDFRawStream(obj).decode()), dict));
  }
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(r => ctx.lookup(r)) : [contents];
  const raw = streams.map(s => (s instanceof PDFRawStream ? lib.decodePDFRawStream(s).decode() : s.getContents()));
  const joined = new Uint8Array(raw.reduce((n, c) => n + c.length + 1, 0));
  let k = 0;
  for (const c of raw) { joined.set(c, k); k += c.length; joined[k++] = 10; }
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(unclip(joined))));
  page.setMediaBox(rect.x - PAD_PT, rect.y - PAD_PT, rect.w + 2 * PAD_PT, rect.h + 2 * PAD_PT);
  page.node.delete(PDFName.of('CropBox'));
  if (!(page.node.Resources() instanceof PDFDict)) page.node.set(PDFName.of('Resources'), ctx.obj({}));
  return doc.save();
}

/**
 * Check one stamp. deps: { lib (pdf-lib), loadPdf (pdfx.js), createCanvas(w, h) }.
 * Returns { ok, reason, inkOutside, inkInside }.
 */
export async function checkStampCrop(sheetBytes, pageIndex, rect, { lib, loadPdf, createCanvas, dpi = CHECK_DPI }) {
  let asset;
  try { asset = await buildStampAsset(sheetBytes, pageIndex, rect, lib); }
  catch (e) {
    if (e instanceof StampCutError) return { ok: false, reason: e.message, inkOutside: null, inkInside: null };
    throw e;
  }
  const bytes = await unclippedCopy(asset.bytes, rect, lib);
  const doc = await loadPdf(new Uint8Array(bytes));
  const page = await doc.getPage(1);
  const scale = dpi / 72;
  const vp = page.getViewport({ scale });
  const w = Math.ceil(vp.width), h = Math.ceil(vp.height);
  const canvas = createCanvas(w, h);
  const ctx2 = canvas.getContext('2d', { willReadFrequently: true });
  ctx2.fillStyle = '#fff';
  ctx2.fillRect(0, 0, w, h);
  await page.render({ canvasContext: ctx2, viewport: vp }).promise;
  const data = ctx2.getImageData(0, 0, w, h).data;

  // The cell, in pixels, from the page's top-left corner (the page starts PAD_PT before it).
  const inner = {
    x0: (PAD_PT - EDGE_PT) * scale, y0: (PAD_PT - EDGE_PT) * scale,
    x1: (PAD_PT + rect.w + EDGE_PT) * scale, y1: (PAD_PT + rect.h + EDGE_PT) * scale,
  };
  let inkOutside = 0, inkInside = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (data[i] >= INK && data[i + 1] >= INK && data[i + 2] >= INK) continue;
    if (x >= inner.x0 && x < inner.x1 && y >= inner.y0 && y < inner.y1) inkInside++;
    else inkOutside++;
  }
  if (inkOutside) {
    return { ok: false, inkOutside, inkInside,
      reason: 'This stamp could not be cut cleanly from its sheet (ink from outside the stamp). '
        + 'It was not used. Keep the sheet and report it; nothing was printed.' };
  }
  if (!inkInside) {
    return { ok: false, inkOutside, inkInside,
      reason: 'This stamp came out blank when cut from its sheet. It was not used; nothing was printed.' };
  }
  return { ok: true, reason: null, inkOutside, inkInside };
}

/** In the renderer: a canvas from the page. */
export const domCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

/**
 * Check every stamp still waiting for its crop check and report the results to main.
 * api: window.api. deps: { lib, loadPdf, createCanvas }. onProgress(done, total) optional.
 * Returns { checked, failed }.
 */
export async function runPendingCropChecks(api, deps, onProgress = () => {}) {
  const pending = await api.crop.pending();
  const total = pending.reduce((n, s) => n + s.stamps.length, 0);
  let done = 0, failed = 0;
  for (const sheet of pending) {
    let bytes;
    try { bytes = new Uint8Array(await api.sheetBytes(sheet.storedPath)); }
    catch (e) {
      await api.crop.setVerified(sheet.stamps.map(s => ({ id: s.id, ok: false, note: `Sheet file missing: ${e.message}` })));
      failed += sheet.stamps.length; done += sheet.stamps.length; onProgress(done, total);
      continue;
    }
    const results = [];
    for (const s of sheet.stamps) {
      const r = await checkStampCrop(bytes, s.pageIndex, { x: s.x, y: s.y, w: s.w, h: s.h }, deps);
      results.push({ id: s.id, ok: r.ok, note: r.reason });
      if (!r.ok) failed++;
      onProgress(++done, total);
    }
    await api.crop.setVerified(results);
  }
  return { checked: done, failed };
}
