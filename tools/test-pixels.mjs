// The stamp must reach the envelope pixel for pixel: at 100% no scaling, rotation, colour
// change or lossy re-encoding, and nothing drawn over it. Renders the stamp's cell from the
// sheet and the stamp area of the output at 600 dpi on the same pixel grid and compares them.
//
// Strict check: the stamp is placed on a blank A4 page at the very coordinates it has on the
// sheet, so the rasteriser sees the same geometry: every pixel must match. At a real envelope
// position the rasteriser anti-aliases glyph edges a little differently (measured: 9 of 1.17 M
// pixels on one cell, same with or without the crop), so there only that much is tolerated.
const NOISE = 0.0001;   // fraction of pixels that may differ at a moved position
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { DPI, renderRect, compare, inked, stampPixelsVsSheet } from './pixelcompare.mjs';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { composeEnvelope, layoutStamps, MM } from '../renderer/lib/compose.js';
import { buildEnvelope, resolveSize } from '../renderer/lib/makeenvelope.js';
import { findStampSheet, findEnvelopes } from './locate.mjs';

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };

const sheetBytes = new Uint8Array(fs.readFileSync(findStampSheet().path));
const det = await detectStamps(await loadPdf(sheetBytes));
const envBytes = new Uint8Array(fs.readFileSync(findEnvelopes()[0]));
const placement = { scalePct: 100, anchor: 'top-right', marginRightMm: 2.0, marginTopMm: 1.3, gapMm: 3 };

for (const cell of [det.cells[0], det.cells[4]]) {
  const rect = { x: cell.x, y: cell.y, w: cell.w, h: cell.h };
  const src = await renderRect(sheetBytes, cell.pageIndex, rect);

  const out = await composeEnvelope({ envelopeBytes: envBytes, pageIndex: 0,
    stamps: [{ sheetBytes, pageIndex: cell.pageIndex, rect }], placement });
  const r = out.stampRects[0];
  check(`cell ${cell.cellIndex}: placed at exactly its own size at 100%`,
    Math.abs(r.w - cell.w) < 1e-6 && Math.abs(r.h - cell.h) < 1e-6, `${r.w.toFixed(2)} x ${r.h.toFixed(2)} pt`);
  const c = compare(src, await renderRect(out.bytes, 0, r));
  check(`cell ${cell.cellIndex}: on the envelope, the stamp matches the sheet at ${DPI} dpi (anti-aliasing only)`,
    c.diff <= c.total * NOISE, `${c.diff} of ${c.total} pixels differ, worst ${c.worst}/255`);

  const a4 = await PDFDocument.create();
  a4.addPage([595.28, 841.89]);
  const blank = await a4.save();
  const home = layoutStamps(595.28, 841.89, [rect], placement)[0];
  const same = await composeEnvelope({ envelopeBytes: blank, pageIndex: 0,
    stamps: [{ sheetBytes, pageIndex: cell.pageIndex, rect }], placement,
    offset: { dx: rect.x - home.x, dy: rect.y - home.y } });
  const s0 = same.stampRects[0];
  check(`cell ${cell.cellIndex}: test setup puts the stamp at its sheet coordinates`,
    Math.abs(s0.x - rect.x) < 1e-6 && Math.abs(s0.y - rect.y) < 1e-6, `${s0.x.toFixed(2)},${s0.y.toFixed(2)}`);
  const cs = compare(src, await renderRect(same.bytes, 0, s0));
  check(`cell ${cell.cellIndex}: at the same coordinates every pixel of the stamp is identical (${DPI} dpi)`,
    cs.diff === 0 && cs.worst === 0, `${cs.diff} differ, worst ${cs.worst}/255`);
  check(`cell ${cell.cellIndex}: the comparison sees the stamp's ink`, inked(src) > 1000, `${inked(src)} dark pixels`);

  const c6 = resolveSize({ size: 'C6' });
  const slots = layoutStamps(c6.widthMm * MM, c6.heightMm * MM, [rect], placement);
  const made = await buildEnvelope({ size: 'C6', sender: { name: 'Alex Martin', line1: "12 Rue de l'Exemple Fictif",
    postcode: '75001', city: 'PARIS' },
    recipient: { name: 'Sam Test', line1: '3 Avenue Imaginaire', postcode: '69002', city: 'LYON' } },
    slots, 2).catch(e => ({ error: e }));
  if (made.error) { check('mode B envelope built for the pixel check', false, String(made.error)); continue; }
  const outB = await composeEnvelope({ envelopeBytes: made.bytes, pageIndex: 0,
    stamps: [{ sheetBytes, pageIndex: cell.pageIndex, rect }], placement });
  const cb = compare(src, await renderRect(outB.bytes, 0, outB.stampRects[0]));
  check(`cell ${cell.cellIndex}: a created (mode B) envelope carries the stamp pixel for pixel too`,
    cb.diff <= cb.total * NOISE, `${cb.diff} of ${cb.total} pixels differ, worst ${cb.worst}/255`);
}

/* the same on sheets whose text is encoded the ways real PDF writers do it */
{
  const { ENCODED, encodedPath } = await import('./make-encoded-fixtures.mjs');
  for (const name of ENCODED) {
    const bytes = new Uint8Array(fs.readFileSync(encodedPath(name)));
    const c = (await detectStamps(await loadPdf(bytes))).cells[4];
    const r = await stampPixelsVsSheet(bytes, c.pageIndex, { x: c.x, y: c.y, w: c.w, h: c.h });
    check(`${name}-encoded sheet: at the same coordinates every pixel of the stamp is identical (${DPI} dpi)`,
      r.diff === 0 && r.ink > 1000, `${r.diff} differ, ${r.ink} dark pixels`);
  }
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
