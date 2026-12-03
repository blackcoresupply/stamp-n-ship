// Detect individual stamps on a La Poste "Mon Timbre en Ligne" PDF.
//
// Calibrated against real La Poste sheets (Etiquette_Mtel_*.pdf, A4, 3x4 grid).
// Every La Poste online stamp prints the line "Timbre imprimé sur laposte.fr"
// at a fixed offset inside its own cell, so that line is the anchor: one hit = one stamp.
// Cell geometry is the size La Poste generates, 63.1 x 33.5 mm.
import { readSdCode, normaliseSdCode, sdCodeIssue } from './sdcode.js';
import { pageText, pageHasGraphics, rasterisePage } from './pdfx.js';

export const CELL_W = 178.74;   // pt  (63.1 mm)
export const CELL_H = 94.92;    // pt  (33.5 mm)
const ANCHOR_DX = 5.1;          // anchor x - cell left
const ANCHOR_DY = 5.77;         // anchor y - cell bottom
const ANCHOR_RE = /timbre\s+imprim[ée]\s+sur\s+laposte\.fr/i;

// La Poste prints the round COURRIER SUIVI postmark under "LA POSTE" and left of the
// Datamatrix. It is vector artwork, so it is invisible to text extraction — but the area is
// pure white when the stamp is untracked. Measuring ink there separates the two cleanly:
// on a real mixed sheet the untracked stamps read 0.000 and the tracked ones 0.249-0.254.
export const SEAL_PROBE = { x0: 0.55, x1: 0.76, y0: 0.22, y1: 0.56 };
export const SEAL_INK_THRESHOLD = 0.05;

/**
 * Fills in `tracked` and `sealInk` on each cell by rasterising each page once and
 * measuring ink in the postmark window. Needs a canvas, so it is a no-op under Node.
 */
export async function detectSeals(doc, cells) {
  if (typeof document === 'undefined') return cells;
  const byPage = new Map();
  for (const c of cells) {
    if (!byPage.has(c.pageIndex)) byPage.set(c.pageIndex, []);
    byPage.get(c.pageIndex).push(c);
  }
  for (const [pageIndex, list] of byPage) {
    let raster;
    try { raster = await rasterisePage(doc, pageIndex, 1240); }
    catch { continue; }                       // leave `tracked` undefined; the UI asks
    const { ctx, scale, pdfHeight } = raster;
    for (const c of list) {
      try {
        const left = (c.x + c.w * SEAL_PROBE.x0) * scale;
        const right = (c.x + c.w * SEAL_PROBE.x1) * scale;
        const topOfCell = pdfHeight - (c.y + c.h);
        const top = (topOfCell + c.h * SEAL_PROBE.y0) * scale;
        const bottom = (topOfCell + c.h * SEAL_PROBE.y1) * scale;
        const w = Math.max(1, Math.round(right - left));
        const h = Math.max(1, Math.round(bottom - top));
        const px = ctx.getImageData(Math.round(left), Math.round(top), w, h).data;
        let dark = 0, n = 0;
        for (let i = 0; i < px.length; i += 4) {
          const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (lum < 160) dark++;
          n++;
        }
        c.sealInk = n ? dark / n : 0;
        c.tracked = c.sealInk > SEAL_INK_THRESHOLD;
      } catch { /* leave undefined */ }
    }
  }
  return cells;
}

/**
 * A sheet can hold more than one product — a single purchase can come back as one A4 with
 * untracked stamps on the top half and tracked ones below. Each distinct kind is confirmed
 * separately, so they can never be filed as the same thing.
 */
export function groupCells(cells, products) {
  const map = new Map();
  for (const c of cells) {
    const key = [c.label || '', c.weight ?? '', c.destination || '',
                 c.tracked === undefined ? '?' : (c.tracked ? 'T' : 'U')].join('|');
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(c);
  }
  return [...map.entries()].map(([key, cs]) => ({
    key, cells: cs, guess: guessProduct(cs, products),
  }));
}

function textIn(items, rect) {
  return items.filter(i =>
    i.x >= rect.x - 2 && i.x <= rect.x + rect.w + 2 &&
    i.y >= rect.y - 2 && i.y <= rect.y + rect.h + 2);
}

/** Returns { pages:[{index,width,height,cells:[{cellIndex,x,y,w,h,code,label,weight,destination}]}] } */
export async function detectStamps(doc) {
  const pages = [];
  let running = 0;
  let pageInfo = {};
  for (let p = 0; p < doc.numPages; p++) {
    const { width, height, items } = await pageText(doc, p);
    const anchors = items.filter(i => ANCHOR_RE.test(i.str));
    const cells = [];

    for (const a of anchors) {
      const rect = {
        x: Math.round((a.x - ANCHOR_DX) * 100) / 100,
        y: Math.round((a.y - ANCHOR_DY) * 100) / 100,
        w: CELL_W, h: CELL_H,
      };
      const inside = textIn(items, rect);
      const joined = inside.map(i => i.str).join(' | ');

      // The SD number, joined across pieces and checked against the exact pattern (sdcode.js).
      // Without an "SD" label, a single piece that is a whole valid code is taken. Anything
      // else leaves the stamp without a code, and a stamp without a code is never imported.
      let code = readSdCode(inside.map(i => i.str));
      if (!code) {
        const bare = [...new Set(inside.map(i => normaliseSdCode(i.str)).filter(Boolean))];
        if (bare.length === 1) code = bare[0];
      }
      const weightM = joined.match(/Max\s*(\d+)\s*(g|kg)/i);
      const weight = weightM
        ? Number(weightM[1]) * (weightM[2].toLowerCase() === 'kg' ? 1000 : 1)
        : null;
      const labelM = joined.match(/(Lettre\s+[A-Za-zÀ-ÿ]+)/i);
      const destination = /INTERNATIONAL|MONDE|EUROPE/i.test(joined) ? 'international'
                        : /FRANCE/i.test(joined) ? 'domestic' : null;

      cells.push({
        cellIndex: running++, pageIndex: p,
        ...rect, code,
        // Why there is no code: 'missing' or 'unrecognised' (a number of a shape never seen).
        codeIssue: code ? null : sdCodeIssue(inside.map(i => i.str)),
        label: labelM ? labelM[1] : null,
        weight, destination, rawText: joined,
      });
    }

    // Reading order: top row first, then left to right.
    cells.sort((a, b) => (b.y - a.y) || (a.x - b.x));

    // Derive the real grid pitch so a sheet with a different stamp size is noticed
    // rather than silently cropped with the domestic geometry.
    const uniq = (vals) => {
      const out = [];
      for (const v of vals.slice().sort((a, b) => a - b)) {
        if (!out.length || Math.abs(v - out[out.length - 1]) > 6) out.push(v);
      }
      return out;
    };
    const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
    const diffs = (a) => a.slice(1).map((v, i) => v - a[i]);
    const cols = uniq(cells.map(c => c.x)), rows = uniq(cells.map(c => c.y));
    pageInfo = {
      columns: cols.length, rows: rows.length,
      colPitch: cols.length > 1 ? med(diffs(cols)) : null,
      rowPitch: rows.length > 1 ? med(diffs(rows)) : null,
    };
    cells.forEach((c, i) => { c.cellIndex = i + (pages.length ? pages[pages.length - 1].offset : 0); });
    pages.push({ index: p, width, height, cells, offset: 0, ...pageInfo });
  }
  // Global cell numbering across pages
  let n = 0;
  for (const pg of pages) for (const c of pg.cells) c.cellIndex = n++;

  const all = pages.flatMap(p => p.cells);
  const dupes = [];
  const seen = new Map();
  for (const c of all) {
    if (!c.code) continue;
    if (seen.has(c.code)) dupes.push(c.code);
    seen.set(c.code, c);
  }
  // Known-good geometry measured from real Lettre Verte sheets. A different pitch means a
  // different stamp size, which the fixed cell size would crop wrongly.
  const KNOWN_COL_PITCH = 187.1, KNOWN_ROW_PITCH = 96.1;
  const pg = pages.find(p => p.cells.length) || {};
  const geometryWarning =
    (pg.colPitch && Math.abs(pg.colPitch - KNOWN_COL_PITCH) > 3) ||
    (pg.rowPitch && Math.abs(pg.rowPitch - KNOWN_ROW_PITCH) > 3)
      ? `This sheet's grid spacing (${(pg.colPitch || 0).toFixed(0)} x ${(pg.rowPitch || 0).toFixed(0)} pt) `
        + `differs from the Lettre Verte sheets this was measured against `
        + `(${KNOWN_COL_PITCH} x ${KNOWN_ROW_PITCH} pt). Check the stamp preview is framed correctly before importing.`
      : null;

  return {
    pages, cells: all,
    duplicateCodes: [...new Set(dupes)],
    missingCodes: all.filter(c => !c.code).length,
    geometryWarning,
    summary: summarise(all),
  };
}

/** What the stamps themselves actually say. Everything here is read, never assumed. */
function summarise(cells) {
  const vals = (f) => [...new Set(cells.map(f).filter(v => v !== null && v !== undefined))];
  const weights = vals(c => c.weight);
  const dests = vals(c => c.destination);
  const labels = vals(c => c.label && c.label.toLowerCase());
  const trackedVals = vals(c => c.tracked);
  return {
    tracked: trackedVals.length === 1 ? trackedVals[0] : null,
    trackedMixed: trackedVals.length > 1,
    sealInk: cells.length && cells[0].sealInk !== undefined
      ? cells.reduce((a, c) => a + (c.sealInk || 0), 0) / cells.length : null,
    count: cells.length,
    weight: weights.length === 1 ? weights[0] : null,
    weightsMixed: weights.length > 1,
    destination: dests.length === 1 ? dests[0] : null,
    destinationsMixed: dests.length > 1,
    label: labels.length === 1 ? labels[0] : null,
    labelsMixed: labels.length > 1,
    codes: cells.map(c => c.code).filter(Boolean),
  };
}

/**
 * Is this PDF a stamp sheet (rather than an envelope)? Only stamps with a readable SD number
 * count. A stamped envelope still carries the anchor text of its stamp (and invisibly of the
 * other stamps on the same sheet), but the SD numbers fall outside the cells the detector
 * expects, so it never qualifies and can never be re-imported as fresh postage.
 */
export function looksLikeStampSheet(det, width, height) {
  const coded = det.cells.filter(c => c.code).length;
  return coded >= 2 || (coded === 1 && width < 250 && height < 250);
}

/**
 * Cheap check for "this envelope already carries a stamp".
 * A composed envelope keeps the La Poste anchor line in its text layer, so its
 * presence on a page that is not a stamp sheet means the envelope was already stamped.
 */
export async function hasStamp(doc, pageIndex = 0) {
  const { items } = await pageText(doc, pageIndex);
  if (items.some(i => ANCHOR_RE.test(i.str))) return true;
  // Fallback for envelopes whose text layer was mangled by another tool (e.g. re-saved
  // through Preview): a fresh Cardmarket envelope paints no images or forms at all,
  // so any graphic on the page means something was pasted onto it.
  return await pageHasGraphics(doc, pageIndex);
}

/**
 * Best guess at which postage product a sheet is, plus the evidence behind it.
 *
 * Weight and destination are printed as real text and are read directly.
 * Tracked vs untracked CANNOT be determined: the "COURRIER SUIVI" postmark is vector
 * artwork, not text, so it never appears in the text layer. That is why the import
 * step always asks for confirmation.
 */
export function guessProduct(cells, products) {
  const sum = summarise(cells);
  const evidence = [];
  const unknown = [];

  if (sum.label) evidence.push({ label: 'Printed on the stamp', value: capitalise(sum.label) });
  else if (sum.labelsMixed) evidence.push({ label: 'Printed on the stamp', value: 'mixed — this sheet has more than one product on it' });

  if (sum.weight) evidence.push({ label: 'Weight limit', value: `Max ${sum.weight} g` });
  else if (sum.weightsMixed) evidence.push({ label: 'Weight limit', value: 'mixed across the sheet' });
  else unknown.push('weight');

  if (sum.destination) evidence.push({ label: 'Destination', value: sum.destination === 'domestic' ? 'France (domestic)' : 'International' });
  else if (sum.destinationsMixed) evidence.push({ label: 'Destination', value: 'mixed across the sheet' });
  else unknown.push('destination');

  if (sum.tracked === true) {
    evidence.push({ label: 'Tracked', value: 'yes — COURRIER SUIVI postmark found on every stamp' });
  } else if (sum.tracked === false) {
    evidence.push({ label: 'Tracked', value: 'no — no COURRIER SUIVI postmark' });
  } else if (sum.trackedMixed) {
    evidence.push({ label: 'Tracked', value: 'mixed — split into groups' });
  } else {
    unknown.push('tracked');
  }

  evidence.push({ label: 'Stamps found', value: `${sum.count}, ${new Set(sum.codes).size} unique SD number(s)` });

  const byLabel = sum.label
    ? (/international|monde|world/.test(sum.label) ? 'international'
      : /verte|prioritaire|ecopli|turquoise/.test(sum.label) ? 'domestic' : null)
    : null;
  const scope = byLabel || sum.destination || 'domestic';
  const weight = sum.weight || 20;
  const pool = products.filter(p => p.scope === scope && p.weight_g >= weight)
                       .sort((a, b) => a.weight_g - b.weight_g);
  // Match the seal reading when there is one; otherwise assume tracked and let the
  // user correct it in the confirmation step.
  const wantTracked = sum.tracked === false ? 0 : 1;
  const matching = pool.filter(p => p.tracked === wantTracked);
  const productId = (matching[0] || pool[0] || products[0] || {}).id || null;

  return {
    productId,
    evidence,
    unknown,
    mixed: sum.labelsMixed || sum.weightsMixed || sum.destinationsMixed || sum.trackedMixed,
    unreadable: sum.tracked === null && !sum.trackedMixed
      ? 'The COURRIER SUIVI postmark could not be checked on this file, so tracked or '
        + 'untracked is a guess. Confirm it yourself.'
      : null,
    summary: sum,
  };
}

const capitalise = (t) => t.charAt(0).toUpperCase() + t.slice(1);
