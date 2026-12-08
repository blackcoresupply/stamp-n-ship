// Bulk envelopes (v0.4.1): the CSV / spreadsheet parser, then a 60-row batch through the real
// mode B path, bad rows, mixed encodings, out of stock and a failure mid-batch. A paid stamp is
// never used twice. Throwaway database and synthetic sheets only; every name is invented.
//   node tools/electron-node.mjs tools/test-bulk.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as pdflib from 'pdf-lib';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { build } from './make-stamp-fixtures.mjs';
import { internationalFixture } from './locate.mjs';
import { checkPendingCrops } from './cropcheck-node.mjs';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');
const { createModeB } = require('../electron/modeb.js');
const { createModeA } = require('../electron/modea.js');
const bulk = require('../electron/bulk.js');
const printing = require('../electron/print.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-bulk-'));

try {
/* ---------------- the parser ---------------- */
{
  const csv = 'Name,Address,Address 2,Postcode,City,Country,Order\n'
    + 'Camille Exemple,"17 Rue Fictive, Bât. B",,75001,Paris,France,A-1\r\n'
    + '"Jan ""JJ"" Proefmann",Erfundene Straße 9,"Hinterhaus\nlinks",10115,Berlin,DE,A-2\n\n';
  const r = bulk.parse(csv);
  check('comma CSV with an English header: two rows, columns mapped', r.header && r.delimiter === ',' && r.rows.length === 2
    && r.columns.join() === 'name,line1,line2,postcode,city,country,orderId', r.columns.join());
  check('quoted fields keep commas, doubled quotes and line breaks (line breaks become spaces)',
    r.rows[0].line1 === '17 Rue Fictive, Bât. B' && r.rows[1].name === 'Jan "JJ" Proefmann' && r.rows[1].line2 === 'Hinterhaus links');
  check('country names and codes become codes; row numbers follow the file', r.rows[0].countryCode === 'FR' && r.rows[1].countryCode === 'DE'
    && r.rows[0].index === 2 && r.rows[1].index === 3 && r.rows.every(x => !x.problems.length));

  const fr = 'Nom;Adresse;Complément;Code postal;Ville;Pays\nHélène Fictive;3 Allée Imaginée;;69003;Lyon;FRANCE\n';
  const w1252 = new Uint8Array([...fr].map(ch => ({ 'é': 0xE9, 'É': 0xC9, 'è': 0xE8 })[ch] ?? ch.charCodeAt(0)));
  const p1252 = bulk.parse(w1252);
  check('semicolon CSV with a French header in Windows-1252: accents read correctly', p1252.encoding === 'windows-1252'
    && p1252.delimiter === ';' && p1252.rows[0].name === 'Hélène Fictive' && p1252.rows[0].countryCode === 'FR', p1252.rows[0] && p1252.rows[0].name);
  const utf8bom = new Uint8Array([0xEF, 0xBB, 0xBF, ...Buffer.from(fr, 'utf8')]);
  const pBom = bulk.parse(utf8bom);
  check('the same file in UTF-8 with a BOM gives the same row', pBom.encoding === 'utf-8' && pBom.rows[0].name === 'Hélène Fictive' && pBom.columns[0] === 'name');

  const paste = 'Lena Beispiel\tErfundene Straße 14\t\t10115\tBerlin\tGermany\nMarco Inventato\tVia Inventata 22\tScala B\t00184\tRoma\tIT\n';
  const pt = bulk.parse(paste);
  check('a spreadsheet paste (tabs, no header, 6 columns) maps name, line1, line2, postcode, city, country',
    !pt.header && pt.delimiter === '\t' && pt.rows.length === 2 && pt.rows[1].line2 === 'Scala B' && pt.rows[1].countryCode === 'IT');
  const five = bulk.parse('A Fictive;1 Rue Fictive;75001;Paris;FR\n');
  check('without a header, 5 columns means no second address line', five.rows[0].city === 'Paris' && five.rows[0].line2 === '');

  const bad = bulk.parse('name,address,postcode,city,country,order\n'
    + 'No Postcode,1 Rue Fictive,,Paris,FR,B-1\n'
    + 'Far Away,2 Rue Fictive,12345,Nowhere,Atlantis,B-2\n'
    + 'Twice,3 Rue Fictive,75001,Paris,FR,B-1\n'
    + ',4 Rue Fictive,75001,Paris,FR,B-4\n');
  check('a missing postcode is that row\'s problem', bad.rows[0].problems.some(x => /No postcode/.test(x)));
  check('an unknown country is that row\'s problem', bad.rows[1].problems.some(x => /Unknown country "Atlantis"/.test(x)));
  check('a duplicate order id is flagged on the second row, naming the first', bad.rows[2].problems.some(x => /also on row 2/.test(x)) && !bad.rows[0].problems.some(x => /also on/.test(x)));
  check('a missing name is that row\'s problem', bad.rows[3].problems.some(x => /No name/.test(x)));
  check('a header without a needed column says which', bulk.parse('name,city\nA,Paris\n').problems.some(x => /no column for: address, postcode, country/.test(x)));
  check('four columns and no header: asks for a header', bulk.parse('a;b;c;d\n').problems.some(x => /header row/.test(x)));
  check('an empty paste says so', bulk.parse('  \n\n').problems.some(x => /empty/.test(x)));
  const many = bulk.parse('name;address;postcode;city;country\n' + Array.from({ length: 201 }, (_, i) => `P${i};1 Rue Fictive;75001;Paris;FR`).join('\n'));
  check('more than 200 rows: the batch is refused with a sentence', many.rows.length === 201 && many.problems.some(x => /At most 200/.test(x)));
  let tooBig = null; try { bulk.parse(new Uint8Array(bulk.MAX_INPUT_BYTES + 1)); } catch (e) { tooBig = e.message; }
  check('a file over 2 MB is refused', /too large/.test(tooBig || ''));

  // audit N38: stray quotes used to make the parser quadratic (500 000 took 248 s in main).
  let t0 = Date.now();
  bulk.parse('a' + '"'.repeat(bulk.MAX_INPUT_BYTES - 10));
  const tQuotes = Date.now() - t0;
  t0 = Date.now();
  bulk.parse(Buffer.alloc(bulk.MAX_INPUT_BYTES - 10, 0x22));
  check('2 MB of stray quotes parses in linear time (under 5 s each)', tQuotes < 5000 && Date.now() - t0 < 5000, `${tQuotes} ms / ${Date.now() - t0} ms`);

  // audit N40: UTF-16 files (Excel's "Unicode Text", tabs) with their byte-order mark.
  const uni = 'Name\tAddress\tPostcode\tCity\tCountry\nHélène Fictive\t3 Allée Imaginée\t69003\tLyon\tFR\n';
  const le = new Uint8Array([0xFF, 0xFE, ...Buffer.from(uni, 'utf16le')]);
  const be = new Uint8Array([0xFE, 0xFF, ...Buffer.from(uni, 'utf16le').swap16()]);
  const pLe = bulk.parse(le), pBe = bulk.parse(be);
  check('UTF-16 LE and BE files are read, header and accents intact',
    pLe.encoding === 'utf-16le' && pBe.encoding === 'utf-16be' && pLe.rows[0].name === 'Hélène Fictive' && pBe.rows[0].city === 'Lyon' && pLe.header);
}

/* ---------------- a real inventory ---------------- */
const OUT = path.join(TMP, 'out');
db.init(path.join(TMP, 'userData'));
db.setSettings({ output_dir: OUT });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
const modeB = createModeB({ db, output });
const modeA = createModeA({ db, output });
const maker = bulk.createBulk({ modeB, db, output, checkPrintFile: (b) => modeA.checkPrintFile(b), pdflib });

async function importSheet(file, productId) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const det = await detectStamps(await loadPdf(bytes));
  const sha = crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  const stored = path.join(db.getPaths().sheets, sha.slice(0, 16) + '.pdf');
  fs.writeFileSync(stored, Buffer.from(bytes));
  db.importSheet({ filename: path.basename(file), storedPath: stored, sha256: sha, pageCount: 1, layout: null, supplier: 'laposte.fr',
    purchaseDate: null, notes: null, stamps: det.cells.map(c => ({ pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y,
      w: c.w, h: c.h, code: c.code, productId, country: 'FR', costCents: null })) });
  return det.cells.length;
}
let domestic = 0;
for (const [i, prefix] of ['990021595646', '990022595646', '990023595646'].entries()) {
  const f = await build([`bulk-${i}.pdf`, 8, () => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: true }), prefix], TMP);
  domestic += await importSheet(f, 'FR-LVS-20');
}
const intl = await importSheet(internationalFixture(), 'INT-LS-100');
await checkPendingCrops(db);
db.setSettings({ default_domestic_product: 'FR-LVS-20', default_international_product: 'INT-LS-100' });
const shop = db.saveAddress({ label: 'Shop', name: 'Example Cards SARL', line1: '4 Rue Fictive du Test', postcode: '75001', city: 'Paris' });
const available = (pid) => db.stampSummary().find(r => r.product_id === pid)?.available || 0;
const used = () => db.listStamps({ status: 'used' });
const reserved = () => db.listStamps({ status: 'reserved' }).length;
const staged = () => fs.readdirSync(db.getPaths().staging).length;
const opts = { size: 'C6', returnAddressId: shop.id };
console.log(`      inventory: ${domestic} x FR-LVS-20, ${intl} x INT-LS-100`);

/* ---------------- a 60-row CSV ---------------- */
{
  const lines = ['Name;Address;Address 2;Postcode;City;Country;Order'];
  for (let i = 1; i <= 54; i++) lines.push(`Client Fictif ${i};${i} Rue Fictive des Essais;;${String(75000 + (i % 20) + 1).padStart(5, '0')};Paris;France;C-${i}`);
  for (let i = 55; i <= 60; i++) lines.push(`Kunde Erfunden ${i};Erfundene Straße ${i};;10115;Berlin;Deutschland;C-${i}`);
  lines[10] = 'No City;10 Rue Fictive;;75010;;France;C-10';          // row 11 in the file: no city
  lines[20] = 'Far Away;20 Rue Fictive;;12345;Nowhere;Atlantis;C-20'; // row 21: unknown country
  lines[30] = 'Again;30 Rue Fictive;;75011;Paris;France;C-5';         // row 31: order C-5 twice
  const parsed = bulk.parse(Buffer.from(lines.join('\r\n'), 'utf8'));
  check('the 60-row CSV parses into 60 rows, 3 with problems', parsed.rows.length === 60 && parsed.rows.filter(r => r.problems.length).length === 3);

  const pv = await maker.preview(parsed.rows, opts);
  check('preview: 57 ready, 3 blocked, nothing reserved', pv.ready === 57 && pv.blocked === 3 && reserved() === 0, `${pv.ready}/${pv.blocked}`);
  check('preview counts stock for the batch', pv.stock['FR-LVS-20'].needed === 51 && pv.stock['INT-LS-100'].needed === 6, JSON.stringify(pv.stock));

  const usedBefore = used().length;
  const t0 = Date.now();
  const r = await maker.create(parsed.rows, opts);
  console.log(`      60 rows in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check('create: 57 made, 3 skipped with their reasons, none failed, not stopped',
    r.made === 57 && r.skipped === 3 && r.failed === 0 && !r.stopped
    && r.results.filter(x => x.skipped).map(x => x.index).join() === '11,21,31', `${r.made}/${r.skipped}/${r.failed} ${r.stopped || ''}`);
  const codes = r.results.filter(x => x.ok).map(x => x.stamp.code);
  check('every envelope has its own stamp; exactly 57 more stamps are used', new Set(codes).size === 57 && used().length === usedBefore + 57);
  check('each envelope file exists and is recorded as a shipment', r.results.filter(x => x.ok).every(x => fs.existsSync(x.outputPath) && db.getShipment(x.shipmentId)));
  check('nothing is left reserved or staged', reserved() === 0 && staged() === 0);
  const merged = r.mergedPath && await pdflib.PDFDocument.load(fs.readFileSync(r.mergedPath));
  check('one merged print file with the 57 envelopes', merged && merged.getPageCount() === 57 && path.dirname(r.mergedPath) === OUT, r.mergeError || '');
}

/* ---------------- mixed encodings end to end ---------------- */
{
  const fr = 'Nom;Adresse;Code postal;Ville;Pays;Commande\nHélène Fictive;3 Allée Imaginée;69003;Lyon;FRANCE;E-1\n';
  const w1252 = new Uint8Array([...fr].map(ch => ({ 'é': 0xE9, 'è': 0xE8 })[ch] ?? ch.charCodeAt(0)));
  const r = await maker.create(bulk.parse(w1252).rows, opts);
  const sh = r.made === 1 && db.getShipment(r.results[0].shipmentId);
  check('a Windows-1252 file makes an envelope with the accents intact', sh && sh.recipient_name === 'Hélène Fictive', sh ? sh.recipient_name : JSON.stringify(r.results[0]));
}

/* ---------------- an order already stamped ---------------- */
{
  const rows = bulk.parse('name;address;postcode;city;country;order\nClient Fictif;1 Rue Fictive;75001;Paris;FR;C-1\n').rows;
  const pv = await maker.preview(rows, opts);
  check('an order already stamped is flagged in the preview', !pv.rows[0].ready && pv.rows[0].problems.some(x => /already stamped/.test(x)));
  const before = used().length;
  const r = await maker.create(rows, opts);
  check('and skipped by create unless confirmed', r.made === 0 && r.skipped === 1 && used().length === before);
}

/* ---------------- a failure mid-batch ---------------- */
{
  const rows = bulk.parse('name;address;postcode;city;country\n' + [1, 2, 3, 4, 5].map(i => `Crash Fictif ${i};${i} Rue Fictive;75001;Paris;FR`).join('\n')).rows;
  const usedBefore = used().length, avail = available('FR-LVS-20');
  const realCommit = db.commitShipment;
  let calls = 0;
  db.commitShipment = (...a) => { if (++calls === 3) throw new Error('disk full (simulated)'); return realCommit(...a); };
  let r;
  try { r = await maker.create(rows, opts); } finally { db.commitShipment = realCommit; }
  check('rows before the failure are made and kept', r.results[0].ok && r.results[1].ok && r.made === 2);
  check('the failed row says why; the batch stops; later rows are reported not made',
    !r.results[2].ok && /disk full/.test(r.results[2].error) && /disk full/.test(r.stopped)
    && r.results.slice(3).every(x => !x.ok && /stopped before this row/.test(x.error)));
  check('only the two made rows used stamps; the failed row\'s stamp is back in stock',
    used().length === usedBefore + 2 && available('FR-LVS-20') === avail - 2 && reserved() === 0);
  check('no staged file is left from the failed row', staged() === 0);
  check('the merged file holds just the two made envelopes', r.mergedPath && (await pdflib.PDFDocument.load(fs.readFileSync(r.mergedPath))).getPageCount() === 2);
}

/* ---------------- out of stock ---------------- */
{
  const left = available('INT-LS-100');
  const n = left + 2;
  const rows = bulk.parse('name;address;postcode;city;country\n' + Array.from({ length: n }, (_, i) => `Kunde ${i};Erfundene Straße ${i + 1};10115;Berlin;DE`).join('\n')).rows;
  const pv = await maker.preview(rows, opts);
  check('preview: rows beyond the stock are flagged, earlier ones ready', pv.ready === left && pv.rows.slice(left).every(x => x.problems.some(p => /Not enough/.test(p))), `${pv.ready} of ${n}`);
  const before = used().length;
  const r = await maker.create(rows, opts);
  check('create makes what the stock allows, then stops with the reason', r.made === left && /No available stamp|out of stock/.test(r.stopped || ''), r.stopped);
  check('no stamp is used twice anywhere', new Set(used().map(s => s.code)).size === used().length && used().length === before + left);
}

/* ---------------- letters the envelope font cannot print (audit N37) ---------------- */
{
  const rows = bulk.parse('name;address;postcode;city;country\n'
    + 'Иван Петров;ул. Ленина 1;75001;Paris;FR\n'
    + '山田太郎;1 Rue Fictive;75001;Paris;FR\n'
    + 'Emoji 😀 Fan;2 Rue Fictive;75001;Paris;FR\n'
    + 'Łódź Fictive;3 Rue Fictive;75001;Paris;FR\n').rows;
  const pv = await maker.preview(rows, opts);
  check('Cyrillic, CJK and emoji rows are blocked: their text would print as "?"',
    pv.rows.slice(0, 3).every(r => !r.ready && r.changedText && r.problems.some(x => /would come out as/.test(x))),
    pv.rows.slice(0, 3).map(r => r.problems.join(' ').slice(0, 60)).join(' | '));
  check('the changed lines are returned for each row', pv.rows[0].changedLines.some(l => l.from === 'Иван Петров' && /\?/.test(l.to)));
  check('letters that become plain Latin letters (Ł -> L) are not blocked', pv.rows[3].ready && pv.rows[3].changedText, pv.rows[3].problems.join(' '));
  const before = used().length;
  const r = await maker.create(rows, opts);
  check('create spends no stamp on them: only the readable row is made',
    r.made === 1 && r.skipped === 3 && used().length === before + 1 && r.results.slice(0, 3).every(x => /would come out as/.test(x.error)));
}

/* ---------------- repeats are confirmed per order (audit N39) ---------------- */
{
  const rows = bulk.parse('name;address;postcode;city;country;order\n'
    + 'Client Fictif;1 Rue Fictive;75001;Paris;FR;C-1\nClient Fictif;2 Rue Fictive;75001;Paris;FR;C-2\n').rows;
  const before = used().length;
  const r = await maker.create(rows, { ...opts, confirmRepeatOrders: ['c-1'] });
  check('only the confirmed repeated order is stamped again; the other repeat is skipped',
    r.results[0].ok && !r.results[1].ok && /already stamped/.test(r.results[1].error) && used().length === before + 1);
  const r2 = await maker.create(rows, { ...opts, confirmRepeat: true });
  check('the old batch-wide confirmRepeat flag confirms nothing', r2.made === 0 && r2.skipped === 2);
}

/* ---------------- merged file name (audit N40) ---------------- */
{
  const rows = bulk.parse('name;address;postcode;city;country\nNom Fictif;9 Rue Fictive;75001;Paris;FR\n').rows;
  const r = await maker.create(rows, { ...opts, mergedName: '..pdf' });
  check('a merged name starting with dots is not used (no hidden file)', r.mergedPath && /^batch-/.test(path.basename(r.mergedPath)), path.basename(r.mergedPath || ''));
}

/* ---------------- printing only what the app made, one print per stamp (audits N35, N36) ---------------- */
{
  // As main does: every PDF it writes is recorded by path and hash.
  const record = (f, kind) => db.recordOutputFile({ path: fs.realpathSync(f), sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), kind });
  const rows = bulk.parse('name;address;postcode;city;country\nPrint Fictif 1;1 Rue Fictive;75001;Paris;FR\nPrint Fictif 2;2 Rue Fictive;75001;Paris;FR\n').rows;
  const r = await maker.create(rows, opts);
  for (const x of r.results) record(x.outputPath, 'envelope');
  record(r.mergedPath, 'print-file');
  const deps = { printers: [{ name: 'Test printer', isDefault: true }], earlierPrints: db.earlierPrints,
    isMade: (real, sha, given) => !!(db.isAppOutput(real, sha) || db.isAppOutput(given, sha)), codesIn: (b) => modeA.checkPrintFile(b) };
  const one = r.results[0].outputPath;
  const plan1 = await printing.planPrint([one], {}, deps);
  check('an envelope the app made can be printed; its stamp is read from the file', plan1.files[0].codes.length === 1 && !plan1.alreadyPrinted.length
    && plan1.files[0].codes[0] === r.results[0].stamp.code);
  db.logPrint({ ...plan1.files[0], printer: 'Test printer', copies: 1 });
  const again = await printing.planPrint([one], {}, deps);
  check('printing it again is reported as already printed', again.alreadyPrinted.length === 1);
  const viaMerged = await printing.planPrint([r.mergedPath], {}, deps);
  check('the merged file carrying that stamp counts as a reprint too (by SD number, not by file)', viaMerged.alreadyPrinted.length === 1);
  db.logPrint({ ...again.files[0], printer: 'Test printer', copies: 1, reprint: true });
  check('a confirmed reprint is logged as one', db.printLog().filter(x => x.reprint === 1).length === 1 && db.printLog().length === 2);
  const copy = path.join(OUT, 'copy-of-envelope.pdf');
  fs.copyFileSync(one, copy);
  check('a copy of an envelope under another name is refused (not a file the app wrote)',
    /this app made/.test(await printing.planPrint([copy], {}, deps).then(() => '', e => e.message)));
  const old = path.join(OUT, 'sub', 'old-shipandstamp.pdf');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.copyFileSync(r.mergedPath, old);
  check('a PDF in the output folder the app did not make is refused', /this app made/.test(await printing.planPrint([old], {}, deps).then(() => '', e => e.message)));
  // A shipment's recorded output is printable even without a record (envelopes made before v0.4.1).
  const direct = await modeB.create({ size: 'C6', returnAddressId: shop.id, recipient: { name: 'Avant Fictif', line1: '5 Rue Fictive', postcode: '75001', city: 'Paris', countryCode: 'FR' } });
  check('an envelope recorded on a shipment (made before v0.4.1) can still be printed', (await printing.planPrint([direct.outputPath], {}, deps)).files.length === 1);
  check('two copies are refused', /One copy/.test(await printing.planPrint([direct.outputPath], { copies: 2 }, deps).then(() => '', e => e.message)));
}

/* ---------------- print log: failures, crashes, restores (audits N41, N42) ---------------- */
{
  const deps = { printers: [{ name: 'Test printer', isDefault: true }], earlierPrints: db.earlierPrints,
    isMade: (real, sha, given) => !!(db.isAppOutput(real, sha) || db.isAppOutput(given, sha)), codesIn: (b) => modeA.checkPrintFile(b) };
  const fresh = await modeB.create({ size: 'C6', returnAddressId: shop.id, recipient: { name: 'Journal Fictif', line1: '6 Rue Fictive', postcode: '75001', city: 'Paris', countryCode: 'FR' } });
  const backupBefore = db.backup('manual');
  const p1 = await printing.planPrint([fresh.outputPath], {}, deps);
  const failedId = db.logPrint({ ...p1.files[0], printer: 'Test printer' });
  db.markPrint(failedId, 'failed', 'printer offline');
  check('a print the printer refused does not count as printed', !(await printing.planPrint([fresh.outputPath], {}, deps)).alreadyPrinted.length
    && db.printLog().find(x => x.id === failedId).status === 'failed');
  const sendingId = db.logPrint({ ...p1.files[0], printer: 'Test printer' });
  check('a print still marked sending (the app stopped mid-print) counts as printed', (await printing.planPrint([fresh.outputPath], {}, deps)).alreadyPrinted.length === 1);
  db.markPrint(sendingId, 'sent');
  check('a sent print writes its SD number to data/printed-codes.log',
    fs.readFileSync(db.getPaths().printedLog, 'utf8').includes(fresh.stamp.code));
  db.restoreBackup(backupBefore.name || path.basename(backupBefore.path || backupBefore));
  check('after restoring a backup from before that print, the database has no record of it',
    !db.printLog().some(x => x.id === sendingId && x.status === 'sent'));
  const afterRestore = await printing.planPrint([fresh.outputPath], {}, deps).catch(e => e);
  check('but the print is still known: printing it again asks for a reprint',
    !(afterRestore instanceof Error) && afterRestore.alreadyPrinted.length === 1, afterRestore instanceof Error ? afterRestore.message : '');
}

/* ---------------- repeat orders ignore case and spaces (audit N43) ---------------- */
{
  check('an order stamped as C-1 is found as " c-1 "', !!db.shippedOrder(' c-1 ') && db.shippedOrder('c-1').id === db.shippedOrder('C-1').id);
  const rows = bulk.parse('name;address;postcode;city;country;order\nClient Fictif;1 Rue Fictive;75001;Paris;FR;c-1\n').rows;
  const pv = await maker.preview(rows, opts);
  check('a list with the same order in other case is flagged as already stamped', pv.rows[0].problems.some(x => /already stamped/.test(x)));
}

/* ---------------- limits and untrusted rows ---------------- */
{
  let msg = null; try { await maker.create(Array.from({ length: 201 }, () => ({})), opts); } catch (e) { msg = e.message; }
  check('create refuses more than 200 rows', /At most 200/.test(msg || ''));
  const forged = [{ index: 1, name: 'Forged', line1: '1 Rue Fictive', postcode: '75001', city: 'Paris', country: 'Atlantis', countryCode: 'FR', problems: [] }];
  const r = await maker.create(forged, opts);
  check('rows are checked again in main: a forged country code is not trusted', r.made === 0 && r.skipped === 1 && /Unknown country/.test(r.results[0].error));
}
} finally {
  try { db.close(); } catch {}
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nbulk: all passed');
process.exit(fails ? 1 : 0);
