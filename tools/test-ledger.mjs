// Audit H1: restoring a backup must never bring back a stamp printed after it was taken.
// The used-codes ledger (data/used-codes.log) survives the restore and voids such stamps.
// Throwaway folders only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-ledger-'));
const ship = (o) => ({ marketplace: null, order_id: null, recipient_name: 'x', recipient_address: '', dest_country: 'France',
  dest_country_code: 'FR', scope: 'domestic', tracked: 0, tracking_number: null, product_id: 'FR-LVS-20', postage_cents: 0,
  source_pdf: null, source_page: null, output_pdf: null, ...o });
const stampsFor = (codes) => codes.map((c, i) => ({ pageIndex: 0, cellIndex: i, x: 21, y: 709, w: 178.74, h: 94.92,
  code: c, productId: 'FR-LVS-20', cropVerified: true }));
const status = (code) => db.raw().prepare('SELECT status, void_reason FROM stamps WHERE code=?').get(code);

const dir = path.join(TMP, 'user');
db.init(dir);
const imp = db.importSheet({ filename: 'b.pdf', storedPath: '/x/b.pdf', sha256: 'sha-b', pageCount: 1,
  stamps: stampsFor(['99000000000002X', '99000000000003X']) });
check('fixture: two stamps', imp.added === 2);

/* the audit's scenario: back up, print a stamp, restore the backup */
const before = db.backup('manual');
const s = db.reserveStamp('FR-LVS-20');
db.commitShipment(ship({ order_id: 'O1' }), [s.id]);
const ledgerText = fs.readFileSync(db.getPaths().usedLedger, 'utf8');
check('a printed stamp is in the ledger before commitShipment returns', ledgerText.includes(s.code), ledgerText.trim());

const r = db.restoreBackup(path.basename(before));
check('in-app restore reports what it did', r.restored === path.basename(before) && r.voided === 1 && /before-restore/.test(r.savedAs),
  JSON.stringify(r));
check('H1: after restoring, the printed stamp is not available', status(s.code).status === 'void', JSON.stringify(status(s.code)));
check('H1: ... it says why', /before a backup was restored/.test(status(s.code).void_reason));
check('H1: ... and it cannot be reserved again', db.reserveStamp('FR-LVS-20')?.code !== s.code);
db.releaseStamps(db.listStamps({ status: 'reserved' }).map(x => x.id));
check('H1: ... nor put back by hand', db.restoreStamp(db.raw().prepare('SELECT id FROM stamps WHERE code=?').get(s.code).id) === false);
check('the other stamp is still available', status('99000000000003X').status === 'available');
check('restore removed the old WAL/SHM pairing (database opens and reads)', db.stampSummary().length === 1);

/* the README's old way, copying a backup file over the database, is caught at next launch */
const s2 = db.reserveStamp('FR-LVS-20');
db.commitShipment(ship({ order_id: 'O2' }), [s2.id]);
const dbFile = db.getPaths().dbFile;
db.close();
fs.copyFileSync(before, dbFile);
for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
db.init(dir);
check('a backup copied over by hand: both printed stamps are void at next launch',
  status(s.code).status === 'void' && status(s2.code).status === 'void' && db.ledgerVoided() === 2);

/* re-importing the sheet into a backup from before it was imported */
const empty = path.join(TMP, 'other');
db.close();
fs.mkdirSync(path.join(empty, 'data'), { recursive: true });
fs.copyFileSync(db.layout(dir).usedLedger, db.layout(empty).usedLedger);
db.init(empty);
const again = db.importSheet({ filename: 'b.pdf', storedPath: '/x/b2.pdf', sha256: 'sha-b2', pageCount: 1,
  stamps: stampsFor(['99000000000002X', '99000000000003X']) });
check('a sheet imported again comes in with its printed stamps void', again.voidedUsed === 2
  && status('99000000000002X').status === 'void' && status('99000000000003X').status === 'void');

/* audit N5: stamps printed before the ledger existed (v0.2) are recorded at the next launch */
{
  db.close();
  const v02 = path.join(TMP, 'v02');
  db.init(v02);
  const outDir = path.join(TMP, 'v02-out'), watch = path.join(TMP, 'v02-watch');
  db.setSettings({ output_dir: outDir, watch_dir: watch });
  db.importSheet({ filename: 'd.pdf', storedPath: '/x/d.pdf', sha256: 'sha-d', pageCount: 1,
    stamps: stampsFor(['99000000000021X', '99000000000022X']) });
  const old = db.backup('manual');
  const u = db.reserveStamp('FR-LVS-20');
  db.commitShipment(ship({ order_id: 'V1' }), [u.id]);
  db.close();
  // a v0.2 install has no ledger at all
  for (const f of [db.layout(v02).usedLedger, path.join(outDir, '.stampnship-used-codes.log'), path.join(watch, '.stampnship-used-codes.log')]) fs.rmSync(f, { force: true });
  db.init(v02);                                   // first v0.3 launch: backfill
  check('N5: the first launch records stamps already printed', fs.readFileSync(db.getPaths().usedLedger, 'utf8').includes(u.code));
  db.restoreBackup(path.basename(old));
  check('N5: restoring a backup from before that print keeps the stamp used (void, not available)',
    status(u.code).status === 'void' && db.reserveStamp('FR-LVS-20')?.code !== u.code, JSON.stringify(status(u.code)));
  db.releaseStamps(db.listStamps({ status: 'reserved' }).map(x => x.id));

  /* audit N7: the data folder deleted, the sheet imported again from the watched folder */
  db.close();
  fs.rmSync(path.join(v02, 'data'), { recursive: true, force: true });
  db.init(v02);
  db.setSettings({ output_dir: outDir, watch_dir: watch });
  db.close();
  db.init(v02);                                   // the copies outside data/ are read at launch
  check('N7: the copy outside the data folder restores the record', fs.readFileSync(db.getPaths().usedLedger, 'utf8').includes(u.code));
  const again = db.importSheet({ filename: 'd.pdf', storedPath: '/x/d.pdf', sha256: 'sha-d-again', pageCount: 1,
    stamps: stampsFor(['99000000000021X', '99000000000022X']) });
  check('N7: re-importing the sheet after wiping data/ brings the printed stamp back as void',
    again.voidedUsed === 1 && status(u.code).status === 'void', JSON.stringify(status(u.code)));
  check('N7: the stamp that was never printed comes back normally', status('99000000000022X').status === 'available');
  check('copies exist in the output and watched folders',
    ['output', 'watch'].every((k, i) => fs.readFileSync(path.join([outDir, watch][i], '.stampnship-used-codes.log'), 'utf8').includes(u.code)));
  db.close();
  db.init(path.join(TMP, 'other'));
}

/* a ledger that cannot be written stops the commit */
db.importSheet({ filename: 'c.pdf', storedPath: '/x/c.pdf', sha256: 'sha-c', pageCount: 1, stamps: stampsFor(['99000000000009X']) });
const s3 = db.reserveStamp('FR-LVS-20');
fs.rmSync(db.getPaths().usedLedger);
fs.mkdirSync(db.getPaths().usedLedger);       // a folder where the file should be: appends fail
let threw = false;
try { db.commitShipment(ship({ order_id: 'O3' }), [s3.id]); } catch { threw = true; }
check('if the ledger cannot be written, the shipment is not recorded', threw && db.getStamp(s3.id).status === 'reserved'
  && db.searchShipments({}).every(x => x.order_id !== 'O3'));
db.close();

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
