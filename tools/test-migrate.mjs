// The rename from Ship & Stamp must carry an existing install's data across intact and
// leave the old folder untouched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const legacy = require('../electron/legacy.js');
const Database = require('better-sqlite3');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-mig-'));
const appData = path.join(TMP, 'appData');
const home = path.join(TMP, 'home');

/* build an old-style install: <appData>/ShipAndStamp/data/shipandstamp.db + sheets/ */
const oldData = path.join(appData, legacy.LEGACY_DIR, 'data');
fs.mkdirSync(path.join(oldData, 'sheets'), { recursive: true });
db.init(path.join(TMP, 'scratch'));
const sheetFile = path.join(oldData, 'sheets', 'abcdef0123456789.pdf');
fs.writeFileSync(sheetFile, '%PDF-1.4 fake');
const imp = db.importSheet({ filename: 'Etiquette_Mtel_x.pdf', storedPath: sheetFile, sha256: 'f'.repeat(64),
  pageCount: 1, layout: null, supplier: null, purchaseDate: null, notes: null,
  stamps: [0, 1, 2].map(i => ({ pageIndex: 0, cellIndex: i, x: 0, y: 0, w: 1, h: 1, code: '990007777777' + String(i).padStart(2, '0') + 'X',
                                productId: 'FR-LV-20', country: 'FR', costCents: 149, cropVerified: true })) });
const st = db.reserveStamp('FR-LV-20');
db.commitShipment({ order_id: '42', recipient_name: 'Test', recipient_address: '', dest_country: 'GERMANY',
  dest_country_code: 'DE', scope: 'international', tracked: 0, tracking_number: null, product_id: 'FR-LV-20',
  postage_cents: 149, source_pdf: '', source_page: 0, output_pdf: '' }, [st.id]);
// A v0.2 database has no crop check column: its stamps arrive unchecked.
db.raw().prepare('UPDATE stamps SET crop_verified = NULL').run();
db.setSettings({ sender_name: 'Old Seller', stamp_scale_pct: '146', watch_dir: path.join(home, 'Downloads', legacy.LEGACY_WATCH) });
// leave the WAL un-checkpointed on purpose, as a crashed old app would
const scratchDb = db.getPaths().dbFile;
fs.copyFileSync(scratchDb, path.join(oldData, legacy.LEGACY_DB));
for (const ext of ['-wal', '-shm']) if (fs.existsSync(scratchDb + ext)) fs.copyFileSync(scratchDb + ext, path.join(oldData, legacy.LEGACY_DB) + ext);
const walSize = fs.existsSync(path.join(oldData, legacy.LEGACY_DB) + '-wal') ? fs.statSync(path.join(oldData, legacy.LEGACY_DB) + '-wal').size : 0;
db.close();
check('fixture: old install built', imp.added === 3);
check('fixture: recent changes are still only in the WAL', walSize > 0, `${walSize} bytes`);
const oldBytes = fs.readFileSync(path.join(oldData, legacy.LEGACY_DB));

/* migrate */
const newUser = path.join(appData, 'StampNShip');
const report = legacy.migrateDataDir({ appData, layout: db.layout(newUser) });
check('migration reports what it copied', report && report.stamps === 3 && report.shipments === 1, JSON.stringify(report));
db.init(newUser);
check('stamps came across with their status', db.stampSummary()[0].used === 1 && db.stampSummary()[0].unchecked === 2);
check('stamps from before the crop check wait for it before they can be used (audit N1)',
  db.stampSummary()[0].available === 0 && db.cropPending().length === 1 && db.cropPending()[0].stamps.length === 2);
check('the shipment came across', db.searchShipments({}).length === 1);
check('settings came across', db.getSettings().sender_name === 'Old Seller');
check('new settings are seeded alongside', db.getSettings().allow_combinations === '0');
check('a scale the user already saved is kept (146%, not the new 100% default)', db.getSettings().stamp_scale_pct === '146');
check('an upgraded 146% install has not confirmed the size notice, so it shows once',
  db.getSettings().scale_notice_ack_pct === '' && db.getSettings().scale_notice_ack_pct !== db.getSettings().stamp_scale_pct);
check('the old return address seeds the v0.3 address book',
  db.listAddresses().length === 1 && db.listAddresses()[0].name === 'Old Seller' && db.listAddresses()[0].is_default === 1);
check('sheet files were copied', fs.existsSync(path.join(newUser, 'data', 'sheets', 'abcdef0123456789.pdf')));
check('stored sheet paths point at the new folder', db.listSheets()[0].stored_path.startsWith(path.join(newUser, 'data', 'sheets')));
check('a used stamp is still refused', db.reserveStampById(st.id) === null);
check('the old database is untouched', Buffer.compare(oldBytes, fs.readFileSync(path.join(oldData, legacy.LEGACY_DB))) === 0);
check('the old sheet is still there', fs.existsSync(sheetFile));
check('a note is left in the old folder', fs.existsSync(path.join(appData, legacy.LEGACY_DIR, 'MOVED TO StampNShip.txt')));
db.close();
check('a second launch does nothing', legacy.migrateDataDir({ appData, layout: db.layout(newUser) }) === null);
/* audit C3: the copy runs once per machine, never again from the stale old database */
check('a completed copy leaves its marker in the old folder', fs.existsSync(path.join(appData, legacy.LEGACY_DIR, legacy.MARKER)));
{
  db.init(newUser);
  db.setCropVerified(db.cropPending().flatMap(s => s.stamps).map(s => ({ id: s.id, ok: true })));
  const next = db.reserveStamp('FR-LV-20');
  db.commitShipment({ order_id: '43', recipient_name: 'Test', recipient_address: '', dest_country: 'GERMANY',
    dest_country_code: 'DE', scope: 'international', tracked: 0, tracking_number: null, product_id: 'FR-LV-20',
    postage_cents: 149, source_pdf: '', source_page: 0, output_pdf: '' }, [next.id]);
  db.close();
  // "Reset": the new data folder is deleted (throwaway folder in this test).
  fs.rmSync(path.join(newUser, 'data'), { recursive: true, force: true });
  const again = legacy.migrateDataDir({ appData, layout: db.layout(newUser) });
  check('C3: with the new data gone, the old data is NOT copied again', again && again.refused === true
    && !fs.existsSync(db.layout(newUser).dbFile), JSON.stringify(again));
  check('C3: the refusal says to restore a backup if there is one, and that printed stamps stay used', /restore it/.test(again.message) && /Stamps already printed stay used/.test(again.message));
  db.init(newUser);
  check('C3: so the stamps used since the copy cannot come back as unused',
    db.stampSummary().reduce((n, r) => n + (r.available || 0), 0) === 0);
  db.close();
  // An install copied by v0.3 before the marker existed has only the old note: still refused.
  fs.rmSync(path.join(appData, legacy.LEGACY_DIR, legacy.MARKER));
  fs.rmSync(path.join(newUser, 'data'), { recursive: true, force: true });
  const viaNote = legacy.migrateDataDir({ appData, layout: db.layout(newUser) });
  check('C3: an older copy (only the old note left) is also never repeated', viaNote && viaNote.refused === true);
}
check('a fresh install with no old data does nothing',
  legacy.migrateDataDir({ appData: path.join(TMP, 'empty'), layout: db.layout(path.join(TMP, 'fresh')) }) === null);

/* watched folder */
const oldWatch = path.join(home, 'Downloads', legacy.LEGACY_WATCH);
fs.mkdirSync(path.join(oldWatch, '2 - Envelopes to stamp'), { recursive: true });
fs.writeFileSync(path.join(oldWatch, '2 - Envelopes to stamp', 'waiting.pdf'), 'x');
const moved = legacy.migrateWatchDir({ home, current: oldWatch });
check('the default watched folder is renamed', moved === path.join(home, 'Downloads', legacy.WATCH_NAME) && !fs.existsSync(oldWatch));
check('files inside it are kept', fs.existsSync(path.join(moved, '2 - Envelopes to stamp', 'waiting.pdf')));
const custom = path.join(home, 'MyInbox');
check('a folder the user picked is left alone', legacy.migrateWatchDir({ home, current: custom }) === custom);
fs.mkdirSync(oldWatch, { recursive: true });
check('never merges into an existing new folder', legacy.migrateWatchDir({ home, current: oldWatch }) === oldWatch && fs.existsSync(oldWatch));

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
