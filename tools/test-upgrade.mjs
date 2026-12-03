// First launch of v0.3 on a v0.2 data folder shaped like a real seller's, end to end and synthetic: two
// 24-stamp sheets and one 12-stamp sheet imported by the real v0.2 code (electron/db.js at
// de3a1a0), some stamps printed, 146% saved, a watched folder, backups. Then the v0.3 start-up:
// additive schema, used-codes ledger backfilled (and copied to the watched and output folders),
// every unused stamp waiting for its crop check, the check passing them, the 146% notice flag,
// printed stamps never reservable, and a v0.2 backup restored without reviving anything.
// No real data: everything is generated in throwaway folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { build } from './make-stamp-fixtures.mjs';
import { checkPendingCrops } from './cropcheck-node.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-upgrade-'));
const userData = path.join(TMP, 'StampNShip');
const watch = path.join(TMP, 'Downloads', "Stamp'n'Ship");
const outDir = path.join(TMP, 'Documents', "Stamp'n'Ship Output");

/* the v0.2 code, from the commit v0.3 started from, next to this repo's node_modules */
const V02 = path.join(HERE, 'out', 'v02-electron');
fs.mkdirSync(V02, { recursive: true });
fs.writeFileSync(path.join(V02, 'package.json'), '{ "type": "commonjs" }\n');
for (const f of ['db.js', 'postage.js']) {
  fs.writeFileSync(path.join(V02, f), execFileSync('git', ['show', `de3a1a0:electron/${f}`], { cwd: path.join(HERE, '..') }));
}
const v02 = require(path.join(V02, 'db.js'));

/* three sheets with their own made-up codes: two of 24, one of 12 */
const sheetsDir = path.join(TMP, 'sheets-in');
fs.mkdirSync(sheetsDir, { recursive: true });
const files = [
  await build(['sheet-a-24.pdf', 8, (row) => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: row >= 4 }), '990004595646'], sheetsDir),
  await build(['sheet-b-24.pdf', 8, (row) => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: row >= 4 }), '990005595646'], sheetsDir),
  await build(['sheet-c-12.pdf', 4, () => ({ label: 'Lettre internationale', weight: '20g', dest: 'INTERNATIONAL', tracked: true }), '990006595646'], sheetsDir),
];

/* ---------------- life under v0.2 ---------------- */
const p02 = v02.init(userData);
v02.setSettings({ watch_dir: watch, output_dir: outDir, sender_name: 'Example Seller', sender_postcode: '34000' });
const all = [];
for (const f of files) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  const det = await detectStamps(await loadPdf(bytes));
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const stored = path.join(p02.sheets, sha.slice(0, 16) + '.pdf');
  fs.writeFileSync(stored, bytes);
  const intl = /sheet-c/.test(f);
  const r = v02.importSheet({ filename: path.basename(f), storedPath: stored, sha256: sha, pageCount: 1, layout: null,
    supplier: null, purchaseDate: '2026-11-01', notes: null,
    stamps: det.cells.map(c => ({ pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h,
      code: c.code, productId: intl ? 'INT-LS-20' : (c.cellIndex >= 12 ? 'FR-LVS-20' : 'FR-LV-20'), costCents: 150 })) });
  all.push(...det.cells.map(c => c.code));
  check(`v0.2: ${path.basename(f)} imported`, r.added === det.cells.length, `${r.added}`);
}
const ship = (product) => {
  const st = v02.reserveStamp(product);
  v02.commitShipment({ marketplace: 'Cardmarket', order_id: `O-${st.id}`, recipient_name: 'Test', recipient_address: '',
    dest_country: 'FRANCE', dest_country_code: 'FR', scope: 'domestic', tracked: 0, tracking_number: null,
    product_id: product, postage_cents: 150, source_pdf: null, source_page: null, output_pdf: null }, [st.id]);
  return st.code;
};
const oldBackup = v02.backup('manual');
const printed = [...Array(7)].map(() => ship('FR-LV-20')).concat([...Array(5)].map(() => ship('FR-LVS-20')), [ship('INT-LS-20')]);
v02.voidStamp(v02.listStamps({ status: 'available', productId: 'FR-LV-20' })[0].id, 'torn');
check('v0.2: the saved scale is 146%', v02.getSettings().stamp_scale_pct === '146');
v02.close();
check('fixture: 60 stamps, 13 printed, 1 void', all.length === 60 && printed.length === 13);

/* ---------------- first v0.3 launch ---------------- */
const db = require('../electron/db.js');
const t0 = Date.now();
db.init(userData);
const initMs = Date.now() - t0;
const cols = db.raw().prepare('PRAGMA table_info(stamps)').all().map(c => c.name);
check('schema: v0.3 columns added, nothing dropped', ['crop_verified', 'crop_note', 'void_reason', 'code', 'status'].every(c => cols.includes(c)));
const ledger = fs.readFileSync(db.getPaths().usedLedger, 'utf8');
check('ledger: every stamp printed under v0.2 is recorded at the first launch', printed.every(c => ledger.includes(c)),
  `${printed.filter(c => ledger.includes(c)).length} of ${printed.length}`);
for (const d of [watch, outDir]) {
  const copy = path.join(d, '.stampnship-used-codes.log');
  check(`ledger: a copy is in ${path.basename(d)}`, fs.existsSync(copy) && printed.every(c => fs.readFileSync(copy, 'utf8').includes(c)));
}
const summary = () => db.stampSummary().reduce((a, r) => ({ available: a.available + (r.available || 0),
  unchecked: a.unchecked + (r.unchecked || 0), used: a.used + (r.used || 0), voided: a.voided + (r.voided || 0) }),
  { available: 0, unchecked: 0, used: 0, voided: 0 });
const s1 = summary();
check('every unused stamp waits for its crop check, none can be used yet', s1.available === 0 && s1.unchecked === 46 && s1.used === 13 && s1.voided === 1,
  JSON.stringify(s1));
check('so nothing can be reserved before the check', db.reserveStamp('FR-LV-20') === null);
check('the 146% scale is kept and the size notice is due once', db.getSettings().stamp_scale_pct === '146'
  && db.getSettings().scale_notice_ack_pct === '');

const t1 = Date.now();
const cc = await checkPendingCrops(db);
const checkMs = Date.now() - t1;
const s2 = summary();
check('the crop check passes every stored stamp', cc.checked === 46 && cc.failed === 0 && s2.available === 46 && s2.unchecked === 0,
  `${JSON.stringify(cc)} in ${checkMs} ms`);
const got = db.reserveStamp('FR-LV-20');
check('an unused stamp can now be reserved, never a printed one', got && !printed.includes(got.code));
db.releaseStamps([got.id]);

/* a v0.2 backup restored after the upgrade does not revive what was printed */
const name = path.basename(oldBackup);
const r = db.restoreBackup(name);
const s3 = summary();
check('restoring a v0.2 backup from before any print: the 13 printed stamps stay used (void)', r.voided === 13
  && printed.every(c => db.raw().prepare('SELECT status FROM stamps WHERE code=?').get(c).status === 'void'), JSON.stringify(r));
check('... and the restored stamps wait for their crop check again, then pass', s3.unchecked > 0
  && (await checkPendingCrops(db)).failed === 0 && summary().unchecked === 0);
console.log(`      first v0.3 init ${initMs} ms; crop check of 46 stamps ${checkMs} ms`);

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
