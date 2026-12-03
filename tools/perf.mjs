// Timings and memory for a big batch, on synthetic data in a throwaway folder:
//   node tools/electron-node.mjs tools/perf.mjs
// 120 stamps on five generated 24-stamp sheets; the crop check of all of them; 60 marketplace
// envelopes stamped through mode A in main (envelope:stampA); 30 envelopes created in mode B.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope } from '../renderer/lib/envelope.js';
import { build } from './make-stamp-fixtures.mjs';
import { checkPendingCrops } from './cropcheck-node.mjs';
import { findEnvelopes } from './locate.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');
const { createModeA } = require('../electron/modea.js');
const { createModeB } = require('../electron/modeb.js');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-perf-'));
db.init(TMP);
db.setSettings({ output_dir: path.join(TMP, 'out'), sender_name: FIXTURE_SENDER.name, sender_postcode: FIXTURE_SENDER.postcode });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
const modeA = createModeA({ db, output });
const modeB = createModeB({ db, output });
let peak = 0;
const sample = () => { peak = Math.max(peak, process.memoryUsage().rss); };
const timer = setInterval(sample, 50);
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
const lap = async (label, fn) => {
  const t = performance.now();
  const r = await fn();
  const ms = performance.now() - t;
  console.log(`${label.padEnd(44)} ${ms.toFixed(0).padStart(7)} ms`);
  return { r, ms };
};

const sheetsDir = path.join(TMP, 'sheets-in');
fs.mkdirSync(sheetsDir);
await lap('import 5 sheets (120 stamps), detection included', async () => {
  for (const [i, prefix] of ['990007595646', '990008595646', '990009595646', '990010595646', '990011595646'].entries()) {
    const f = await build([`s${i}.pdf`, 8, () => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: true }), prefix], sheetsDir);
    const bytes = new Uint8Array(fs.readFileSync(f));
    const det = await detectStamps(await loadPdf(bytes));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const stored = path.join(TMP, 'data/sheets', sha.slice(0, 16) + '.pdf');
    fs.writeFileSync(stored, bytes);
    db.importSheet({ filename: `s${i}.pdf`, storedPath: stored, sha256: sha, pageCount: 1,
      stamps: det.cells.map(c => ({ pageIndex: 0, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h, code: c.code, productId: 'FR-LVS-20' })) });
  }
});
const cc = await lap('crop check of 120 stamps (render at 150 dpi)', () => checkPendingCrops(db));

const envs = findEnvelopes(9).map(f => ({ f, bytes: new Uint8Array(fs.readFileSync(f)) }));
const analysed = await lap('analyse 9 envelopes (pdf.js)', async () => Promise.all(envs.map(async e => ({
  ...e, a: await analyseEnvelope(await loadPdf(e.bytes), 0, db.getSettings()) }))));
const domestic = analysed.r.filter(e => e.a.recipient.country === '' || /FRANCE/i.test(e.a.recipient.country));
const pool = domestic.length ? domestic : analysed.r;
const A = await lap('mode A: 60 envelopes stamped in main', async () => {
  const per = [];
  for (let i = 0; i < 60; i++) {
    const e = pool[i % pool.length];
    const st = db.reserveStamp('FR-LVS-20');
    const t = performance.now();
    await modeA.stampEnvelope({ envelopeBytes: e.bytes, pageIndex: 0, stampIds: [st.id], keepOut: e.a.safeRects,
      filename: `perf-${i}.pdf`, shipment: { order_id: `P${i}`, recipient_name: e.a.recipient.name, scope: 'domestic',
        product_id: 'FR-LVS-20', dest_country_code: 'FR' } });
    per.push(performance.now() - t);
    sample();
  }
  return per;
});
const per = A.r.slice().sort((a, b) => a - b);
console.log(`  per envelope: median ${per[30].toFixed(0)} ms, slowest ${per[59].toFixed(0)} ms`);

db.saveAddress({ label: 'Shop', name: 'Example Cards', line1: '4 Rue Fictive du Test', postcode: '34000', city: 'Montpellier' });
const B = await lap('mode B: 30 envelopes created in main', async () => {
  for (let i = 0; i < 30; i++) {
    await modeB.create({ size: 'C6', productId: 'FR-LVS-20', orderId: `B${i}`,
      recipient: { name: `Client ${i}`, line1: '1 Rue Fictive Exemple', postcode: '75001', city: 'Paris', countryCode: 'FR' } });
    sample();
  }
});
clearInterval(timer);
console.log(`peak memory (rss) ${mb(peak)}; heap now ${mb(process.memoryUsage().heapUsed)}`);
console.log(`files written: ${fs.readdirSync(db.getSettings().output_dir).length}; crop check ${JSON.stringify(cc.r)}`);
db.close();
fs.rmSync(TMP, { recursive: true, force: true });
