// tools/dry-run-upgrade.mjs must report the first v0.3 launch on a copy and change nothing:
// not the folder it is given, not the output or watched folders its settings point at.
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

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-dryrun-test-'));

const V02 = path.join(HERE, 'out', 'v02-electron');
fs.mkdirSync(V02, { recursive: true });
fs.writeFileSync(path.join(V02, 'package.json'), '{ "type": "commonjs" }\n');
for (const f of ['db.js', 'postage.js']) {
  fs.writeFileSync(path.join(V02, f), execFileSync('git', ['show', `de3a1a0:electron/${f}`], { cwd: path.join(HERE, '..') }));
}
const v02 = require(path.join(V02, 'db.js'));

/* a v0.2 folder whose settings point at "real" folders that must stay untouched */
const realOut = path.join(TMP, 'real-output'), realWatch = path.join(TMP, 'real-watch');
const folder = path.join(TMP, 'StampNShip');
const p = v02.init(folder);
v02.setSettings({ output_dir: realOut, watch_dir: realWatch, sender_name: 'Example Seller', sender_postcode: '34000' });
const f = await build(['dry-24.pdf', 8, (row) => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: row >= 4 }), '990012595646'], TMP);
const bytes = new Uint8Array(fs.readFileSync(f));
const det = await detectStamps(await loadPdf(bytes));
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const stored = path.join(p.sheets, sha.slice(0, 16) + '.pdf');
fs.writeFileSync(stored, bytes);
v02.importSheet({ filename: 'dry-24.pdf', storedPath: stored, sha256: sha, pageCount: 1, layout: null, supplier: null,
  purchaseDate: null, notes: null, stamps: det.cells.map(c => ({ pageIndex: 0, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h,
    code: c.code, productId: c.cellIndex >= 12 ? 'FR-LVS-20' : 'FR-LV-20', costCents: 150 })) });
for (let i = 0; i < 5; i++) {
  const st = v02.reserveStamp('FR-LV-20');
  v02.commitShipment({ marketplace: 'Cardmarket', order_id: `D${i}`, recipient_name: 'Secret Name', recipient_address: '1 Secret Street',
    dest_country: 'FRANCE', dest_country_code: 'FR', scope: 'domestic', tracked: 0, tracking_number: null, product_id: 'FR-LV-20',
    postage_cents: 150, source_pdf: null, source_page: null, output_pdf: null }, [st.id]);
}
fs.mkdirSync(realOut, { recursive: true });
fs.writeFileSync(path.join(realOut, '.leftover.pdf.123.partial'), '%PDF old staged');   // would be deleted by a real start-up
v02.close();

const hashTree = (d) => fs.readdirSync(d, { recursive: true }).sort().map(n => {
  const fp = path.join(d, n);
  return fs.statSync(fp).isFile() ? `${n}:${crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex')}` : n;
}).join('\n');
const before = hashTree(folder), beforeOut = hashTree(realOut);

const out = execFileSync(process.execPath, [path.join(HERE, 'dry-run-upgrade.mjs'), folder],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString();
check('dry run: counts before', /before: stamps by status\s+\{"available":19,"used":5\}/.test(out), out.split('\n').find(l => l.includes('before: stamps')));
check('dry run: the ledger backfill is reported', /used-codes record: lines written\s+5\b/.test(out));
check('dry run: every unused stamp is crop-checked', /crop check: checked \/ refused\s+19 \/ 0/.test(out));
check('dry run: after the check, 19 available and 5 used', /after the crop check\s+\{"available":19,"unchecked":0,"refused":0,"reserved":0,"used":5/.test(out));
check('dry run: no unused stamp is reported as listed in the used-codes record (sequential codes, mixed sheet)',
  /unused stamps whose code is also in the used-codes record\s+0\b/.test(out) && !/should have been voided/.test(out),
  out.split('\n').find(l => l.includes('also in the used-codes')));
check('dry run: the 146% notice and the incomplete return address are reported', /146% \/ yes, once/.test(out) && /needs its street and city/.test(out));
check('dry run: no names, addresses or codes in the output', !/Secret|Example Seller/.test(out) && !det.cells.some(c => out.includes(c.code)));
check('dry run: the folder given is unchanged, byte for byte', hashTree(folder) === before);
check('dry run: the output folder its settings point at is untouched (the old staged file is still there)',
  hashTree(realOut) === beforeOut && fs.existsSync(path.join(realOut, '.leftover.pdf.123.partial')));
check('dry run: the watched folder its settings point at was never created', !fs.existsSync(realWatch));
check('dry run: its temporary folder is deleted', /Temporary folder deleted: true/.test(out));
check('dry run: the real output and watched folders are reported usable here, before they are repointed',
  /real output folder\s+usable on this computer/.test(out) && /real watched folder\s+usable on this computer/.test(out) && !/not usable on this Mac/.test(out));

/* the same data as a pre-rename Ship & Stamp folder goes through the migration */
{
  const legacyFolder = path.join(TMP, 'ShipAndStamp');
  fs.cpSync(folder, legacyFolder, { recursive: true });
  for (const ext of ['', '-wal', '-shm']) {
    const from = path.join(legacyFolder, 'data', 'stampnship.db' + ext);
    if (fs.existsSync(from)) fs.renameSync(from, path.join(legacyFolder, 'data', 'shipandstamp.db' + ext));
  }
  const lb = hashTree(legacyFolder);
  const out2 = execFileSync(process.execPath, [path.join(HERE, 'dry-run-upgrade.mjs'), legacyFolder],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString();
  check('dry run (Ship & Stamp): the migration copies everything', /migration\s+\{"stamps":24,"shipments":5,"sheets":1/.test(out2), out2.split('\n').find(l => l.startsWith('migration')));
  check('dry run (Ship & Stamp): then the same v0.3 start-up', /crop check: checked \/ refused\s+19 \/ 0/.test(out2) && /lines written\s+5\b/.test(out2));
  check('dry run (Ship & Stamp): the folder given is unchanged, no marker written into it', hashTree(legacyFolder) === lb);
}

/* a folder brought over from another Mac: its settings name that Mac's user folders (0.3.0 release fix) */
{
  const foreignFolder = path.join(TMP, 'FromOtherMac');
  fs.cpSync(folder, foreignFolder, { recursive: true });
  const Database = require('better-sqlite3');
  const d = new Database(path.join(foreignFolder, 'data', 'stampnship.db'));
  const put = d.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  put.run('output_dir', '/Users/someone-else-sns-test/Documents/Ship & Stamp Output');
  put.run('watch_dir', '/Users/someone-else-sns-test/Downloads/Ship & Stamp');
  d.close();
  const out3 = execFileSync(process.execPath, [path.join(HERE, 'dry-run-upgrade.mjs'), foreignFolder],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).toString();
  check('dry run (from another Mac): both real folders are reported not usable on this computer',
    /real output folder\s+NOT usable on this computer/.test(out3) && /real watched folder\s+NOT usable on this computer/.test(out3)
    && /output folder not usable on this Mac/.test(out3) && /watched folder not usable on this Mac/.test(out3));
  check('dry run (from another Mac): no folder paths or user names in the output', !/someone-else/.test(out3));
  check('dry run (from another Mac): nothing was created in the other user\'s home', !fs.existsSync('/Users/someone-else-sns-test'));
  check('dry run (from another Mac): the rest of the rehearsal still runs', /crop check: checked \/ refused\s+19 \/ 0/.test(out3));
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
