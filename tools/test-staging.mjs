// Audit C2: a crash between staging an envelope and recording its shipment must never leave a
// printable stamp on disk while the stamp goes back into stock; and a recorded envelope whose
// file was still staged must not be lost. Throwaway folders only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-staging-'));
const ship = (o) => ({ marketplace: null, order_id: null, recipient_name: 'x', recipient_address: '', dest_country: 'France',
  dest_country_code: 'FR', scope: 'domestic', tracked: 0, tracking_number: null, product_id: 'FR-LVS-20', postage_cents: 0,
  source_pdf: null, source_page: null, output_pdf: null, ...o });
let n = 0;
const sheet = (codes) => db.importSheet({ filename: `s${++n}.pdf`, storedPath: `/x/s${n}.pdf`, sha256: `sha-${n}-${Math.random()}`,
  pageCount: 1, stamps: codes.map((c, i) => ({ pageIndex: 0, cellIndex: i, x: 21, y: 709, w: 178.74, h: 94.92, code: c, productId: 'FR-LVS-20', cropVerified: true })) });
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []);

const dir = path.join(TMP, 'user');
db.init(dir);
const outDir = path.join(TMP, 'out');
db.setSettings({ output_dir: outDir });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
sheet(['99000000000001X', '99000000000002X']);

/* the audit's scenario: reserve, stage, crash before the commit */
const a = db.reserveStamp('FR-LVS-20');
const stagedA = output.stage('order-1-Jane.pdf', Buffer.from('%PDF-1.7 stamped A'));
check('a staged envelope is never in the output folder', !ls(outDir).length && !stagedA.tmp.startsWith(outDir), stagedA.tmp);

/* a second one that was recorded, then the app died before the rename */
const b = db.reserveStamp('FR-LVS-20');
const stagedB = output.stage('order-2-Sam.pdf', Buffer.from('%PDF-1.7 stamped B'));
db.commitShipment(ship({ order_id: 'O2', output_pdf: stagedB.final }), [b.id]);

/* and a v0.3 leftover in the output folder, never recorded */
fs.writeFileSync(path.join(outDir, '.order-3-Kim.pdf.4242.partial'), '%PDF-1.7 stamped old');
db.close();

db.init(dir);   // next launch
check('C2: after a crash before the commit, the stamp is back in stock', db.getStamp(a.id).status === 'available');
check('C2: ... and no copy of the staged envelope is left anywhere',
  !fs.existsSync(stagedA.tmp) && !ls(db.getPaths().staging).length && !fs.existsSync(stagedA.final), ls(db.getPaths().staging).join(' '));
check('a recorded envelope that was still staged is put in place, not lost',
  fs.existsSync(stagedB.final) && fs.readFileSync(stagedB.final, 'utf8').endsWith('B') && db.getStamp(b.id).status === 'used');
check('an old hidden .partial in the output folder is deleted (it was never recorded)',
  !ls(outDir).some(f => f.endsWith('.partial')), ls(outDir).join(' '));
check('the start-up report says what happened', db.lastRecovery().recovered.length === 1 && db.lastRecovery().deleted === 2,
  JSON.stringify(db.lastRecovery()));

/* audit N6: a recorded envelope whose rename failed is kept in staging with output_pdf pointing
   at the staged file; the next launch must move it into place, never delete it */
{
  sheet(['99000000000007X']);
  const k = db.reserveStampById(db.raw().prepare("SELECT id FROM stamps WHERE code='99000000000007X'").get().id);
  const st = output.stage('order-6-kept.pdf', Buffer.from('%PDF-1.7 kept'));
  const sid = db.commitShipment(ship({ order_id: 'O6', output_pdf: st.tmp }), [k.id]);
  db.close();
  db.init(dir);
  const sh = db.getShipment(sid);
  check('N6: a recorded envelope left in staging is moved into the output folder at next launch',
    fs.existsSync(st.final) && sh.output_pdf === st.final && !fs.existsSync(st.tmp), `${sh.output_pdf}`);
}

/* normal path still works, and finalize/discard only touch staged files */
const c = db.reserveStamp('FR-LVS-20');
const s = output.stage('order-4.pdf', Buffer.from('%PDF-1.7 C'));
db.commitShipment(ship({ order_id: 'O4', output_pdf: s.final }), [c.id]);
const final = output.finalize(s.tmp, s.final);
check('normal path: finalised into the output folder, staging empty', fs.existsSync(final) && !ls(db.getPaths().staging).length);
const victim = path.join(TMP, 'not-staged.partial');
fs.writeFileSync(victim, 'x');
let refused = false;
try { output.finalize(victim, path.join(outDir, 'evil.pdf')); } catch { refused = true; }
check('finalize refuses a .partial outside the staging folder', refused && fs.existsSync(victim));
check('discard refuses a .partial outside the staging folder', output.discard(victim) === false && fs.existsSync(victim));
const s5 = output.stage('order-5.pdf', Buffer.from('%PDF-1.7 S1'));
const forged = path.join(db.getPaths().staging, 'forged.partial');
fs.writeFileSync(forged, 'x');
let forgedRefused = false;
try { output.finalize(forged, path.join(outDir, 'forged.pdf')); } catch { forgedRefused = true; }
check('S1: a file in staging that this session did not stage is not finalised', forgedRefused && !fs.existsSync(path.join(outDir, 'forged.pdf')));
const moved = output.finalize(s5.tmp, path.join(TMP, 'elsewhere', 'evil.pdf'));
check('S1: the destination is the one recorded at staging, not one passed in', moved === s5.final && !fs.existsSync(path.join(TMP, 'elsewhere')));
check('S1: a staged file can be finalised only once', (() => { try { output.finalize(s5.tmp); return false; } catch { return true; } })());
db.close();

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
