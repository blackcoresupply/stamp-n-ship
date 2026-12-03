// Cutting one stamp out of a sheet's content stream (renderer/lib/cropstamp.js): the awkward
// corners of PDF content syntax on hand-written streams, then the single-stamp asset and the
// proof that refuses anything it cannot show to be clean. Plain Node.
import fs from 'node:fs';
import * as pdflib from 'pdf-lib';
import { tokenize, planCrop, applyCrop, buildStampAsset, StampCutError } from '../renderer/lib/cropstamp.js';
import { loadPdf, pageText } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { composeEnvelope, mergePdfs, placementFromSettings } from '../renderer/lib/compose.js';
import { checkStampCrop } from '../renderer/lib/cropcheck.js';
import { nodeCropDeps } from './cropcheck-node.mjs';
import { scanPdf } from './pdfscan.mjs';
import { ADVERSARIAL, adversarialPath } from './make-adversarial-fixtures.mjs';
import { ENCODED, encodedPath } from './make-encoded-fixtures.mjs';

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const enc = s => Uint8Array.from(s, ch => ch.charCodeAt(0));
const dec = b => String.fromCharCode(...b);
const CELL = { x0: 0, y0: 0, x1: 100, y1: 50 };
const asX = (box) => (name) => { const b = box(name); return b ? { box: b, kind: 'image' } : null; };
const crop = (src, box = () => null) => {
  const bytes = enc(src);
  const ops = tokenize(bytes);
  return dec(applyCrop(bytes, ops, planCrop(bytes, ops, CELL, { xobject: asX(box) })));
};

{
  const ops = tokenize(enc('BT (a (nested) \\) paren) Tj [(x]y) 3 <414243>] TJ ET % comment Tj\n'));
  check('strings with nested and escaped parentheses are one operand',
    ops.map(o => o.op).join(' ') === 'BT Tj TJ ET', ops.map(o => o.op).join(' '));
}
{
  const out = crop('BT 1 0 0 1 10 10 Tm (IN) Tj ET BT 1 0 0 1 300 10 Tm (OUT) Tj ET');
  check('text inside the cell is kept, text outside is dropped', out.includes('(IN)') && !out.includes('(OUT)'), out);
}
{
  const out = crop('BT 1 0 0 1 300 10 Tm (A) Tj (B) Tj 0 -20 Td (C) Tj ET');
  check('a whole run outside is dropped together', !out.includes('(A)') && !out.includes('(B)') && !out.includes('(C)'), out);
}
{
  const out = crop('BT 10 TL 1 0 0 1 300 10 Tm (A) Tj (B) \' 2 1 (C) " ET');
  check("' and \" outside keep their line move", !out.includes('(B)') && !out.includes('(C)')
    && out.includes('T*') && out.includes('2 Tw 1 Tc T*'), out);
}
{
  const out = crop('BT 1 0 0 1 300 10 Tm (OUT) Tj -290 0 Td (IN) Tj ET');
  check('Td is relative to the line start, so text moved back into the cell is kept',
    out.includes('(IN)') && !out.includes('(OUT)'), out);
}
{
  const out = crop('q 1 0 0 1 200 0 cm BT 1 0 0 1 10 10 Tm (SHIFTED) Tj ET Q BT 1 0 0 1 10 10 Tm (HOME) Tj ET');
  check('the transformation matrix is followed through q, cm and Q', !out.includes('SHIFTED') && out.includes('HOME'), out);
}
{
  const out = crop('200 200 10 10 re f 10 10 10 10 re f 200 200 10 10 re W n 5 5 m 300 5 l S');
  check('a filled path outside is dropped, one inside kept',
    !out.includes('200 200 10 10 re\nf') && out.includes('10 10 10 10 re'), out);
  check('a clipping path is always kept, even outside', out.includes('200 200 10 10 re\nW'), out);
  check('a path crossing into the cell is kept', out.includes('300 5 l'), out);
}
{
  const src = 'q 10 0 0 10 300 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \xff EI Q q 10 0 0 10 5 5 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI Q';
  const ops = tokenize(enc(src));
  check('inline images are read whole', ops.filter(o => o.op === 'BI').length === 2, ops.map(o => o.op).join(' '));
  const out = crop(src);
  check('an inline image outside is dropped, inside kept', out.split('BI').length === 2 && out.includes('5 5 cm'), out);
}
{
  const box = name => (name === 'Far' ? { x0: 500, y0: 500, x1: 600, y1: 600 }
    : name === 'Near' ? { x0: 1, y0: 1, x1: 2, y1: 2 } : null);
  const bytes = enc('/Far Do /Near Do /Unknown Do');
  const ops = tokenize(bytes);
  const plan = planCrop(bytes, ops, CELL, { xobject: asX(box) });
  const out = dec(applyCrop(bytes, ops, plan));
  check('an XObject outside is dropped and no longer referenced', !out.includes('/Far') && !plan.used.has('Far'));
  check('an XObject inside, or one that cannot be placed, is kept',
    out.includes('/Near') && out.includes('/Unknown') && plan.used.has('Near') && plan.used.has('Unknown'));
}
{
  let threw = false;
  try { tokenize(enc('BT (never closed Tj ET')); } catch { threw = true; }
  check('a broken content stream fails loudly instead of being half-copied', threw);
}

/* ---------------- single-stamp assets ---------------- */
const { PDFDocument, PDFName } = pdflib;
const sheetBytes = new Uint8Array(fs.readFileSync(new URL('./fixtures/fixture-domestic-verte-suivie-20g.pdf', import.meta.url)));
const det = await detectStamps(await loadPdf(sheetBytes));
const c = det.cells[4];
const rect = { x: c.x, y: c.y, w: c.w, h: c.h };
const textOf = async (bytes) => (await pageText(await loadPdf(new Uint8Array(bytes)), 0)).items.map(i => i.str).join(' ');
const SD = t => [...t.matchAll(/SD\s*:?\s*([0-9A-Z]{11,20})/g)].map(m => m[1]);
{
  const a = await buildStampAsset(sheetBytes, c.pageIndex, rect, pdflib);
  const doc = await PDFDocument.load(a.bytes);
  const mb = doc.getPage(0).getMediaBox();
  check('the asset is one page exactly the size of the stamp', doc.getPageCount() === 1
    && Math.abs(mb.width - c.w) < 1e-6 && Math.abs(mb.height - c.h) < 1e-6, `${mb.width} x ${mb.height}`);
  const t = await textOf(a.bytes);
  check('the asset holds its own SD number and no other', SD(t).length === 1 && SD(t)[0] === c.code, SD(t).join(' '));
  check('the asset is small', a.bytes.length < 20000, `${a.bytes.length} bytes`);
}
{
  // Control: the pre-v0.3 way (embedPage of the whole sheet page) does carry every stamp, so
  // the counting used by the tests would catch a regression. (A4 page, stamp at its sheet
  // position: pdf.js leaves out text that falls off the page.)
  const out = await PDFDocument.create();
  const pg = out.addPage([595.28, 841.89]);
  const sheetPage = (await PDFDocument.load(sheetBytes)).getPage(0);
  const emb = await out.embedPage(sheetPage, { left: rect.x, bottom: rect.y, right: rect.x + rect.w, top: rect.y + rect.h });
  pg.drawPage(emb, { x: rect.x, y: rect.y, width: rect.w, height: rect.h });
  const n = SD(await textOf(await out.save())).length;
  check('control: embedding the sheet page leaks every stamp, and the count sees it', n === det.cells.length, `${n} SD numbers`);
}
const refusedWith = async (bytes, label) => {
  try { await buildStampAsset(bytes, 0, rect, pdflib); return `${label}: built`; }
  catch (e) { return e instanceof StampCutError ? null : `${label}: ${e.message}`; }
};
{
  // A full-page picture behind the stamps (it could hold every DataMatrix).
  const d = await PDFDocument.load(sheetBytes);
  const png = await d.embedPng(Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')));
  d.getPage(0).drawImage(png, { x: 0, y: 0, width: 595.28, height: 841.89 });
  const bad = await refusedWith(await d.save(), 'full-page picture');
  check('a full-page picture behind the stamps is refused', !bad, bad || 'refused');
}
{
  const d = await PDFDocument.load(sheetBytes);
  const png = await d.embedPng(Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')));
  d.getPage(0).drawImage(png, { x: c.x + 140, y: c.y + 40, width: 24, height: 24 });
  let ok = true;
  try { await buildStampAsset(await d.save(), 0, rect, pdflib); } catch (e) { ok = e.message; }
  check('a picture inside the stamp (a DataMatrix image) is kept', ok === true, String(ok));
}

/* ---------------- audit 2, N1/N2: sheets built to break the cut ----------------
 * For every stamp of every adversarial sheet: the crop check either passes it, and then a
 * composed envelope holds exactly its own SD number (counted in the decoded streams, not by
 * pdf.js), or refuses it. Expected outcome per sheet:
 *   form, paths      every stamp passes (forms are cut recursively, paths per subpath)
 *   polyline         every stamp refused (one line through all cells: ink outside)
 *   textrun, invisible  the three stamps the run crosses are refused, the rest pass
 *   picture          every stamp refused (a picture reaches outside)
 */
{
  const EXPECT = { form: '............', paths: '............', polyline: 'XXXXXXXXXXXX',
    textrun: 'XXX.........', invisible: 'XXX.........', picture: 'XXXXXXXXXXXX' };
  const env = new Uint8Array(fs.readFileSync(new URL('./fixtures/envelopes/fixture-envelope-1000000001-1760000000.pdf', import.meta.url)));
  const placement = placementFromSettings({ stamp_scale_pct: '100' });
  const envScan = await scanPdf(env);
  // How many text pieces one clean stamp of the base fixture draws (what a cut must not exceed).
  const STAMP_TEXT_OPS = (await scanPdf(await buildStampAsset(sheetBytes, det.cells[0].pageIndex,
    { x: det.cells[0].x, y: det.cells[0].y, w: det.cells[0].w, h: det.cells[0].h }, pdflib).then(a => a.bytes))).text;
  for (const name of ADVERSARIAL) {
    const sheet = new Uint8Array(fs.readFileSync(adversarialPath(name)));
    const cells = (await detectStamps(await loadPdf(sheet))).cells;
    let got = '', leaks = [], refusedButBuilt = [];
    const outputs = [];
    for (const cl of cells) {
      const rect = { x: cl.x, y: cl.y, w: cl.w, h: cl.h };
      const r = await checkStampCrop(sheet, cl.pageIndex, rect, nodeCropDeps);
      got += r.ok ? '.' : 'X';
      if (!r.ok) continue;
      const out = await composeEnvelope({ envelopeBytes: env, pageIndex: 0, placement,
        stamps: [{ sheetBytes: sheet, pageIndex: cl.pageIndex, rect }] });
      outputs.push(out.bytes);
      const sc = await scanPdf(out.bytes);
      if (sc.sd.length !== 1 || sc.sd[0] !== cl.code) leaks.push(`${cl.cellIndex}:${sc.sd.join(',')}`);
      if (sc.text - envScan.text > STAMP_TEXT_OPS) leaks.push(`${cl.cellIndex}:${sc.text - envScan.text} text ops`);
    }
    check(`${name}: the crop check passes and refuses the expected stamps`, got === EXPECT[name], `${got} (want ${EXPECT[name]})`);
    check(`${name}: every stamp that passed carries only its own SD number and text (decoded streams)`, !leaks.length, leaks.join(' ') || `${outputs.length} checked`);
    if (outputs.length > 1) {
      const sc = await scanPdf(await mergePdfs(outputs));
      check(`${name}: a merged batch of them holds each SD number once`, sc.sd.length === outputs.length && new Set(sc.sd).size === outputs.length, `${sc.sd.length}`);
    }
  }
  // Composing a refused stamp is refused too (the proof runs on every composition).
  const pic = new Uint8Array(fs.readFileSync(adversarialPath('picture')));
  const c0 = (await detectStamps(await loadPdf(pic))).cells[0];
  let threw = null;
  try { await composeEnvelope({ envelopeBytes: env, pageIndex: 0, placement,
    stamps: [{ sheetBytes: pic, pageIndex: 0, rect: { x: c0.x, y: c0.y, w: c0.w, h: c0.h } }] }); }
  catch (e) { threw = e; }
  check('composing a stamp from the picture sheet is refused, nothing is produced', threw instanceof StampCutError, String(threw && threw.message));
}
{
  // N2: a run starting just outside the cell but whose glyphs reach inside is kept, not cut
  // in half; a run starting inside and running out is caught by the proof.
  const bytes = enc('BT /F1 10 Tf 1 0 0 1 -20 10 Tm (ABCDEFGH) Tj ET BT /F1 10 Tf 1 0 0 1 300 10 Tm (FAR) Tj ET');
  const ops = tokenize(bytes);
  const out = dec(applyCrop(bytes, ops, planCrop(bytes, ops, CELL, {})));
  check('N2: a run that starts outside but reaches into the cell is kept whole', out.includes('(ABCDEFGH)') && !out.includes('(FAR)'), out);
}

/* ---------------- SD numbers in fonts the way real writers encode them ----------------
 * Real sheets showed no SD number to a scanner that only read string literals. The scanner
 * now decodes through ToUnicode / encodings; it must read every code on these sheets, see a
 * leak in them, and report text it cannot decode instead of calling it "no SD number". */
{
  const env = new Uint8Array(fs.readFileSync(new URL('./fixtures/envelopes/fixture-envelope-1000000001-1760000000.pdf', import.meta.url)));
  const placement = placementFromSettings({ stamp_scale_pct: '100' });
  for (const name of ENCODED) {
    const sheet = new Uint8Array(fs.readFileSync(encodedPath(name)));
    const cells = (await detectStamps(await loadPdf(sheet))).cells;
    const whole = await scanPdf(sheet);
    check(`${name}: detection and the stream scanner both read all 12 SD numbers`,
      cells.filter(c => c.code).length === 12 && whole.sd.length === 12 && whole.unreadable === 0
      && cells.every(c => whole.sd.includes(c.code)), `${cells.filter(c => c.code).length} / ${whole.sd.length} / unreadable ${whole.unreadable}`);
    let bad = [];
    for (const cl of [cells[0], cells[4], cells[11]]) {
      const rect = { x: cl.x, y: cl.y, w: cl.w, h: cl.h };
      const r = await checkStampCrop(sheet, cl.pageIndex, rect, nodeCropDeps);
      const out = await composeEnvelope({ envelopeBytes: env, pageIndex: 0, placement, stamps: [{ sheetBytes: sheet, pageIndex: cl.pageIndex, rect }] });
      const sc = await scanPdf(out.bytes);
      if (!r.ok || sc.sd.length !== 1 || sc.sd[0] !== cl.code || sc.unreadable) bad.push(`${cl.cellIndex}:${r.ok}:${sc.sd.join(',')}:${sc.unreadable}`);
    }
    check(`${name}: stamps pass the crop check and their envelope holds exactly their own SD number`, !bad.length, bad.join(' '));
    // control: the whole page embedded (the pre-v0.3 way) is seen as a leak in this encoding too
    const d = await PDFDocument.create();
    const pg = d.addPage([595.28, 841.89]);
    const c0 = cells[0];
    const emb = await d.embedPage((await PDFDocument.load(sheet)).getPage(0), { left: c0.x, bottom: c0.y, right: c0.x + c0.w, top: c0.y + c0.h });
    pg.drawPage(emb, { x: c0.x, y: c0.y });
    const leak = await scanPdf(await d.save());
    check(`${name}: control, a whole-page embed shows all 12 SD numbers to the scanner`, leak.sd.length === 12, `${leak.sd.length}`);
  }
  // A CID font with no ToUnicode cannot be read: reported as unreadable, never as "no SD number".
  const d = await PDFDocument.load(new Uint8Array(fs.readFileSync(encodedPath('cid'))));
  for (const [, obj] of d.context.enumerateIndirectObjects()) {
    if (obj instanceof pdflib.PDFDict && obj.lookup(PDFName.of('Subtype')) === PDFName.of('Type0')) obj.delete(PDFName.of('ToUnicode'));
  }
  const blind = await scanPdf(await d.save());
  check('a CID font with no ToUnicode: the scanner says it cannot read the text (no false "zero SD numbers")',
    blind.sd.length === 0 && blind.unreadable > 0, `sd ${blind.sd.length}, unreadable ${blind.unreadable}`);
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
