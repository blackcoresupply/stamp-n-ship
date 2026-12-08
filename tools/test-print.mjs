// Printing (v0.4.1): which files may be printed, printer and copies checks, the CUPS command at
// actual size, and how the Windows path groups pages. No printer is used: real printing is NOT
// VERIFIED here (test:ui checks the Windows path's page size through Chromium's print-to-PDF).
//   node tools/test-print.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../electron/print.js');
const { groupPages, CHUNK } = require('../electron/printwin.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-print-'));

try {
  const out = path.join(TMP, 'Output'), other = path.join(TMP, 'Other');
  fs.mkdirSync(path.join(out, 'sub'), { recursive: true }); fs.mkdirSync(other);
  const a = path.join(out, 'a.pdf'), b = path.join(out, 'sub', 'b.PDF'), elsewhere = path.join(other, 'x.pdf');
  for (const f of [a, b, elsewhere]) fs.writeFileSync(f, '%PDF-1.7');
  fs.writeFileSync(path.join(out, 'notes.txt'), 'x');
  fs.mkdirSync(path.join(out, 'folder.pdf'));
  fs.symlinkSync(elsewhere, path.join(out, 'link.pdf'));

  /* which files: only ones this app made (audit N35) */
  const crypto = await import('node:crypto');
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const made = new Map([[fs.realpathSync(a), sha(a)], [fs.realpathSync(b), sha(b)], [fs.realpathSync(elsewhere), sha(elsewhere)]]);
  const isMade = (real, h) => made.get(real) === h;
  const ok = P.printableFiles([a, b], isMade);
  check('files the app made can be printed, by real path, with their hash',
    ok.length === 2 && ok[0].path === fs.realpathSync(a) && ok[0].sha256 === sha(a) && ok[1].bytes.length > 0);
  check('a file the app made in another folder is accepted too: the record decides, not the folder', P.printableFiles([elsewhere], isMade).length === 1);
  fs.writeFileSync(path.join(out, 'old-shipandstamp.pdf'), '%PDF old');
  check('a PDF in the output folder that the app did not make is refused',
    /this app made/.test(throws(() => P.printableFiles([path.join(out, 'old-shipandstamp.pdf')], isMade)) || ''));
  fs.writeFileSync(a, '%PDF-1.7 changed');
  check('a file the app made but that has changed since is refused (hash)', /this app made/.test(throws(() => P.printableFiles([a], isMade)) || ''));
  fs.writeFileSync(a, '%PDF-1.7');
  for (const [p, why] of [
    [path.join(out, 'missing.pdf'), /not found/], [path.join(out, 'notes.txt'), /Only PDF/], [path.join(out, 'folder.pdf'), /Not a file/], [42, /Only PDF/],
  ]) check(`refused: ${typeof p === 'string' ? path.relative(TMP, p) : p}`, why.test(throws(() => P.printableFiles([p], isMade)) || ''));
  check('nothing to print or too many files are refused',
    !!throws(() => P.printableFiles([], isMade)) && !!throws(() => P.printableFiles(Array(P.MAX_FILES + 1).fill(a), isMade)));

  /* printer and copies */
  const printers = P.listPrinters([
    { name: 'Office_Laser', displayName: 'Office Laser', options: { 'printer-is-default': 'true' } },
    { name: 'Label', displayName: 'Label', options: {} }, { displayName: 'no name' }]);
  check('printers are listed with the default one marked; nameless entries dropped',
    printers.length === 2 && printers[0].isDefault && !printers[1].isDefault && printers[0].displayName === 'Office Laser');
  check('no printer chosen: the default one, one copy', P.printOptions({}, printers).printer === 'Office_Laser' && P.printOptions({}, printers).copies === 1);
  check('a printer the system does not list is refused (no made-up names reach lp)',
    /not found/.test(throws(() => P.printOptions({ printer: '-o evil' }, printers)) || ''));
  for (const copies of [2, 3, 20, 0, 1.5, '2x', -1]) check(`copies ${JSON.stringify(copies)} refused: one copy only (audit N36)`, /One copy at a time/.test(throws(() => P.printOptions({ printer: 'Label', copies }, printers)) || ''));
  check('no default and none chosen: asks to choose', /Choose a printer/.test(throws(() => P.printOptions({}, [printers[1]])) || ''));

  /* CUPS: actual size */
  const okPaths = ok.map(f => f.path);
  const args = P.lpArgs({ printer: 'Office_Laser', copies: 1, files: okPaths });
  check('lp prints every file in one job, to that printer, one copy',
    args.slice(0, 4).join(' ') === '-d Office_Laser -n 1' && args.slice(-2).join() === okPaths.join());
  check('lp is told never to scale: print-scaling=none and fit-to-page=false, nothing that fits or scales',
    args.includes('print-scaling=none') && args.includes('fit-to-page=false') && !args.some(x => /fit-to-page=true|scaling=\d|fit-to-page$/.test(x)));
  check('the job id is read from lp\'s answer', P.lpJobId('request id is Office_Laser-42 (2 file(s))\n') === 'Office_Laser-42' && P.lpJobId('') === null);
  check('macOS and Linux use CUPS, Windows the Chromium path', P.methodFor('darwin') === 'cups' && P.methodFor('linux') === 'cups' && P.methodFor('win32') === 'chromium');

  /* Windows path: sizes and groups */
  check('page size in microns is exact: 72 pt = 25 400 µm, C6 = 162 x 114 mm',
    P.ptToMicrons(72) === 25400 && P.ptToMicrons(162 * 72 / 25.4) === 162000 && P.ptToMicrons(114 * 72 / 25.4) === 114000);
  const c6 = { w: 459.21, h: 323.15 }, dl = { w: 623.62, h: 311.81 };
  const groups = groupPages([...Array(23).fill(c6), dl, c6]);
  check(`pages of one size go together, ${CHUNK} at most per job; another size gets its own job`,
    groups.map(g => g.pages.length).join() === '10,10,3,1,1' && groups[3].w === dl.w && groups[4].pages[0] === 24);
  /* planPrint: earlier prints are reported (the reprint rule itself is tested with a real database in test:bulk) */
  {
    const prints = [];
    const deps = { printers, isMade, codesIn: async () => ['990001595646001X'],
      earlierPrints: (codes) => prints.filter(p => codes.includes(p.code)) };
    const first = await P.planPrint([a], {}, deps);
    check('planPrint: a first print has nothing printed before', first.alreadyPrinted.length === 0 && first.files[0].codes.length === 1 && first.options.copies === 1);
    prints.push({ code: '990001595646001X', printed_at: '2026-12-03T10:00:00.000Z', printer: 'Office_Laser' });
    const second = await P.planPrint([a], {}, deps);
    check('planPrint: the same stamp printed before is reported with when and where',
      second.alreadyPrinted.length === 1 && second.alreadyPrinted[0].printedAt.startsWith('2026-12-03') && second.alreadyPrinted[0].printer === 'Office_Laser');
  }
  console.log('NOTE  real printers are NOT VERIFIED by this test: paper size, tray and driver behaviour need a printer');
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nprint: all passed');
process.exit(fails ? 1 : 0);
