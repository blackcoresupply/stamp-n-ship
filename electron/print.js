'use strict';
// Printing the PDFs the app made (v0.4.1), with no extra software and always at actual size:
// the stamp on an envelope must not be scaled.
//   macOS and Linux: CUPS `lp`, which prints the PDF itself (vector), with print-scaling=none
//   and fit-to-page=false so CUPS never fits it to the page.
//   Windows: no built-in command prints a PDF reliably at 100% (the shell "print" verb hands the
//   file to whatever PDF app is installed, with its own fit-to-page default). The app renders
//   each page with its own pdf.js at 600 dpi in a hidden window and prints that with Chromium,
//   page size set to the PDF page's exact size, no margins, scale 100 (electron/printwin.js).
// Real printers are NOT VERIFIED by the tests: they check the rules, the commands and, through
// Chromium's print-to-PDF, that the Windows path keeps the page size.
// Kept free of Electron so it can be tested on plain Node.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// One copy per print (audit N36): a paid stamp must not come out of the printer twice. A second
// print of the same stamp needs an explicit reprint (after a jam), and is logged.
const MAX_COPIES = 1;
const MAX_FILES = 200;
const LP_OPTIONS = ['-o', 'print-scaling=none', '-o', 'fit-to-page=false'];

/** 'cups' on macOS and Linux, 'chromium' on Windows. */
const methodFor = (platform) => (platform === 'win32' ? 'chromium' : 'cups');

/**
 * The files to print, or throws with a sentence: each must be a PDF that this app made
 * (audit N35), whatever folder it is in. isMade(realPath, sha256, givenPath) says so: main
 * checks its record of files it wrote (same path and bytes) or a shipment's recorded output.
 * Returns [{ path, sha256, bytes }].
 */
function printableFiles(paths, isMade) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('No files to print.');
  if (paths.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files at once.`);
  return paths.map((p) => {
    if (typeof p !== 'string' || !/\.pdf$/i.test(p)) throw new Error('Only PDF files the app made can be printed.');
    let real;
    try { real = fs.realpathSync(p); } catch { throw new Error(`File not found: ${path.basename(String(p))}`); }
    if (!fs.statSync(real).isFile()) throw new Error(`Not a file: ${path.basename(real)}`);
    const bytes = fs.readFileSync(real);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (!isMade(real, sha256, p)) throw new Error(`Only envelopes and print files this app made can be printed: ${path.basename(real)}`);
    return { path: real, sha256, bytes: new Uint8Array(bytes) };
  });
}

/** { printer, copies } checked against the printers the system lists. */
function printOptions(opts, printers) {
  const o = opts || {};
  const names = (printers || []).map(p => p.name);
  const printer = o.printer == null || o.printer === '' ? (printers || []).find(p => p.isDefault)?.name : String(o.printer);
  if (!printer) throw new Error('Choose a printer.');
  if (!names.includes(printer)) throw new Error(`Printer not found: ${printer.slice(0, 80)}`);
  const copies = o.copies == null ? 1 : Number(o.copies);
  if (copies !== MAX_COPIES) throw new Error('One copy at a time: a stamp must never be printed twice. To print again after a jam, confirm the reprint.');
  return { printer, copies };
}

/**
 * Everything decided before a print, in one place so it can be tested with a real database:
 * which files (only ones this app made, audit N35), which printer and copies (one copy), the
 * SD numbers on each file (only used stamps, all text readable) and earlier prints of any of
 * them (audit N36). deps: { printers, isMade(real, sha, given), codesIn(bytes) -> Promise<codes>,
 * earlierPrints(codes, sha) -> [{ printed_at, printer }] }.
 * Returns { files: [{ path, sha256, codes }], options, alreadyPrinted: [{ file, printedAt, printer }] }.
 */
async function planPrint(paths, opts, deps) {
  const files = printableFiles(paths, deps.isMade);
  const options = printOptions(opts, deps.printers);
  const out = [];
  for (const f of files) out.push({ path: f.path, sha256: f.sha256, codes: await deps.codesIn(f.bytes) });
  const alreadyPrinted = out.map(f => ({ f, prints: deps.earlierPrints(f.codes, f.sha256) })).filter(x => x.prints.length)
    .map(x => ({ file: path.basename(x.f.path), printedAt: x.prints[0].printed_at, printer: x.prints[0].printer }));
  return { files: out, options, alreadyPrinted };
}

/** The `lp` arguments for one job holding every file, always at actual size. media: tray, paper type and size options (printmedia.js). */
function lpArgs({ printer, copies, files, media = [] }) {
  return ['-d', printer, '-n', String(copies), ...LP_OPTIONS, ...media, ...files];
}

/** "request id is Office-42 (2 file(s))" -> "Office-42". */
const lpJobId = (stdout) => (String(stdout).match(/request id is (\S+)/) || [])[1] || null;

/** Printers from Electron's getPrintersAsync(), reduced to what the window needs. */
function listPrinters(raw) {
  return (raw || []).filter(p => p && p.name).map(p => ({
    name: p.name, displayName: p.displayName || p.name,
    isDefault: !!(p.isDefault || (p.options && (p.options['printer-is-default'] === 'true' || p.options.isDefault === 'true'))),
  }));
}

/** Microns for Chromium's pageSize from PDF points (1 pt = 1/72 in = 352.777... µm). */
const ptToMicrons = (pt) => Math.round(pt * 25400 / 72);

module.exports = { MAX_COPIES, MAX_FILES, LP_OPTIONS, methodFor, printableFiles, printOptions, planPrint, lpArgs, lpJobId, listPrinters, ptToMicrons };
