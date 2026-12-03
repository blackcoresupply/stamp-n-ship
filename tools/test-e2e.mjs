import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps, groupCells, guessProduct, hasStamp, looksLikeStampSheet, CELL_W, CELL_H, SEAL_INK_THRESHOLD } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope, parseFilename } from '../renderer/lib/envelope.js';
import { composeEnvelope, mergePdfs, collides, outsidePage, layoutStamps, overlapEachOther, MM } from '../renderer/lib/compose.js';
import { bestCombination, postageProblems, postageValue } from '../renderer/lib/combine.js';
import { PRODUCTS } from '../electron/postage.js';
import { findStampSheet, findEnvelopes, internationalFixture, OUT_DIR } from './locate.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';

const SHEETINFO = findStampSheet();
const SHEET = SHEETINFO.path;
console.log(`      stamp sheet: ${path.basename(SHEET)}${SHEETINFO.real ? ' (real)' : ' (generated fixture)'}`);
const ENVS = findEnvelopes(14);

let fails = 0;
const check = (name, cond, extra='') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) fails++;
};

/* ---------- 1. stamp sheet detection ---------- */
const sheetBytes = new Uint8Array(fs.readFileSync(SHEET));
const sheetDoc = await loadPdf(sheetBytes);
const det = await detectStamps(sheetDoc);
// The fixture is a 12-stamp half sheet. Real La Poste A4 sheets come as 12 (half page) or
// 24 (full page, 3 x 8 cells of 63.1 x 33.5 mm); both were seen in real data.
const SHEET_SIZES = SHEETINFO.real ? [12, 24] : [12];
check(`detects ${SHEET_SIZES.join(' or ')} stamps on the A4 sheet`, SHEET_SIZES.includes(det.cells.length), `got ${det.cells.length}`);
check('every stamp has an SD code', det.missingCodes === 0, `missing ${det.missingCodes}`);
check('no duplicate codes within the sheet', det.duplicateCodes.length === 0, det.duplicateCodes.join(','));
check('cell size is 63.1 x 33.5 mm',
  Math.abs(CELL_W/MM - 63.1) < 0.2 && Math.abs(CELL_H/MM - 33.5) < 0.2);
console.log('      codes:', det.cells.map(c => c.code).join(' '));
console.log('      cell[0] rect:', JSON.stringify(det.cells[0]).slice(0,120));
const prods = PRODUCTS.map(p => ({id:p[0],label:p[1],scope:p[2],tracked:p[3],weight_g:p[4],price_cents:p[5]}));
const guess = guessProduct(det.cells, prods);
check('product guess is domestic 20g tracked', guess.productId === 'FR-LVS-20', guess.productId);
check('guess reports what it actually read', guess.evidence.length >= 3,
  guess.evidence.map(e => `${e.label}=${e.value}`).join('; '));
check('tracked status is flagged as a guess when unchecked', /could not be checked/.test(guess.unreadable || ''));
check('a uniform sheet is not flagged as mixed', guess.mixed === false);
check('no geometry warning on a standard grid', !det.geometryWarning, det.geometryWarning || '');

/* ---------- 1b. classification of other postage types ---------- */
const intlBytes = new Uint8Array(fs.readFileSync(internationalFixture()));
const intlDoc = await loadPdf(intlBytes);
const intlDet = await detectStamps(intlDoc);
const intlGuess = guessProduct(intlDet.cells, prods);
check('international 100g sheet detects 12 stamps', intlDet.cells.length === 12, `${intlDet.cells.length}`);
check('international 100g sheet is classified correctly',
  intlGuess.productId === 'INT-LS-100', intlGuess.productId);
check('international sheet reads its weight limit',
  intlGuess.summary.weight === 100, `${intlGuess.summary.weight}`);
check('international sheet reads its destination',
  intlGuess.summary.destination === 'international', `${intlGuess.summary.destination}`);
check('the printed product name outranks the FRANCE country-of-issue line',
  intlGuess.productId.startsWith('INT-'), intlGuess.productId);

// cells must not overlap each other
let overlap = false;
for (let i=0;i<det.cells.length;i++) for (let j=i+1;j<det.cells.length;j++){
  const a=det.cells[i], b=det.cells[j];
  if (a.pageIndex===b.pageIndex && a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y) overlap=true;
}
check('detected cells do not overlap each other', !overlap);

/* ---------- 1c. mixed sheets are split by the postmark ---------- */
// detectSeals needs a canvas so it cannot run here; the seal reading is injected to test
// the grouping logic that decides what actually gets filed. Real seal detection is
// exercised through the app (SS_AUTOTEST) against a real mixed sheet.
{
  const half = Math.floor(det.cells.length / 2);
  const mixed = det.cells.map((c, n) => ({ ...c, tracked: n >= half, sealInk: n >= half ? 0.25 : 0 }));
  const groups = groupCells(mixed, prods);
  check('a mixed sheet splits into two groups', groups.length === 2, `${groups.length}`);
  const byTracked = Object.fromEntries(groups.map(g => [g.guess.summary.tracked ? 'T' : 'U', g]));
  check('each group keeps its own stamps',
    byTracked.U.cells.length === half && byTracked.T.cells.length === det.cells.length - half,
    `U=${byTracked.U.cells.length} T=${byTracked.T.cells.length}`);
  check('the untracked group is matched to an untracked product',
    byTracked.U.guess.productId === 'FR-LV-20', byTracked.U.guess.productId);
  check('the tracked group is matched to a tracked product',
    byTracked.T.guess.productId === 'FR-LVS-20', byTracked.T.guess.productId);
  check('a read postmark is not reported as a guess',
    !byTracked.T.guess.unreadable && !byTracked.U.guess.unreadable);
  check('the postmark reading appears in the evidence',
    byTracked.T.guess.evidence.some(e => e.label === 'Tracked' && /yes/.test(e.value)) &&
    byTracked.U.guess.evidence.some(e => e.label === 'Tracked' && /no/.test(e.value)));
  check('every stamp on the sheet lands in exactly one group',
    groups.reduce((n, g) => n + g.cells.length, 0) === mixed.length);
  check('ink threshold sits well clear of both readings',
    SEAL_INK_THRESHOLD > 0.01 && SEAL_INK_THRESHOLD < 0.2, `${SEAL_INK_THRESHOLD}`);
}
{
  // When the postmark cannot be checked at all, it must say so rather than assert.
  const g = groupCells(det.cells, prods);
  check('an unchecked sheet stays as one group', g.length === 1, `${g.length}`);
  check('an unchecked postmark is flagged as a guess', /could not be checked/.test(g[0].guess.unreadable || ''));
}

/* ---------- 2. envelope parsing ---------- */
// With SS_REAL_FILES=1, set SS_SENDER_NAME / SS_SENDER_POSTCODE to your own return address.
const settings = {
  sender_name: process.env.SS_SENDER_NAME || FIXTURE_SENDER.name,
  sender_postcode: process.env.SS_SENDER_POSTCODE || FIXTURE_SENDER.postcode,
};
check('found envelopes to test against', ENVS.length > 0, `${ENVS.length}`);
const analyses = [];
for (const f of ENVS) {
  if (!fs.existsSync(f)) { console.log('      (missing) ' + path.basename(f)); continue; }
  const doc = await loadPdf(new Uint8Array(fs.readFileSync(f)));
  const a = await analyseEnvelope(doc, 0, settings);
  const fn = parseFilename(path.basename(f));
  analyses.push({ f, a, fn, doc });
  console.log(`      ${path.basename(f)} -> order ${fn.orderId} | ${a.recipient.name} | ${a.recipient.postcode} ${a.recipient.city} | ${a.recipient.country} | lowConf=${a.lowConfidence}`);
}
check('all envelopes parsed a recipient name', analyses.every(x => x.a.recipient.name.length > 2));
check('all envelopes parsed a country', analyses.every(x => x.a.recipient.country.length > 2));
check('all envelopes parsed a postcode', analyses.every(x => /\d/.test(x.a.recipient.postcode)));
check('sender block identified on every envelope', analyses.every(x => x.a.senderBlock !== null));
check('recipient is never the sender', analyses.every(x => !x.a.recipient.name.toLowerCase().includes(settings.sender_name.toLowerCase())));
// Cardmarket uses C6 for small orders and C5 for bigger ones.
const KNOWN_SIZES = [[162, 114], [229, 162]];
check('every envelope is a known Cardmarket size', analyses.every(x =>
  KNOWN_SIZES.some(([w, h]) => Math.abs(x.a.pageWidth/MM - w) < 1 && Math.abs(x.a.pageHeight/MM - h) < 1)),
  [...new Set(analyses.map(x => `${(x.a.pageWidth/MM).toFixed(0)}x${(x.a.pageHeight/MM).toFixed(0)}`))].join(' '));
check('no envelope parsed as low confidence', analyses.every(x => !x.a.lowConfidence),
  analyses.filter(x => x.a.lowConfidence).map(x => path.basename(x.f)).join(' ') || 'none');
{
  // First run: no return address configured yet. The parser must still find the recipient.
  const blank = { sender_name: '', sender_postcode: '' };
  const res = [];
  for (const x of analyses) res.push({ x, b: await analyseEnvelope(x.doc, 0, blank) });
  check('recipient still found with no sender configured',
    res.every(({ x, b }) => b.recipient.name === x.a.recipient.name),
    res.filter(({ x, b }) => b.recipient.name !== x.a.recipient.name).map(({ x }) => path.basename(x.f)).join(' ') || 'all match');
}

/* ---------- 3. composition ---------- */
const placement = { scalePct: 146, anchor: 'top-right', marginRightMm: 2.0, marginTopMm: 1.3, gapMm: 3 };
const target = analyses[0];
const cell = det.cells[0];
const res = await composeEnvelope({
  envelopeBytes: new Uint8Array(fs.readFileSync(target.f)),
  pageIndex: 0,
  stamps: [{ sheetBytes, pageIndex: cell.pageIndex, rect: { x: cell.x, y: cell.y, w: cell.w, h: cell.h } }],
  placement,
});
const outDir = OUT_DIR;
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'test-composed.pdf');
fs.writeFileSync(outFile, res.bytes);
check('composed PDF written', fs.existsSync(outFile) && res.bytes.length > 1000, `${res.bytes.length} bytes`);

const r = res.stampRects[0];
console.log(`      stamp rect pt: x=${r.x.toFixed(1)} y=${r.y.toFixed(1)} w=${r.w.toFixed(1)} h=${r.h.toFixed(1)}`);
console.log(`      stamp size mm: ${(r.w/MM).toFixed(1)} x ${(r.h/MM).toFixed(1)}`);
check('stamp sits inside the page', !outsidePage(r, res.pageWidth, res.pageHeight));
check('stamp does not collide with any printed text',
  !collides(r, target.a.safeRects, 2), `keepOut=${target.a.safeRects.length}`);
check('default placement lands at the calibrated top-right position (within 2mm)',
  Math.abs(r.x - 192.1) < 6 && Math.abs(r.y - (323.15 - 142.7)) < 6,
  `expected ~x192.1 y180.5`);

/* ---------- 4. the envelope's own content survives composition ---------- */
import { pageText } from '../renderer/lib/pdfx.js';
const outDoc = await loadPdf(new Uint8Array(fs.readFileSync(outFile)));
const outText = (await pageText(outDoc, 0)).items.map(i => i.str).join(' ');
const want = [target.a.recipient.name, target.a.recipient.postcode, target.a.recipient.city,
              target.a.recipient.country, ...target.a.recipient.street];
check('every recipient line survives in the output text layer',
  want.every(w => !w || outText.includes(w)), want.filter(w => w && !outText.includes(w)).join(' | ') || 'none missing');
check('sender block survives too', outText.includes(settings.sender_name));
check('output is a single page', outDoc.numPages === 1);
check('output page size is unchanged',
  Math.abs(res.pageWidth - target.a.pageWidth) < 0.01 && Math.abs(res.pageHeight - target.a.pageHeight) < 0.01);
check('the SD code of the stamp used is present in the output', outText.includes(cell.code), cell.code);

/* ---------- 4-. only the stamp used is in the file, nothing hidden from the rest of the sheet ---------- */
const SD_RE = /SD\s*:?\s*([0-9A-Z]{11,20})/g;
const sdCodes = t => [...t.matchAll(SD_RE)].map(m => m[1]);
check('exactly one SD code in a one-stamp output', sdCodes(outText).length === 1 && sdCodes(outText)[0] === cell.code,
  sdCodes(outText).join(' '));
check('no text from the other stamps of the sheet', !det.cells.slice(1).some(c => outText.includes(c.code)));
check('the output stays small (no whole sheet inside)', res.bytes.length < 60000, `${res.bytes.length} bytes`);
{
  // Every cell of the sheet, including ones with neighbours on all sides, at 100%.
  let bad = [];
  for (const c of det.cells) {
    const o = await composeEnvelope({ envelopeBytes: new Uint8Array(fs.readFileSync(target.f)), pageIndex: 0,
      stamps: [{ sheetBytes, pageIndex: c.pageIndex, rect: { x: c.x, y: c.y, w: c.w, h: c.h } }],
      placement: { ...placement, scalePct: 100 } });
    const od = await loadPdf(new Uint8Array(o.bytes));
    const codes = sdCodes((await pageText(od, 0)).items.map(i => i.str).join(' '));
    const d = await detectStamps(od);
    const { width: w, height: h } = await pageText(od, 0);
    if (codes.length !== 1 || codes[0] !== c.code || looksLikeStampSheet(d, w, h)) bad.push(`${c.cellIndex}:${codes.join(',')}`);
  }
  check('every cell, at 100%: one SD code, its own, and never read as a sheet', !bad.length, bad.join(' ') || `${det.cells.length} cells`);
}
{
  // The stamp's own artwork (the DataMatrix stand-in, a filled 24 pt square, one per cell) is
  // kept as vector, and the other cells' squares are dropped.
  const { PDFDocument } = await import('pdf-lib');
  const pdflib = await import('pdf-lib');
  const { cropPageToRect, tokenize } = await import('../renderer/lib/cropstamp.js');
  const sheet = await PDFDocument.load(sheetBytes);
  const pg = sheet.getPage(cell.pageIndex);
  const st = cropPageToRect(pg, { x: cell.x, y: cell.y, w: cell.w, h: cell.h }, pdflib);
  const raw = pdflib.decodePDFRawStream(pg.node.Contents()).decode();
  const ops = tokenize(raw);
  const fills = ops.filter(o => o.op === 'f').length;
  check('crop keeps the stamp\'s own barcode square as vector, and only that one', fills === 1, `${fills} filled shapes`);
  check('crop drops the other stamps\' text', st.droppedText >= (det.cells.length - 1) * 5, `${st.droppedText} text runs dropped`);
}

/* ---------- 4a. a stamped envelope can never pass for a stamp sheet ---------- */
{
  const outDet = await detectStamps(outDoc);
  const { width: ow, height: oh } = await pageText(outDoc, 0);
  check('a stamped envelope is routed as an envelope, not a stamp sheet',
    looksLikeStampSheet(outDet, ow, oh) === false, `${outDet.cells.length} anchor(s), ${outDet.cells.filter(c => c.code).length} with SD`);
  check('the real sheet is routed as a stamp sheet', looksLikeStampSheet(det, 595.28, 841.89) === true);
}

/* ---------- 4b. already-stamped detection ---------- */
const plainDoc = await loadPdf(new Uint8Array(fs.readFileSync(target.f)));
check('a fresh Cardmarket envelope is not flagged as stamped', (await hasStamp(plainDoc, 0)) === false);
check('a composed envelope IS flagged as stamped', (await hasStamp(outDoc, 0)) === true);

/* ---------- 5. two stamps side by side ---------- */
const res2 = await composeEnvelope({
  envelopeBytes: new Uint8Array(fs.readFileSync(target.f)),
  pageIndex: 0,
  stamps: [0,1].map(i => ({ sheetBytes, pageIndex: det.cells[i].pageIndex,
    rect: { x: det.cells[i].x, y: det.cells[i].y, w: det.cells[i].w, h: det.cells[i].h } })),
  placement: { ...placement, scalePct: 100 },
});
fs.writeFileSync(path.join(outDir, 'test-two-stamps.pdf'), res2.bytes);
const [r0, r1] = res2.stampRects;
check('two stamps do not overlap each other',
  (r0.x + r0.w <= r1.x) || (r1.x + r1.w <= r0.x),
  `x0=${r0.x.toFixed(1)}..${(r0.x+r0.w).toFixed(1)} x1=${r1.x.toFixed(1)}..${(r1.x+r1.w).toFixed(1)}`);
check('both stamp rects stay on the page',
  res2.stampRects.every(x => !outsidePage(x, res2.pageWidth, res2.pageHeight)));
// Two full-size stamps anchored top-right reach across into the return address,
// which the validator must catch rather than silently print over it.
check('collision with the return address is detected for 2 x 100% stamps',
  res2.stampRects.some(x => collides(x, target.a.safeRects, 2)));
const t2 = (await pageText(await loadPdf(new Uint8Array(res2.bytes)), 0)).items.map(i => i.str).join(' ');
check('both SD codes present in the two-stamp output, and only those',
  t2.includes(det.cells[0].code) && t2.includes(det.cells[1].code) && sdCodes(t2).length === 2, sdCodes(t2).join(' '));

/* ---------- 6. merge for batch printing ---------- */
const merged = await mergePdfs([res.bytes, res2.bytes]);
fs.writeFileSync(path.join(outDir, 'test-merged.pdf'), merged);
const md = await loadPdf(new Uint8Array(merged));
check('merged batch PDF has one page per envelope', md.numPages === 2, `got ${md.numPages}`);
{
  // Audit C1: the output must not be a source of other stamps. Count what any reader can get
  // out of it, after the attack from the audit (every form's clip widened to the whole page).
  const pdflib = await import('pdf-lib');
  const widen = async (bytes) => {
    const d = await pdflib.PDFDocument.load(bytes);
    for (const [, obj] of d.context.enumerateIndirectObjects()) {
      if (obj.dict instanceof pdflib.PDFDict && obj.dict.lookup(pdflib.PDFName.of('Subtype')) === pdflib.PDFName.of('Form')) {
        obj.dict.set(pdflib.PDFName.of('BBox'), d.context.obj([-5000, -5000, 5000, 5000]));
      }
    }
    // and the pages too, or text pushed off the page would not be counted
    for (const pg of d.getPages()) { pg.setMediaBox(-5000, -5000, 10000, 10000); pg.node.delete(pdflib.PDFName.of('CropBox')); }
    return d.save();
  };
  const textOf = async (bytes) => {
    const d = await loadPdf(new Uint8Array(bytes));
    let t = '';
    for (let p = 0; p < d.numPages; p++) t += ' ' + (await pageText(d, p)).items.map(i => i.str).join(' ');
    return t;
  };
  const anchors = t => (t.match(/Timbre imprim/g) || []).length;
  for (const [label, bytes, want] of [['one-stamp envelope', res.bytes, [cell.code]],
    ['two-stamp envelope', res2.bytes, [det.cells[0].code, det.cells[1].code]],
    ['merged batch file', merged, [cell.code, det.cells[0].code, det.cells[1].code]]]) {
    const t = await textOf(await widen(bytes));
    const codes = sdCodes(t);
    check(`${label}, clip widened: only its own SD numbers (${want.length})`,
      codes.length === want.length && codes.slice().sort().join() === want.slice().sort().join(), codes.join(' '));
    check(`${label}, clip widened: one "Timbre imprimé" per stamp`, anchors(t) === want.length, `${anchors(t)}`);
    // Legal: nothing of Blackcore Supply on what the app prints (text, metadata, any stream).
    const d = await pdflib.PDFDocument.load(bytes, { updateMetadata: false });
    let all = t + [d.getTitle(), d.getAuthor(), d.getCreator(), d.getProducer(), d.getKeywords()].join(' ');
    for (const [, obj] of d.context.enumerateIndirectObjects()) {
      if (obj instanceof pdflib.PDFRawStream) {
        try { all += Buffer.from(pdflib.decodePDFRawStream(obj).decode()).toString('latin1'); } catch { all += ''; }
      } else all += obj.toString();
    }
    check(`${label}: no Blackcore name or URL anywhere in the file`, !/blackcore|black\s*core/i.test(all));
  }
}

/* ---------- 7. preview and output agree on placement ---------- */
{
  const pw = target.a.pageWidth, ph = target.a.pageHeight;
  const sizes = [0, 1].map(i => det.cells[i]);
  const pl = { ...placement, scalePct: 100 };
  const lay = layoutStamps(pw, ph, sizes, pl);
  check('layoutStamps gives the same rects as the composed PDF',
    lay.every((r, i) => ['x', 'y', 'w', 'h'].every(k => Math.abs(r[k] - res2.stampRects[i][k]) < 1e-6)));
  const off = { dx: -40, dy: -25 };
  const res3 = await composeEnvelope({
    envelopeBytes: new Uint8Array(fs.readFileSync(target.f)), pageIndex: 0,
    stamps: [{ sheetBytes, pageIndex: cell.pageIndex, rect: { x: cell.x, y: cell.y, w: cell.w, h: cell.h } }],
    placement, offset: off,
  });
  check('a drag offset moves the stamp by exactly that much',
    Math.abs(res3.stampRects[0].x - (r.x + off.dx)) < 1e-6 && Math.abs(res3.stampRects[0].y - (r.y + off.dy)) < 1e-6);
  check('overlapEachOther catches stacked stamps', overlapEachOther([lay[0], { ...lay[0], x: lay[0].x + 5 }]));
  check('overlapEachOther passes the default side-by-side layout', !overlapEachOther(lay));
}

/* ---------- 8. mixed 24-stamp sheet fixture ---------- */
{
  const { fileURLToPath } = await import('node:url');
  const mixedDoc = await loadPdf(new Uint8Array(fs.readFileSync(fileURLToPath(new URL('./fixtures/fixture-mixed-24.pdf', import.meta.url)))));
  const md = await detectStamps(mixedDoc);
  check('mixed sheet: all 24 stamps found', md.cells.length === 24, `${md.cells.length}`);
  check('mixed sheet: every SD number read and unique', md.missingCodes === 0 && md.duplicateCodes.length === 0);
  check('mixed sheet: standard grid, no geometry warning', !md.geometryWarning, md.geometryWarning || '');
}

/* ---------- 9. postage arithmetic ---------- */
{
  const P = Object.fromEntries(prods.map(p => [p.id, p]));
  const stamp = (id) => ({ ...P[id], product_id: id, product_label: P[id].label });
  const lvs20 = P['FR-LVS-20'], lv20 = P['FR-LV-20'], lvs100 = P['FR-LVS-100'];
  check('one matching stamp has no problems', postageProblems(lvs20, [stamp('FR-LVS-20')], 'domestic').length === 0);
  check('an untracked stamp for a tracked product is flagged',
    postageProblems(lvs20, [stamp('FR-LV-20')], 'domestic').some(t => /short|tracked/.test(t)));
  check('a domestic stamp on an international envelope is flagged',
    postageProblems(P['INT-LS-20'], [stamp('FR-LVS-20')], 'international').some(t => /domestic stamp/.test(t)));
  check('short postage is flagged', postageProblems(lvs100, [stamp('FR-LVS-20')], 'domestic').some(t => /short/.test(t)));
  check('postageValue adds up', postageValue([stamp('FR-LV-20'), stamp('FR-LVS-20')]) === lv20.price_cents + lvs20.price_cents);
  const stock = (list) => list.map(([id, n]) => ({ ...P[id], product_id: id, available: n }));
  const c1 = bestCombination(lvs100, stock([['FR-LVS-20', 5], ['FR-LV-20', 5]]), 3);
  check('combination reaches the price', c1 && c1.reduce((n, id) => n + P[id].price_cents, 0) >= lvs100.price_cents, JSON.stringify(c1));
  check('combination for a tracked product includes a tracked stamp', c1 && c1.some(id => P[id].tracked));
  check('combination respects the stamp cap', bestCombination(P['FR-LVS-500'], stock([['FR-LV-20', 9]]), 3) === null);
  check('combination respects stock', bestCombination(lvs100, stock([['FR-LVS-20', 1]]), 3) === null);
  check('combination never crosses scope', bestCombination(P['INT-LS-20'], stock([['FR-LVS-100', 4]]), 3) === null);
  const c2 = bestCombination(lv20, stock([['FR-LV-100', 2], ['FR-LV-20', 0]]), 3);
  check('combination falls back to one dearer stamp when that is the least overpayment', JSON.stringify(c2) === '["FR-LV-100"]', JSON.stringify(c2));
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
