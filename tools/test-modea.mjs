// Audit H5: mode A in the main process, one call. Compose from main's own sheet records,
// validate placement and postage, require exactly the reserved stamps' SD numbers in the PDF,
// stage, record, finalise. Every refusal leaves nothing recorded, nothing written and the stamps
// reserved. Throwaway folders only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope } from '../renderer/lib/envelope.js';
import { composeEnvelope, placementFromSettings } from '../renderer/lib/compose.js';
import { checkPendingCrops } from './cropcheck-node.mjs';
import { scanPdf } from './pdfscan.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');
const { createModeA } = require('../electron/modea.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-modea-'));
db.init(TMP);
db.setSettings({ output_dir: path.join(TMP, 'out'), sender_name: FIXTURE_SENDER.name, sender_postcode: FIXTURE_SENDER.postcode });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
const modeA = createModeA({ db, output });

async function importSheet(file, productId) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const det = await detectStamps(await loadPdf(bytes));
  const sha = crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  const stored = path.join(TMP, 'data/sheets', sha.slice(0, 16) + '.pdf');
  fs.writeFileSync(stored, Buffer.from(bytes));
  db.importSheet({ filename: path.basename(file), storedPath: stored, sha256: sha, pageCount: 1,
    stamps: det.cells.map(c => ({ pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h, code: c.code, productId })) });
  await checkPendingCrops(db);
  return { stored, det };
}
const fx = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname;
const dom = await importSheet(fx('fixture-domestic-verte-suivie-20g.pdf'), 'FR-LVS-20');
const intl = await importSheet(fx('fixture-international-suivie-100g.pdf'), 'INT-LS-100');

const envFile = fx('envelopes/fixture-envelope-1000000001-1760000000.pdf');
const envBytes = new Uint8Array(fs.readFileSync(envFile));
const a = await analyseEnvelope(await loadPdf(envBytes), 0, db.getSettings());
const shipment = { order_id: '1000000001', recipient_name: a.recipient.name, recipient_address: a.recipient.street.join('\n'),
  dest_country: 'France', dest_country_code: 'FR', scope: 'domestic', product_id: 'FR-LVS-20', source_pdf: envFile, source_page: 0 };
const spec = (ids, over = {}) => ({ envelopeBytes: envBytes, pageIndex: 0, stampIds: ids, keepOut: a.safeRects,
  filename: 'order-1000000001.pdf', shipment, ...over });
const shipments = () => db.searchShipments({}).length;
const outFiles = () => (fs.existsSync(db.getSettings().output_dir) ? fs.readdirSync(db.getSettings().output_dir) : []);

/* the normal path */
const s1 = db.reserveStamp('FR-LVS-20');
const r = await modeA.stampEnvelope(spec([s1.id]));
const sh = db.getShipment(r.shipmentId);
check('mode A in main: the envelope is stamped, recorded and written', fs.existsSync(r.outputPath) && !r.kept
  && db.getStamp(s1.id).status === 'used' && sh.stamps.length === 1 && sh.stamps[0].id === s1.id && sh.output_pdf === r.outputPath);
const sc = await scanPdf(new Uint8Array(fs.readFileSync(r.outputPath)));
check('the file holds exactly the recorded stamp\'s SD number', sc.sd.length === 1 && sc.sd[0] === s1.code, sc.sd.join(' '));
check('a tracked product records the SD number as tracking', sh.tracking_number === s1.code);

/* refusals: nothing recorded, nothing written, stamps still reserved */
const before = { ships: shipments(), files: outFiles().length };
const unchanged = () => shipments() === before.ships && outFiles().length === before.files && !fs.readdirSync(db.getPaths().staging).length;
const s2 = db.reserveStamp('FR-LVS-20');
const cases = [
  ['a used stamp', spec([s1.id]), /not reserved/],
  ['an unknown stamp', spec([999999]), /does not exist/],
  ['the same stamp twice', spec([s2.id, s2.id]), /not valid/],
  ['no stamps', spec([]), /not valid/],
  ['a page that is not there', spec([s2.id], { pageIndex: 5 }), /page is not in the envelope/],
  ['a file that is not a PDF', spec([s2.id], { envelopeBytes: new TextEncoder().encode('not a pdf at all') }), /not a readable PDF/],
  ['no envelope', spec([s2.id], { envelopeBytes: null }), /No envelope/],
  ['an oversized envelope', spec([s2.id], { envelopeBytes: new Uint8Array(21 * 1024 * 1024) }), /too large/],
  ['a stamp over printed text', spec([s2.id], { keepOut: [{ x: 0, y: 0, w: 2000, h: 2000 }] }), /cover printed text/],
  ['an offset off the envelope', spec([s2.id], { offset: { dx: 500, dy: 0 } }), /run off/],
  ['an unknown product', spec([s2.id], { shipment: { ...shipment, product_id: 'NOPE' } }), /not known/],
];
for (const [label, sp, want] of cases) {
  const msg = await rejects(modeA.stampEnvelope(sp));
  check(`refused: ${label}`, msg && want.test(msg) && unchanged(), msg || 'went through');
}
check('after every refusal the reserved stamp is still reserved', db.getStamp(s2.id).status === 'reserved');
const i1 = db.reserveStamp('INT-LS-100');
const msg = await rejects(modeA.stampEnvelope(spec([i1.id])));
check('refused: an international stamp on a domestic envelope (postage check in main)', /international stamp on a domestic/.test(msg || '') && unchanged(), msg || 'went through');
const sheetAway = dom.stored + '.away';
fs.renameSync(dom.stored, sheetAway);
const msgSheet = await rejects(modeA.stampEnvelope(spec([s2.id])));
fs.renameSync(sheetAway, dom.stored);
check('refused: the stamp sheet file is missing', /sheet .* missing/.test(msgSheet || '') && unchanged(), msgSheet || 'went through');

/* the interim check on the old two-step path */
const composed = await composeEnvelope({ envelopeBytes: envBytes, pageIndex: 0, placement: placementFromSettings(db.getSettings()),
  stamps: [{ sheetBytes: new Uint8Array(fs.readFileSync(dom.stored)), pageIndex: 0,
    rect: { x: s2.x, y: s2.y, w: s2.w, h: s2.h } }] });
check('old path: a PDF with the reserved stamp passes the check', await modeA.holdsExactly(composed.bytes, [s2.id], envBytes));
const s3 = db.reserveStamp('FR-LVS-20');
check('old path: the same PDF recorded against another stamp is refused (composed X, committing Y)',
  !(await modeA.holdsExactly(composed.bytes, [s3.id], envBytes)));
check('old path: a PDF with no stamp at all is refused', !(await modeA.holdsExactly(envBytes, [s2.id], envBytes)));

/* audit K2: the same order again needs an explicit OK */
const again = await rejects(modeA.stampEnvelope(spec([s2.id, s3.id], { keepOut: [] })));
check('K2: an order already stamped is refused without an OK, and says when',
  /already stamped on \d{4}-\d{2}-\d{2}/.test(again || '') && unchanged() && db.getStamp(s2.id).status === 'reserved', again || 'went through');

/* two stamps at once (the same order, confirmed) */
const r2 = await modeA.stampEnvelope(spec([s2.id, s3.id], { keepOut: [], confirmRepeat: true }));
const sc2 = await scanPdf(new Uint8Array(fs.readFileSync(r2.outputPath)));
check('two stamps: both recorded, both in the file, each once', db.getShipment(r2.shipmentId).stamps.length === 2
  && sc2.sd.length === 2 && sc2.sd.includes(s2.code) && sc2.sd.includes(s3.code));

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
