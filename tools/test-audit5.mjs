// Audit 5: N11 (an envelope that already carries an inventory stamp, or unreadable text, is
// refused), N14 (own code drawn twice counts once, any stray code refused), N10 (the ledger copy
// in a folder set after start-up is read at once), and the read-only old-output scanner.
// Throwaway folders only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as pdflib from 'pdf-lib';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope } from '../renderer/lib/envelope.js';
import { composeEnvelope, placementFromSettings } from '../renderer/lib/compose.js';
import { checkPendingCrops } from './cropcheck-node.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');
const { createModeA } = require('../electron/modea.js');
const { PDFDocument, PDFName } = pdflib;

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-audit5-'));
const fx = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname;

db.init(path.join(TMP, 'user'));
db.setSettings({ output_dir: path.join(TMP, 'out'), sender_name: FIXTURE_SENDER.name, sender_postcode: FIXTURE_SENDER.postcode });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
const modeA = createModeA({ db, output });
const sheetBytes = new Uint8Array(fs.readFileSync(fx('fixture-domestic-verte-suivie-20g.pdf')));
const det = await detectStamps(await loadPdf(sheetBytes));
const sha = crypto.createHash('sha256').update(sheetBytes).digest('hex');
const stored = path.join(db.getPaths().sheets, sha.slice(0, 16) + '.pdf');
fs.writeFileSync(stored, sheetBytes);
db.importSheet({ filename: 'dom.pdf', storedPath: stored, sha256: sha, pageCount: 1,
  stamps: det.cells.map(c => ({ pageIndex: 0, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h, code: c.code, productId: 'FR-LVS-20' })) });
await checkPendingCrops(db);

const envFile = fx('envelopes/fixture-envelope-1000000001-1760000000.pdf');
const envBytes = new Uint8Array(fs.readFileSync(envFile));
const a = await analyseEnvelope(await loadPdf(envBytes), 0, db.getSettings());
const spec = (bytes, ids, over = {}) => ({ envelopeBytes: bytes, pageIndex: 0, stampIds: ids, keepOut: a.safeRects,
  filename: 'x.pdf', shipment: { order_id: `N11-${Math.random()}`, recipient_name: 'x', scope: 'domestic', product_id: 'FR-LVS-20' }, ...over });

/* an envelope as v0.2 wrote it: the whole sheet page embedded (every stamp of the sheet inside) */
async function oldStyleOutput() {
  const out = await PDFDocument.load(envBytes);
  const page = out.getPage(0);
  const c = det.cells[0];
  const emb = await out.embedPage((await PDFDocument.load(sheetBytes)).getPage(0), { left: c.x, bottom: c.y, right: c.x + c.w, top: c.y + c.h });
  page.drawPage(emb, { x: 280, y: 200, width: c.w, height: c.h });
  return new Uint8Array(await out.save());
}
const old = await oldStyleOutput();

const s1 = db.reserveStamp('FR-LVS-20');
const m1 = await rejects(modeA.stampEnvelope(spec(old, [s1.id], { keepOut: [] })));
check('N11: an envelope already carrying inventory stamps (a v0.2 output) is refused', m1 === 'This envelope already carries a stamp from your inventory.', m1 || 'stamped');
check('N11: ... nothing recorded, the stamp stays reserved', db.getStamp(s1.id).status === 'reserved' && db.searchShipments({}).length === 0);

const blind = await PDFDocument.load(envBytes);
const ctx = blind.context;
const t0 = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Helvetica', Encoding: 'Identity-H',
  DescendantFonts: [ctx.register(ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Helvetica',
    CIDSystemInfo: { Registry: pdflib.PDFString.of('Adobe'), Ordering: pdflib.PDFString.of('Identity'), Supplement: 0 } }))] }));
blind.getPage(0).node.setFontDictionary(PDFName.of('Blind'), t0);
const extra = ctx.register(ctx.flateStream('BT /Blind 6 Tf 1 0 0 1 20 20 Tm <00410042> Tj ET'));
const cont = blind.getPage(0).node.Contents();
const arr = ctx.obj([]);
if (cont instanceof pdflib.PDFArray) cont.asArray().forEach(x => arr.push(x)); else arr.push(blind.getPage(0).node.get(PDFName.of('Contents')));
arr.push(extra);
blind.getPage(0).node.set(PDFName.of('Contents'), arr);
const blindBytes = new Uint8Array(await blind.save());
fs.writeFileSync(path.join(TMP, 'blind.pdf'), blindBytes);
const m2 = await rejects(modeA.stampEnvelope(spec(blindBytes, [s1.id], { keepOut: [] })));
check('N11: an envelope with text that cannot be read (it could hide a code) is refused', /cannot be checked/.test(m2 || ''), m2 || 'stamped');

const r = await modeA.stampEnvelope(spec(envBytes, [s1.id]));
check('a clean envelope still goes through', fs.existsSync(r.outputPath));
const m3 = await rejects(modeA.stampEnvelope(spec(new Uint8Array(fs.readFileSync(r.outputPath)), [db.reserveStamp('FR-LVS-20').id], { keepOut: [] })));
check('N11: a v0.3 output dropped back in (its own stamp is in the inventory, used) is refused', m3 === 'This envelope already carries a stamp from your inventory.', m3 || 'stamped');
db.releaseStamps(db.listStamps({ status: 'reserved' }).map(s => s.id));

/* N17: any SD number on an incoming envelope, even one the inventory has never seen */
{
  const foreign = await PDFDocument.load(envBytes);
  foreign.getPage(0).drawText('SD : 12345678901234Z', { x: 20, y: 20, size: 5, font: await foreign.embedFont(pdflib.StandardFonts.Helvetica) });
  const s9 = db.reserveStamp('FR-LVS-20');
  const m9 = await rejects(modeA.stampEnvelope(spec(new Uint8Array(await foreign.save()), [s9.id], { keepOut: [] })));
  check('N17: an envelope carrying an SD number the inventory has never seen is refused', /already carries a stamp/.test(m9 || ''), m9 || 'stamped');
  db.releaseStamps([s9.id]);
}
/* N18: what output:write may write */
{
  check('N18: a print file of used stamps only is accepted', await modeA.checkPrintFile(new Uint8Array(fs.readFileSync(r.outputPath))));
  const n18 = await rejects(modeA.checkPrintFile(old));
  check('N18: a PDF carrying a stamp not recorded as used is refused', /not recorded as used/.test(n18 || ''), n18 || 'accepted');
  check('N18: a plain envelope with no stamp is accepted', await modeA.checkPrintFile(envBytes));
}

/* N14 */
const s2 = db.reserveStamp('FR-LVS-20');
const one = await composeEnvelope({ envelopeBytes: envBytes, pageIndex: 0, placement: placementFromSettings(db.getSettings()),
  stamps: [{ sheetBytes, pageIndex: 0, rect: { x: s2.x, y: s2.y, w: s2.w, h: s2.h } }] });
const twice = await PDFDocument.load(one.bytes);
const font = await twice.embedFont(pdflib.StandardFonts.Helvetica);
twice.getPage(0).drawText(`SD : ${s2.code}`, { x: 5, y: 5, size: 1, font, opacity: 0 });
check('N14: the stamp\'s own code drawn twice still counts as that stamp', await modeA.holdsExactly(new Uint8Array(await twice.save()), [s2.id], []));
const stray = await PDFDocument.load(one.bytes);
stray.getPage(0).drawText(`SD : ${det.cells[11].code}`, { x: 5, y: 5, size: 1, font: await stray.embedFont(pdflib.StandardFonts.Helvetica) });
check('N14: any other code in the output is refused', !(await modeA.holdsExactly(new Uint8Array(await stray.save()), [s2.id], [])));
db.releaseStamps([s2.id]);

/* the old-output scanner, on a folder with an old-style output and a clean v0.3 one */
const folder = path.join(TMP, 'old-outputs');
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, 'order-old.pdf'), old);
fs.copyFileSync(r.outputPath, path.join(folder, 'order-new.pdf'));
fs.writeFileSync(path.join(folder, 'notes.txt'), 'not a pdf');
const dbCopy = path.join(TMP, 'copy.db');
db.backup('scan');
fs.copyFileSync(db.listBackups()[0].path, dbCopy);
const before = fs.readdirSync(folder).map(f => fs.statSync(path.join(folder, f)).mtimeMs).join();
const scan = execFileSync(process.execPath, [new URL('./scan-old-outputs.mjs', import.meta.url).pathname, '--db', dbCopy, folder],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString();
check('scanner: the old output is flagged with the unused stamps it carries', /EXPOSED  file +\d+: 12 SD number\(s\); available 11/.test(scan), scan.split('\n')[1]);
check('scanner: the v0.3 output carries only its own, used stamp', /ok       file +\d+: 1 SD number\(s\); available 0, reserved 0, used 1/.test(scan));
check('scanner: totals', /1 file\(s\) need attention: 11 distinct SD number\(s\) of stamps still available/.test(scan), scan.trim().split('\n').slice(-2)[0]);
check('N15: no file names (they carry buyers\' names): files shown by number and order', !scan.includes('order-old.pdf') && /file +\d+/.test(scan));
check('N16: a file with unreadable text is flagged CHECK and counted', (() => {
  fs.copyFileSync(path.join(TMP, 'blind.pdf'), path.join(folder, 'blind.pdf'));
  const out = execFileSync(process.execPath, [new URL('./scan-old-outputs.mjs', import.meta.url).pathname, '--db', dbCopy, folder],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString();
  fs.rmSync(path.join(folder, 'blind.pdf'));
  return /CHECK +file/.test(out) && /2 file\(s\) need attention/.test(out);
})());
check('scanner: codes shown only by their last 4 characters', !det.cells.some(c => scan.includes(c.code)) && scan.includes('…' + det.cells[5].code.slice(-4)));
check('scanner: writes nothing', fs.readdirSync(folder).map(f => fs.statSync(path.join(folder, f)).mtimeMs).join() === before
  && fs.readdirSync(folder).length === 3);

/* the in-app helper: scan in main, then void what is exposed */
{
  const { scanOldOutputs } = require('../electron/oldoutputs.js');
  const statusOf = (c) => (db.raw().prepare('SELECT status FROM stamps WHERE code = ?').get(c) || {}).status || null;
  const backupBefore = db.backup('before-void');
  const res = await scanOldOutputs(folder, statusOf);
  check('check old envelopes: the old file and its 11 unused stamps are found', res.exposed.length === 11
    && res.files.some(f => f.name === 'order-old.pdf' && f.codes.length === 12), `${res.exposed.length}`);
  const usedCode = db.raw().prepare("SELECT code FROM stamps WHERE status='used'").get().code;
  const v = db.voidCodes([...res.exposed, usedCode, 'NOT-A-CODE'], 'test');
  check('void these stamps: every exposed stamp is voided', v.voided.length === 11 && db.stampSummary().every(r => !r.available));
  check('void these stamps: a used one is refused and stays used', v.refused.length === 1 && v.refused[0].code === usedCode
    && db.raw().prepare('SELECT status FROM stamps WHERE code=?').get(usedCode).status === 'used');
  check('void these stamps: an unknown code is reported, not guessed', v.unknown.length === 1);
  check('void these stamps: the voided codes are in the used-codes record', res.exposed.every(c => fs.readFileSync(db.getPaths().usedLedger, 'utf8').includes(c)));
  db.restoreBackup(path.basename(backupBefore));
  check('void these stamps: a backup from before the void does not bring them back', db.stampSummary().every(r => !r.available)
    && db.reserveStamp('FR-LVS-20') === null);
  check('void these stamps: doing it twice is harmless', db.voidCodes(res.exposed.slice(0, 2)).alreadyVoid.length === 2);
  // N20: a stamp voided by hand earlier (never in the record), then found on an old file, is locked too
  db.importSheet({ filename: 'n20', storedPath: '/x/n20', sha256: 'n20', pageCount: 1,
    stamps: [{ pageIndex: 0, cellIndex: 0, x: 0, y: 0, w: 1, h: 1, code: '99000000000088X', productId: 'FR-LVS-20', cropVerified: true }] });
  const extra = db.raw().prepare("SELECT id, code FROM stamps WHERE code='99000000000088X'").get();
  db.voidStamp(extra.id, 'misprint');
  const lockedBefore = db.inLedger(extra.code);
  const vr = db.voidCodes([extra.code]);
  check('N20: a stamp already voided by hand is locked when an old file exposes it (cannot be restored)',
    !lockedBefore && vr.alreadyVoid.length === 1 && db.inLedger(extra.code) && db.restoreStamp(extra.id) === false,
    `in record before: ${lockedBefore}, after: ${db.inLedger(extra.code)}`);
  // N20 rest: a hand-voided stamp on an old file, not yet in the record, is offered for locking
  {
    db.importSheet({ filename: 'n20b', storedPath: '/x/n20b', sha256: 'n20b', pageCount: 1,
      stamps: [{ pageIndex: 0, cellIndex: 0, x: 0, y: 0, w: 1, h: 1, code: '99000000000066X', productId: 'FR-LVS-20', cropVerified: true }] });
    db.voidStamp(db.raw().prepare("SELECT id FROM stamps WHERE code='99000000000066X'").get().id, 'misprint');
    const lone = await PDFDocument.load(envBytes);
    lone.getPage(0).drawText('SD : 99000000000066X', { x: 5, y: 5, size: 4, font: await lone.embedFont(pdflib.StandardFonts.Helvetica) });
    fs.writeFileSync(path.join(folder, 'hand-voided.pdf'), await lone.save());
    const r2 = await scanOldOutputs(folder, statusOf, (c) => db.inLedger(c));
    fs.rmSync(path.join(folder, 'hand-voided.pdf'));
    check('N20: a stamp voided by hand and found on an old file is offered for locking', r2.lockable.includes('99000000000066X')
      && !r2.exposed.includes('99000000000066X'), JSON.stringify(r2.lockable));
    check('N20: locking it puts it in the record', db.voidCodes(r2.lockable).alreadyVoid.length >= 1 && db.inLedger('99000000000066X'));
  }
  // N22: main voids only codes from the last check
  const { createExposedGuard } = require('../electron/oldoutputs.js');
  const g = createExposedGuard();
  g.remember(res.exposed.slice(0, 3));
  const pick = g.pick([...res.exposed.slice(0, 2), '99000000000099X']);
  check('N22: only codes from the last check pass, others are refused', pick.allowed.length === 2 && pick.refused.length === 1);
  g.remember([]);
  check('N22: after a check that found nothing, nothing can be voided', g.pick(res.exposed).allowed.length === 0);
  check('the old envelope files were not touched', fs.existsSync(path.join(folder, 'order-old.pdf')) && fs.readdirSync(folder).length === 3);
}
db.close();

/* N10: the poc5 scenario */
const R = path.join(TMP, 'n10'), OUT = path.join(TMP, 'n10-out');
const st = (c) => [{ pageIndex: 0, cellIndex: 0, x: 0, y: 0, w: 1, h: 1, code: c, productId: 'FR-LVS-20', cropVerified: true }];
const ship = { marketplace: null, order_id: 'O', recipient_name: 'x', recipient_address: '', dest_country: 'France', dest_country_code: 'FR',
  scope: 'domestic', tracked: 0, tracking_number: null, product_id: 'FR-LVS-20', postage_cents: 0, source_pdf: null, source_page: null, output_pdf: null };
db.init(R); db.setSettings({ output_dir: OUT });
db.importSheet({ filename: 'a', storedPath: '/x/a', sha256: 'a1', pageCount: 1, stamps: st('99000000000077X') });
db.commitShipment(ship, [db.reserveStamp('FR-LVS-20').id]); db.close();
fs.rmSync(path.join(R, 'data'), { recursive: true });
db.init(R);
if (!db.getSettings().output_dir) db.setSettings({ output_dir: OUT });   // what main.js does after init
db.importSheet({ filename: 'a2', storedPath: '/x/a2', sha256: 'a2', pageCount: 1, stamps: st('99000000000077X') });
check('N10: right after the wipe, the re-imported printed stamp is void, not reservable (same launch)',
  db.reserveStamp('FR-LVS-20') === null && db.listStamps({})[0].status === 'void');
db.close();

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
