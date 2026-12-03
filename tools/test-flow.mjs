// Full workflow test against a throwaway database: import a sheet, ship envelopes,
// and prove a stamp can never be used twice.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { findStampSheet, findEnvelopes, internationalFixture } from './locate.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';
import { detectStamps, guessProduct } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope, parseFilename } from '../renderer/lib/envelope.js';
import { composeEnvelope, collides, outsidePage } from '../renderer/lib/compose.js';
import { checkPendingCrops } from './cropcheck-node.mjs';

const require = createRequire(import.meta.url);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-test-'));
const db = require('../electron/db.js');
const { normaliseCountry, COUNTER_ONLY } = require('../electron/postage.js');
db.init(TMP);
db.setSettings({ sender_name: FIXTURE_SENDER.name, sender_postcode: FIXTURE_SENDER.postcode });

let fails = 0;
const check = (n, c, x='') => { console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  '+x:''}`); if(!c) fails++; };

const SHEETINFO = findStampSheet();
const SHEET = SHEETINFO.path;
console.log(`      stamp sheet: ${path.basename(SHEET)}${SHEETINFO.real ? ' (real)' : ' (generated fixture)'}`);
const sheetBytes = new Uint8Array(fs.readFileSync(SHEET));
const sheetDoc = await loadPdf(sheetBytes);
const det = await detectStamps(sheetDoc);
const products = db.listProducts();
const productId = guessProduct(det.cells, products).productId;

/* --- import --- */
const sha = crypto.createHash('sha256').update(Buffer.from(sheetBytes)).digest('hex');
const stored = path.join(TMP, 'data/sheets', sha.slice(0,16) + '.pdf');
fs.writeFileSync(stored, Buffer.from(sheetBytes));
const imp = db.importSheet({
  filename: path.basename(SHEET), storedPath: stored, sha256: sha,
  pageCount: sheetDoc.numPages, layout: '12 cells', supplier: 'laposte.fr',
  purchaseDate: '2026-09-05', notes: null,
  stamps: det.cells.map(c => ({ pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h,
                                code: c.code, productId, country: 'FR', costCents: 199 })),
});
check('12 stamps imported', imp.added === 12, `added ${imp.added}`);
/* --- audit N1: a stamp is only usable once its cut has been checked --- */
check('freshly imported stamps wait for their crop check, none is available yet',
  db.stampSummary().find(r => r.product_id === productId).available === 0
  && db.stampSummary().find(r => r.product_id === productId).unchecked === 12);
check('an unchecked stamp cannot be reserved', db.reserveStamp(productId) === null);
const cc = await checkPendingCrops(db);
check('the crop check (render, no ink outside the cell) passes every stamp of the sheet', cc.checked === 12 && cc.failed === 0,
  JSON.stringify(cc));
check('inventory reports 12 available',
  db.stampSummary().find(r => r.product_id === productId).available === 12);
check('nothing is left waiting for the check', db.cropPending().length === 0);

/* --- re-import is refused --- */
check('re-importing the same sheet is refused', !!db.findSheetByHash(sha));
const dupRun = () => { try { db.importSheet({ filename:'dup', storedPath:stored, sha256:sha, pageCount:1,
  layout:null, supplier:null, purchaseDate:null, notes:null, stamps:[] }); return false; } catch { return true; } };
check('duplicate sha256 import throws', dupRun());

/* --- a sheet sharing one code with an existing one only adds the new stamps --- */
const sha2 = crypto.createHash('sha256').update(Buffer.from('different')).digest('hex');
const overlap = db.importSheet({ filename:'overlap.pdf', storedPath: stored, sha256: sha2, pageCount:1,
  layout:null, supplier:null, purchaseDate:null, notes:null,
  stamps: [
    { pageIndex:0, cellIndex:0, x:1,y:1,w:1,h:1, code: det.cells[0].code, productId, country:'FR', costCents:199 },
    { pageIndex:0, cellIndex:1, x:1,y:1,w:1,h:1, code: '99000999999999X', productId, country:'FR', costCents:199 },
  ]});
check('a stamp code already in inventory is skipped, not duplicated',
  overlap.added === 1 && overlap.skipped.length === 1, `added ${overlap.added} skipped ${overlap.skipped.length}`);

/* --- audit H3: main refuses stamps without a valid SD number, whatever the renderer sends --- */
{
  const before = db.listStamps({}).length;
  const sha3 = crypto.createHash('sha256').update(Buffer.from('no-codes')).digest('hex');
  const r = db.importSheet({ filename:'bad-codes.pdf', storedPath: stored, sha256: sha3, pageCount:1,
    layout:null, supplier:null, purchaseDate:null, notes:null,
    stamps: [null, '', 'ABCDEFGHIJKL', '99000159564', 'SD 99000159564600X'].map((code, i) =>
      ({ pageIndex:0, cellIndex:10 + i, x:1,y:1,w:1,h:1, code, productId, country:'FR', costCents:199 })) });
  check('H3: stamps with a missing, empty or malformed SD number are not imported',
    r.added === 0 && r.skipped.length === 5 && db.listStamps({}).length === before, `added ${r.added}, skipped ${r.skipped.length}`);
  check('H3: each is reported with the reason: missing, or a code shape never seen ("tell us")',
    r.skipped.filter(x => x.issue === 'missing').length === 2
    && r.skipped.filter(x => x.issue === 'unrecognised' && /doesn't look like any stamp code we have seen/.test(x.reason)).length === 3,
    JSON.stringify(r.skipped.map(x => x.issue)));
  const sha4 = crypto.createHash('sha256').update(Buffer.from('spaced')).digest('hex');
  const spaced = det.cells[1].code.replace(/(.{4})/g, '$1 ').toLowerCase();
  const r2 = db.importSheet({ filename:'spaced.pdf', storedPath: stored, sha256: sha4, pageCount:1,
    layout:null, supplier:null, purchaseDate:null, notes:null,
    stamps: [{ pageIndex:0, cellIndex:20, x:1,y:1,w:1,h:1, code: spaced, productId, country:'FR', costCents:199 }] });
  check('H4: the same code written with spaces or lower case is the same stamp (skipped as a duplicate)',
    r2.added === 0 && r2.skipped.length === 1 && /UNIQUE/i.test(r2.skipped[0].reason), JSON.stringify(r2.skipped));
}

/* --- ship every envelope --- */
const ENVS = findEnvelopes(12);
const settings = db.getSettings();
const usedCodes = new Set();
let shipped = 0, skippedCounter = 0;
for (const f of ENVS) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  const doc = await loadPdf(bytes);
  const a = await analyseEnvelope(doc, 0, settings);
  const cc = normaliseCountry(a.recipient.country);
  if (!cc || COUNTER_ONLY(cc)) { skippedCounter++; continue; }
  const st = db.reserveStamp(productId);
  if (!st) break;
  const res = await composeEnvelope({
    envelopeBytes: bytes, pageIndex: 0,
    stamps: [{ sheetBytes, pageIndex: st.page_index, rect: { x: st.x, y: st.y, w: st.w, h: st.h } }],
    placement: { scalePct: Number(settings.stamp_scale_pct), anchor: 'top-right',
                 marginRightMm: Number(settings.margin_right_mm), marginTopMm: Number(settings.margin_top_mm), gapMm: 3 },
  });
  const r = res.stampRects[0];
  if (collides(r, a.safeRects, 2) || outsidePage(r, res.pageWidth, res.pageHeight)) { db.releaseStamps([st.id]); continue; }
  check(`stamp ${st.code} not reused`, !usedCodes.has(st.code));
  usedCodes.add(st.code);
  db.commitShipment({
    order_id: parseFilename(path.basename(f)).orderId, recipient_name: a.recipient.name,
    recipient_address: [...a.recipient.street, `${a.recipient.postcode} ${a.recipient.city}`].join('\n'),
    dest_country: a.recipient.country, dest_country_code: cc, scope: cc === 'FR' ? 'domestic' : 'international',
    tracked: 1, tracking_number: st.code, product_id: productId, postage_cents: 199,
    source_pdf: f, source_page: 0, output_pdf: path.join(TMP, path.basename(f)),
  }, [st.id]);
  shipped++;
}
console.log(`      shipped ${shipped}, counter-only skipped ${skippedCounter}`);
check('at least 6 envelopes shipped', shipped >= 6, `${shipped}`);

const sum = db.stampSummary().find(r => r.product_id === productId);
check('available count dropped by exactly the number shipped',
  sum.available === 12 - shipped, `available ${sum.available} used ${sum.used}`);
check('the extra stamp from the overlapping sheet still waits for its crop check, so it is not offered',
  sum.unchecked === 1, `${sum.unchecked}`);
check('used count equals shipments', sum.used === shipped);
check('nothing left reserved', sum.reserved === 0, `${sum.reserved}`);
{
  // 6-month validity: stamps and sheets say when they were bought and whether they are old
  const raw = db.raw();
  raw.prepare("UPDATE sheets SET purchase_date = date('now', '-7 months')").run();
  const rows = db.listStamps({ status: 'available' });
  check('6 months: stamps from a sheet bought over 6 months ago are flagged, with the date', rows.length && rows.every(r => r.old_warning === 1 && r.bought_on));
  check('6 months: the summary counts them (checked or not yet checked)', db.stampSummary().find(r => r.product_id === productId).old === sum.available + sum.unchecked);
  raw.prepare("UPDATE sheets SET purchase_date = date('now', '-1 months')").run();
  check('6 months: a recent sheet is not flagged', db.listStamps({ status: 'available' }).every(r => r.old_warning === 0));
  const sheets = db.listSheets();
  check('used up: a sheet with stamps left is not used up', sheets.some(s => s.total > 0 && !s.used_up));
}

/* --- a used stamp can never be handed out again --- */
const usedIds = db.listStamps({ status: 'used' }).map(s => s.id);
check('reserveStampById refuses a used stamp', db.reserveStampById(usedIds[0]) === null);
let threw = false;
const SENTINEL = 'ZZ-REUSE-PROBE-9173';
try { db.commitShipment({ order_id:SENTINEL, recipient_name:SENTINEL, recipient_address:'', dest_country:'FRANCE',
  dest_country_code:'FR', scope:'domestic', tracked:1, tracking_number:SENTINEL, product_id:productId,
  postage_cents:199, source_pdf:'', source_page:0, output_pdf:'' }, [usedIds[0]]); } catch { threw = true; }
check('committing a shipment with an already-used stamp throws', threw);
check('the failed commit did not create a shipment row',
  db.searchShipments({ q: SENTINEL, limit:10 }).length === 0);

/* --- reservations survive being released --- */
const r1 = db.reserveStamp(productId);
check('a reserved stamp is not offered to the next caller',
  db.reserveStamp(productId)?.id !== r1?.id);
db.releaseStamps([r1.id]);
check('released stamp returns to available', db.getStamp(r1.id).status === 'available');

/* --- search --- */
const all = db.searchShipments({ limit: 100 });
check('every shipment stored a tracking number', all.every(s => s.tracking_number));
check('search by tracking number finds the shipment',
  db.searchShipments({ q: all[0].tracking_number }).length === 1);
check('search by recipient finds the shipment',
  db.searchShipments({ q: all[0].recipient_name.split(' ')[0] }).length >= 1);
check('dashboard totals match', db.dashboard().total === shipped);

/* --- arrival tracking --- */
const one = all[0].id;
check('a new shipment starts in transit', db.getShipment(one).arrived_at === null);
check('everything is counted as in transit to begin with',
  db.dashboard().inTransit === shipped && db.dashboard().arrived === 0);
const at = db.setArrived(one, true);
check('marking arrived stores a timestamp', !!at && !!db.getShipment(one).arrived_at, String(at));
check('arrived filter finds it', db.searchShipments({ arrived: 'yes' }).map(s => s.id).includes(one));
check('in-transit filter no longer lists it', !db.searchShipments({ arrived: 'no' }).map(s => s.id).includes(one));
check('dashboard moves it across',
  db.dashboard().arrived === 1 && db.dashboard().inTransit === shipped - 1);
db.setArrived(one, false);
check('un-marking clears it again', db.getShipment(one).arrived_at === null);
check('it returns to in transit', db.searchShipments({ arrived: 'no' }).map(s => s.id).includes(one));
check('arrival does not touch the stamp', db.getShipment(one).stamps.length === 1);

/* --- the migration is additive and repeatable --- */
const before = db.raw().prepare('SELECT COUNT(*) c FROM shipments').get().c;
db.raw().exec("CREATE INDEX IF NOT EXISTS ix_ship_arrived ON shipments(arrived_at)");
check('re-running the migration keeps every shipment',
  db.raw().prepare('SELECT COUNT(*) c FROM shipments').get().c === before);

/* --- void / restore can never bring a printed stamp back --- */
const printed = db.listStamps({ status: 'used' })[0];
check('a used stamp cannot be voided', db.voidStamp(printed.id, 'test') === false);
check('it is still used and still linked to its shipment',
  db.getStamp(printed.id).status === 'used' && db.getStamp(printed.id).shipment_id !== null);
check('a used stamp cannot be restored', db.restoreStamp(printed.id) === false);
// Even if something forced it to void and cut the shipment link, the shipment_stamps
// history still refuses the restore.
db.raw().prepare("UPDATE stamps SET status='void', shipment_id=NULL WHERE id=?").run(printed.id);
check('a stamp with shipment history is never restored, even after tampering',
  db.restoreStamp(printed.id) === false && db.getStamp(printed.id).status === 'void');
db.raw().prepare("UPDATE stamps SET status='used', shipment_id=(SELECT shipment_id FROM shipment_stamps WHERE stamp_id=?) WHERE id=?").run(printed.id, printed.id);
const spare = db.listStamps({ status: 'available' })[0];
check('an unused stamp can be voided', db.voidStamp(spare.id, 'misprint') === true);
check('the void reason is kept', db.getStamp(spare.id).void_reason === 'misprint');
check('a voided stamp is never handed out',
  db.reserveStampById(spare.id) === null);
check('an unused voided stamp can be restored', db.restoreStamp(spare.id) === true && db.getStamp(spare.id).status === 'available');

/* --- cancelled shipments --- */
const cx = db.searchShipments({ limit: 1 })[0].id;
db.updateShipment(cx, { status: 'cancelled' });
check('a cancelled shipment leaves the in-transit count', db.dashboard().inTransit === shipped - 1 && db.dashboard().cancelled === 1);
check('the cancelled filter finds it', db.searchShipments({ arrived: 'cancelled' }).map(s => s.id).includes(cx));
check('the in-transit filter skips it', !db.searchShipments({ arrived: 'no' }).map(s => s.id).includes(cx));
check('its stamp stays used', db.getShipment(cx).stamps.every(st => db.getStamp(st.id).status === 'used'));
let badStatus = false;
try { db.updateShipment(cx, { status: 'whatever' }); } catch { badStatus = true; }
check('an unknown status is refused', badStatus);
db.updateShipment(cx, { status: 'printed' });

/* --- backups --- */
const b1 = db.backup('test');
check('a backup file is written', fs.existsSync(b1) && fs.statSync(b1).size > 0);
{
  const Database = require('better-sqlite3');
  const copy = new Database(b1, { readonly: true });
  check('the backup holds every shipment and stamp',
    copy.prepare('SELECT COUNT(*) c FROM shipments').get().c === db.raw().prepare('SELECT COUNT(*) c FROM shipments').get().c &&
    copy.prepare('SELECT COUNT(*) c FROM stamps').get().c === db.raw().prepare('SELECT COUNT(*) c FROM stamps').get().c);
  copy.close();
}
for (let i = 0; i < 35; i++) {
  fs.writeFileSync(path.join(db.getPaths().backups, `stampnship-2000-01-01T00-00-${String(i).padStart(2, '0')}-old.db`), 'x');
}
fs.writeFileSync(path.join(db.getPaths().backups, 'keep-me.txt'), 'not ours');
db.backup('prune');
const kept = fs.readdirSync(db.getPaths().backups);
check('only the newest 30 backups are kept', kept.filter(n => n.startsWith('stampnship-')).length === 30, `${kept.length}`);
check('files the app did not create are left alone', kept.includes('keep-me.txt'));

/* --- stale sheet paths are resolved --- */
const sheetRow = db.listSheets()[0];
check('a stored sheet path resolves', db.resolveSheetPath(sheetRow.stored_path) === sheetRow.stored_path);
check('a stale absolute path falls back to the sheets folder',
  db.resolveSheetPath('/nowhere/old/ShipAndStamp/data/sheets/' + path.basename(sheetRow.stored_path)) === sheetRow.stored_path);

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
