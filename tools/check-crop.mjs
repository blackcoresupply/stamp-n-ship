// Check how cleanly every stamp of a stamp sheet can be cut out, the way the app does it.
//   node tools/check-crop.mjs [--pixels] [--text] <sheet.pdf> [more.pdf ...]
// Read-only: the sheets are only read, nothing is written and no database is touched.
// Per stamp it prints:
//   VERIFIED / REFUSED  the app's crop check (cut, proof, render with clips removed)
//   SD in output        SD numbers read from a test envelope made from that stamp, decoded
//                       through the fonts (ToUnicode / encoding), not by pdf.js; expect 1, its own.
//                       Shown by their last 4 characters.
//   unreadable          text pieces whose font gives no way to decode them
//   outside             text runs, path pieces and pictures of the cut lying outside the cell
//   ink outside         pixels of ink outside the cell in the check render (150 dpi)
//   --pixels            also: the stamp as the app places it at 100%, against the sheet, at
//                       600 dpi on the same pixel grid; expect 0 pixels differing
//   --text              also: the decoded text of the first stamp's test envelope (long digit
//                       runs masked but their last 4), to see how a sheet's text is drawn
// A stamp passes only if it is verified, nothing is outside, every piece of text could be
// read and the output holds exactly its own SD number (and, with --pixels, 0 pixels differ).
// Exit code 0 only when every stamp passes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from 'pdf-lib';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { composeEnvelope, placementFromSettings } from '../renderer/lib/compose.js';
import { outsideReport } from '../renderer/lib/cropstamp.js';
import { checkStampCrop } from '../renderer/lib/cropcheck.js';
import { nodeCropDeps } from './cropcheck-node.mjs';
import { scanPdf } from './pdfscan.mjs';
import { stampPixelsVsSheet, DPI } from './pixelcompare.mjs';

const args = process.argv.slice(2);
const PIXELS = args.includes('--pixels');
const TEXT = args.includes('--text');
const files = args.filter(a => !a.startsWith('--'));
if (!files.length) { console.error('usage: node tools/check-crop.mjs [--pixels] [--text] <sheet.pdf> [more.pdf ...]'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
const envelope = new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/envelopes/fixture-envelope-1000000001-1760000000.pdf')));
const envScan = await scanPdf(envelope);
const tail = c => '…' + String(c).slice(-4);
const mask = s => s.replace(/[0-9A-Z]{8,}/g, m => '#'.repeat(m.length - 4) + m.slice(-4));
const problems = { refused: 0, sd: 0, unreadable: 0, outside: 0, pixels: 0 };
let bad = 0, total = 0, shownText = false;

for (const file of files) {
  const sheetBytes = new Uint8Array(fs.readFileSync(file));
  const det = await detectStamps(await loadPdf(sheetBytes));
  console.log(`\n${path.basename(file)}: ${det.cells.length} stamp(s) found, ${det.cells.filter(c => c.code).length} SD number(s) read by detection`);
  for (const c of det.cells) {
    total++;
    const rect = { x: c.x, y: c.y, w: c.w, h: c.h };
    const check = await checkStampCrop(sheetBytes, c.pageIndex, rect, nodeCropDeps);
    const out = await outsideReport(sheetBytes, c.pageIndex, rect, lib).catch(() => null);
    let sdText = '-', sdOk = false, unreadable = 0, extraText = '-';
    try {
      const env = await composeEnvelope({ envelopeBytes: envelope, pageIndex: 0, placement: placementFromSettings({ stamp_scale_pct: '100' }),
        stamps: [{ sheetBytes, pageIndex: c.pageIndex, rect }] });
      const sc = await scanPdf(env.bytes);
      sdOk = !!c.code && sc.sd.length === 1 && sc.sd[0] === c.code;
      unreadable = sc.unreadable - envScan.unreadable;
      sdText = `${sc.sd.length} (${sc.sd.map(tail).join(' ')})${sdOk ? '' : ' WRONG'}`;
      extraText = String(sc.text - envScan.text);
      if (TEXT && !shownText) {
        shownText = true;
        console.log('  decoded text of the first test envelope (stamp part):');
        for (const r of sc.runs.slice(envScan.runs.length)) console.log('    ' + JSON.stringify(mask(r)));
      }
    } catch (e) { sdText = 'not built: ' + String(e.message || e).slice(0, 60) + ' WRONG'; }
    let px = null;
    if (PIXELS && check.ok) {
      try { px = await stampPixelsVsSheet(sheetBytes, c.pageIndex, rect); } catch (e) { px = { error: String(e.message || e) }; }
    }
    const outsideCount = out ? out.texts + out.paths + out.pictures : 1;
    const pass = check.ok && sdOk && !unreadable && !outsideCount && (!PIXELS || (px && px.diff === 0));
    if (!check.ok) problems.refused++;
    if (!sdOk) problems.sd++;
    if (unreadable) problems.unreadable++;
    if (outsideCount) problems.outside++;
    if (PIXELS && check.ok && !(px && px.diff === 0)) problems.pixels++;
    if (!pass) bad++;
    console.log(`${pass ? 'OK      ' : 'FAIL    '}${check.ok ? 'VERIFIED' : 'REFUSED '} page ${c.pageIndex + 1} cell ${String(c.cellIndex).padStart(2)} ${c.code ? tail(c.code) : '(no SD read)'}: `
      + `SD in output ${sdText}, unreadable ${unreadable}, stamp text ops ${extraText}, `
      + `outside: ${out ? `${out.texts} text, ${out.paths} path, ${out.pictures} picture` : 'n/a'}, `
      + `ink outside ${check.inkOutside ?? 'n/a'}`
      + (PIXELS ? `, pixels at ${DPI} dpi: ${px ? (px.error ? 'error ' + px.error : `${px.diff} of ${px.total} differ (stamp ink ${px.ink})`) : 'n/a'}` : '')
      + (check.ok ? '' : `\n         ${check.reason}`));
  }
}
console.log(bad
  ? `\n${bad} of ${total} stamp(s) FAILED: ${problems.refused} refused, ${problems.sd} without exactly their own SD number in the output, `
    + `${problems.unreadable} with unreadable text, ${problems.outside} with something outside the cell`
    + (PIXELS ? `, ${problems.pixels} not pixel-exact` : '')
  : `\nall ${total} stamp(s) verified clean${PIXELS ? ' and pixel-exact' : ''}`);
process.exit(bad ? 1 : 0);
