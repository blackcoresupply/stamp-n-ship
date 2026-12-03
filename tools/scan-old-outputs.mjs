// Find envelope PDFs that still carry SD numbers of stamps you have not used (audit N11).
//   node tools/scan-old-outputs.mjs --db <copy of stampnship.db or shipandstamp.db> [--show-names] <folder or file> [...]
// Envelopes written before v0.3 (9d04d06) hide the whole stamp sheet inside the file: every
// other stamp of that sheet, unused ones included, can be printed again from it. This lists,
// per PDF, how many SD numbers it carries and how many of those belong to stamps that are still
// available, reserved, used or unknown, with the codes shown only by their last 4 characters.
// Files are shown by a running number and the order number only (output files are named
// <order>-<recipient>.pdf, so the full name would print buyers' names); --show-names prints the
// file names, for your own terminal only. A file with text that cannot be read is flagged CHECK:
// it could hide a code. Read-only: the database is opened read-only, the PDFs are
// only read, nothing is written.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { scanOldOutputs } = require('../electron/oldoutputs.js');
const args = process.argv.slice(2);
const at = args.indexOf('--db');
const dbFile = at >= 0 ? args[at + 1] : null;
const SHOW_NAMES = args.includes('--show-names');
const targets = args.filter((a, i) => a !== '--db' && a !== '--show-names' && i !== at + 1);
if (!dbFile || !targets.length) {
  console.error('usage: node tools/scan-old-outputs.mjs --db <copy of the database> <folder or file> [...]');
  process.exit(2);
}
const Database = require('better-sqlite3');
const db = new Database(dbFile, { readonly: true, fileMustExist: true });
const statusQ = db.prepare('SELECT status FROM stamps WHERE code = ?');
const tail = (c) => '…' + String(c).slice(-4);
const label = (f, i) => {
  if (SHOW_NAMES) return f.name;
  const order = f.name.match(/^(\d+)-/);
  return `file ${String(i + 1).padStart(3)}${order ? ` (order ${order[1]})` : ''}`;
};
console.log(`Scanning ${targets.length === 1 ? targets[0] : targets.length + ' locations'}`);

const res = await scanOldOutputs(targets, (c) => (statusQ.get(c) || {}).status || null);
db.close();
let unreadable = 0, errors = 0, exposing = 0, codesAll = 0;
for (const [i, f] of res.files.entries()) {
  if (f.error) { errors++; console.log(`ERROR    ${label(f, i)}: not a readable PDF (${f.error.slice(0, 60)})`); continue; }
  if (f.unreadable) unreadable++;
  const by = { available: [], reserved: [], used: [], void: [], unknown: [] };
  for (const c of f.codes) (by[c.status] || by.unknown).push(c.code);
  codesAll += f.codes.length;
  const exposed = by.available.length || by.reserved.length;
  if (exposed || f.unreadable) exposing++;
  const flag = exposed ? 'EXPOSED ' : f.unreadable ? 'CHECK   ' : 'ok      ';
  console.log(`${flag} ${label(f, i)}: ${f.codes.length} SD number(s); available ${by.available.length}`
    + `${by.available.length ? ` (${by.available.map(tail).join(' ')})` : ''}, reserved ${by.reserved.length}, used ${by.used.length}, `
    + `void ${by.void.length}, not in this database ${by.unknown.length}${f.unreadable ? `, ${f.unreadable} piece(s) of unreadable text` : ''}`);
}
console.log(`\n${res.scanned} PDF(s) scanned, ${res.withCodes} carry SD numbers (${codesAll} in all).`);
console.log(`${exposing} file(s) need attention: ${res.exposed.length} distinct SD number(s) of stamps still available`
  + (unreadable ? `, and ${unreadable} file(s) with text that could not be read (CHECK: they could hide codes)` : '') + '.'
  + (errors ? ` ${errors} file(s) could not be opened.` : ''));
if (exposing) {
  console.log('Those files can print stamps you have not used yet. Delete or move them out of reach, or void those stamps in the app.');
}
