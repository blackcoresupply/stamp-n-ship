// Build the final printable envelope with pdf-lib.
// The original envelope page is copied verbatim, so its text layer and geometry survive.
import { buildStampAsset } from './cropstamp.js';

const PDFLIB = typeof globalThis.PDFLib !== 'undefined' ? globalThis.PDFLib : await import('pdf-lib');
const { PDFDocument } = PDFLIB;

export const MM = 72 / 25.4;

/** Placement from the saved settings (strings), in the shape layoutStamps takes. */
export function placementFromSettings(s = {}) {
  return {
    scalePct: Number(s.stamp_scale_pct || 100),
    anchor: s.anchor || 'top-right',
    marginRightMm: Number(s.margin_right_mm || 2),
    marginTopMm: Number(s.margin_top_mm || 1.3),
    gapMm: Number(s.multi_gap_mm || 3),
  };
}

/**
 * Where each stamp goes on a page, in PDF space (origin bottom-left).
 * The single source of truth for placement: the preview and the final PDF both call it,
 * so what is shown is exactly what prints.
 *
 * sizes:     [{ w, h }]  stamp sizes at 100% (points)
 * placement: { scalePct, anchor, marginRightMm, marginTopMm, gapMm }
 * offset:    optional { dx, dy } in points applied to the whole group (user drag)
 * Stamps run right to left from the top-right corner (or left to right for 'top-left').
 */
export function layoutStamps(pageWidth, pageHeight, sizes, placement, offset = null) {
  const scale = (placement.scalePct || 100) / 100;
  const gap = (placement.gapMm ?? 3) * MM;
  const mr = (placement.marginRightMm ?? 2) * MM;
  const mt = (placement.marginTopMm ?? 1.3) * MM;
  const dx = offset ? offset.dx || 0 : 0, dy = offset ? offset.dy || 0 : 0;
  const rects = [];
  let cursorRight = pageWidth - mr, cursorLeft = mr;
  for (const s of sizes) {
    const w = s.w * scale, h = s.h * scale;
    let x;
    if (placement.anchor === 'top-left') { x = cursorLeft; cursorLeft += w + gap; }
    else { x = cursorRight - w; cursorRight = x - gap; }
    rects.push({ x: x + dx, y: pageHeight - mt - h + dy, w, h });
  }
  return rects;
}

/**
 * envelopeBytes, pageIndex: the marketplace envelope and which page of it
 * stamps:    [{ sheetBytes, pageIndex, rect:{x,y,w,h} }]  rect is in the sheet page's PDF space
 * placement: see layoutStamps
 * offset:    optional { dx, dy } group offset from the default position
 * Returns { bytes, stampRects:[{x,y,w,h}], pageWidth, pageHeight }
 */
export async function composeEnvelope({ envelopeBytes, pageIndex, stamps, placement, offset }) {
  const src = await PDFDocument.load(envelopeBytes);
  const out = await PDFDocument.create();
  const [page] = await out.copyPages(src, [pageIndex]);
  out.addPage(page);

  const pw = page.getWidth(), ph = page.getHeight();
  const rects = layoutStamps(pw, ph, stamps.map(s => s.rect), placement, offset);

  for (let i = 0; i < stamps.length; i++) {
    const s = stamps[i];
    // Never the sheet page: a standalone one-stamp page whose content is proved to hold
    // nothing outside the cell (cropstamp.js). Throws, and nothing is written, otherwise.
    const asset = await buildStampAsset(s.sheetBytes, s.pageIndex, s.rect, PDFLIB);
    const stampPage = (await PDFDocument.load(asset.bytes)).getPage(0);
    const bb = {
      left: s.rect.x, bottom: s.rect.y,
      right: s.rect.x + s.rect.w, top: s.rect.y + s.rect.h,
    };
    const embedded = await out.embedPage(stampPage, bb);
    const { x, y, w, h } = rects[i];
    page.drawPage(embedded, { x, y, width: w, height: h });
  }

  await out.flush();      // pdf-lib embeds pages lazily: do it now, then tidy up
  dropUnreachable(out);
  const bytes = await out.save({ useObjectStreams: false });
  return { bytes, stampRects: rects, pageWidth: pw, pageHeight: ph };
}

/**
 * Remove objects nothing in the document refers to. pdf-lib's embedPage leaves a copy of the
 * embedded page's content behind; it holds only the stamp's own content, but an output file
 * should carry each stamp once.
 */
export function dropUnreachable(doc) {
  const { PDFRef, PDFDict, PDFArray } = PDFLIB;
  const ctx = doc.context;
  const seen = new Set();
  const visit = (o) => {
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) return;
      seen.add(o.tag);
      visit(ctx.lookup(o));
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) visit(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) visit(v);
    } else if (o && o.dict instanceof PDFDict) {
      visit(o.dict);
    }
  };
  visit(ctx.trailerInfo.Root);
  visit(ctx.trailerInfo.Info);
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}

/** True if any two stamp rects overlap each other. */
export function overlapEachOther(rects) {
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) return true;
  }
  return false;
}

/** Merge already-composed single-page PDFs into one print job. */
export async function mergePdfs(list) {
  const out = await PDFDocument.create();
  for (const bytes of list) {
    const d = await PDFDocument.load(bytes);
    const pages = await out.copyPages(d, d.getPageIndices());
    pages.forEach(p => out.addPage(p));
  }
  return await out.save({ useObjectStreams: false });
}

/** Rect overlap test in PDF space, with a padding ring in mm. */
export function collides(stampRect, keepOut, padMm = 2) {
  const p = padMm * MM;
  const a = { x0: stampRect.x - p, y0: stampRect.y - p, x1: stampRect.x + stampRect.w + p, y1: stampRect.y + stampRect.h + p };
  for (const r of keepOut) {
    const b = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
    if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) return true;
  }
  return false;
}

export function outsidePage(rect, pw, ph) {
  return rect.x < 0 || rect.y < 0 || rect.x + rect.w > pw || rect.y + rect.h > ph;
}
