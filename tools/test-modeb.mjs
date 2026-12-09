// Mode B: envelopes created inside the app. Every size, the text layer, the preview, the
// full reserve -> stage -> commit -> finalise path, and that a paid stamp is never used twice.
// Throwaway database and synthetic fixtures only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadPdf, pageText } from '../renderer/lib/pdfx.js';
import { detectStamps, guessProduct, CELL_W, CELL_H } from '../renderer/lib/stampsheet.js';
import { analyseEnvelope } from '../renderer/lib/envelope.js';
import { ENVELOPE_SIZES, resolveSize, buildEnvelope } from '../renderer/lib/makeenvelope.js';
import { MM } from '../renderer/lib/compose.js';
import { findStampSheet, internationalFixture } from './locate.mjs';
import * as pdflib from 'pdf-lib';
import { checkPendingCrops } from './cropcheck-node.mjs';

/** Every string in a PDF: page text, metadata and every (decoded) stream, for brand checks. */
async function allPdfText(bytes) {
  const doc = await pdflib.PDFDocument.load(bytes, { updateMetadata: false });
  const parts = [doc.getTitle(), doc.getAuthor(), doc.getSubject(), doc.getCreator(), doc.getProducer(), doc.getKeywords()];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof pdflib.PDFRawStream) {
      try { parts.push(Buffer.from(pdflib.decodePDFRawStream(obj).decode()).toString('latin1')); }
      catch { parts.push(Buffer.from(obj.contents).toString('latin1')); }
      parts.push(obj.dict.toString());
    } else parts.push(obj.toString());
  }
  const pdf = await loadPdf(bytes);
  parts.push((await pageText(pdf, 0)).items.map(i => i.str).join(' '));
  return parts.filter(Boolean).join('\n');
}
/** Audit C1 attack: every form's clip and every page box widened, then all text read back. */
async function widenedText(bytes) {
  const d = await pdflib.PDFDocument.load(bytes);
  for (const [, obj] of d.context.enumerateIndirectObjects()) {
    if (obj.dict instanceof pdflib.PDFDict && obj.dict.lookup(pdflib.PDFName.of('Subtype')) === pdflib.PDFName.of('Form')) {
      obj.dict.set(pdflib.PDFName.of('BBox'), d.context.obj([-5000, -5000, 5000, 5000]));
    }
  }
  for (const pg of d.getPages()) { pg.setMediaBox(-5000, -5000, 10000, 10000); pg.node.delete(pdflib.PDFName.of('CropBox')); }
  const pdf = await loadPdf(new Uint8Array(await d.save()));
  return (await pageText(pdf, 0)).items.map(i => i.str).join(' ');
}
const OUR_MARKS = /blackcore|black\s*core|bcs\b/i;

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { createOutput } = require('../electron/output.js');
const { createModeB, DEFAULT_STAMP } = require('../electron/modeb.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-modeb-'));
const OUT = path.join(TMP, 'out');
db.init(TMP);
db.setSettings({ output_dir: OUT });
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);
const modeB = createModeB({ db, output });

// Invented people and places.
const SENDER = { label: 'Shop', name: 'Example Cards SARL', line1: '4 Rue Fictive du Test', postcode: '75001', city: 'Paris' };
const RECIPIENT = { name: 'Camille Exemple', line1: '17 Rue Fictive des Essais', line2: 'Appartement 3', postcode: '75001', city: 'Paris', countryCode: 'FR' };
const EU_RECIPIENT = { name: 'Jan Proefmann', line1: 'Teststraße 9', postcode: '10115', city: 'Berlin', countryCode: 'DE' };

async function importSheet(file, productId) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const doc = await loadPdf(bytes);
  const det = await detectStamps(doc);
  const pid = productId || guessProduct(det.cells, db.listProducts()).productId;
  const sha = crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  const stored = path.join(TMP, 'data/sheets', sha.slice(0, 16) + '.pdf');
  fs.writeFileSync(stored, Buffer.from(bytes));
  db.importSheet({ filename: path.basename(file), storedPath: stored, sha256: sha, pageCount: doc.numPages,
    layout: null, supplier: 'laposte.fr', purchaseDate: null, notes: null,
    stamps: det.cells.map(c => ({ pageIndex: c.pageIndex, cellIndex: c.cellIndex, x: c.x, y: c.y, w: c.w, h: c.h,
      code: c.code, productId: pid, country: 'FR', costCents: null })) });
  await checkPendingCrops(db);      // as the app does right after an import
  return { pid, count: det.cells.length };
}
const available = (pid) => db.stampSummary().find(r => r.product_id === pid)?.available || 0;
const outFiles = () => (fs.existsSync(OUT) ? fs.readdirSync(OUT) : []);

/* ---------------- sizes ---------------- */
{
  check('the preview\'s default stamp size matches the La Poste cell', DEFAULT_STAMP.w === CELL_W && DEFAULT_STAMP.h === CELL_H);
  const s = await modeB.sizes();
  check('three presets: C6, DL, C5', s.presets.map(p => p.id).join() === 'C6,DL,C5');
  check('preset dimensions', s.presets.map(p => `${p.widthMm}x${p.heightMm}`).join() === '162x114,220x110,229x162');
  check('custom size within limits', resolveSize({ size: 'custom', widthMm: 190, heightMm: 120 }).widthMm === 190);
  for (const [spec, why] of [
    [{ size: 'custom', widthMm: 120, heightMm: 80 }, /too small/],
    [{ size: 'custom', widthMm: 400, heightMm: 200 }, /too large/],
    [{ size: 'custom', widthMm: 150, heightMm: 200 }, /landscape/],
    [{ size: 'custom' }, /width and height/],
    [{ size: 'A4' }, /Unknown envelope size/],
  ]) {
    let msg = null; try { resolveSize(spec); } catch (e) { msg = e.message; }
    check(`refused: ${JSON.stringify(spec)}`, why.test(msg || ''), msg || 'accepted');
  }
}

/* ---------------- no return address, no stamps ---------------- */
{
  const p = await modeB.preview({ size: 'C6', recipient: RECIPIENT });
  check('preview without a return address says to add one', !p.ready && p.problems.some(x => /return address first/.test(x)));
  check('create without a return address is refused', /return address first/.test(await rejects(modeB.create({ size: 'C6', recipient: RECIPIENT })) || ''));
  const shop = db.saveAddress(SENDER);
  const p2 = await modeB.preview({ size: 'C6', recipient: RECIPIENT });
  check('preview with an empty inventory says no stamp is available', !p2.ready && p2.problems.some(x => /No available stamp/.test(x)));
  check('the preview still shows the envelope', p2.bytes && p2.bytes.length > 500);
  check('create with an empty inventory is refused and logs nothing',
    /No available stamp/.test(await rejects(modeB.create({ size: 'C6', recipient: RECIPIENT, returnAddressId: shop.id })) || '')
    && db.searchShipments({}).length === 0 && outFiles().length === 0);
}

const dom = await importSheet(findStampSheet().path);
const intl = await importSheet(internationalFixture());
db.setSettings({ default_domestic_product: dom.pid, default_international_product: intl.pid });
const shop = db.listAddresses()[0];
const home = db.saveAddress({ label: 'Home', name: 'Alex Exemple', line1: '2 Impasse Fictive', postcode: '69003', city: 'Lyon' });
console.log(`      inventory: ${dom.count} x ${dom.pid}, ${intl.count} x ${intl.pid}`);

/* ---------------- recipient validation ---------------- */
{
  const p = await modeB.preview({ size: 'C6', recipient: { ...RECIPIENT, postcode: '7500', line1: '' } });
  check('preview lists recipient problems', !p.ready && p.problems.some(x => /five digits/.test(x)) && p.problems.some(x => /street/.test(x)));
  const long = await modeB.preview({ size: 'C6', recipient: { ...RECIPIENT, line1: 'x'.repeat(39) } });
  check('a street line over 38 characters is refused', long.problems.some(x => /38 characters/.test(x)));
  const gb = await modeB.preview({ size: 'C6', recipient: { ...EU_RECIPIENT, countryCode: 'GB' } });
  check('outside the EU goes to the counter, as in mode A', gb.problems.some(x => /outside the EU/.test(x)));
  const wrongScope = await modeB.preview({ size: 'C6', recipient: EU_RECIPIENT, productId: dom.pid });
  check('domestic postage on a letter abroad is refused', wrongScope.problems.some(x => /goes abroad/.test(x)));
  check('nothing was reserved by any preview', db.stampSummary().every(r => !r.reserved));
}

/* ---------------- every size: preview then create ---------------- */
const made = [];
for (const size of [...ENVELOPE_SIZES.map(s => s.id), 'custom']) {
  const spec = { size, widthMm: 200, heightMm: 125, recipient: RECIPIENT, returnAddressId: shop.id, orderId: `B-${size}` };
  const before = available(dom.pid);
  const p = await modeB.preview(spec);
  check(`${size}: preview is ready`, p.ready, p.problems.join(' | '));
  const exp = size === 'custom' ? [200, 125] : [ENVELOPE_SIZES.find(s => s.id === size).widthMm, ENVELOPE_SIZES.find(s => s.id === size).heightMm];
  check(`${size}: page is ${exp[0]} x ${exp[1]} mm`, Math.abs(p.pageWidth - exp[0] * MM) < 0.01 && Math.abs(p.pageHeight - exp[1] * MM) < 0.01);
  check(`${size}: preview reserves nothing`, available(dom.pid) === before && db.stampSummary().every(r => !r.reserved));
  const pvText = (await pageText(await loadPdf(p.bytes), 0)).items.map(i => i.str).join(' ');
  const codes = db.listStamps({}).map(s => s.code).filter(Boolean);
  check(`${size}: preview shows a STAMP box and no real stamp`, pvText.includes('STAMP') && !codes.some(c => pvText.includes(c)));

  const r = await modeB.create(spec);
  made.push(r);
  check(`${size}: created`, r.shipmentId && fs.existsSync(r.outputPath), path.basename(r.outputPath));
  check(`${size}: exactly one stamp used`, available(dom.pid) === before - 1 && db.getStamp(r.stamp.id).status === 'used');
  const ship = db.getShipment(r.shipmentId);
  check(`${size}: shipment logged with size, return address and stamp`,
    ship.envelope_size.startsWith(size === 'custom' ? 'custom' : size) && ship.return_address_id === shop.id
    && ship.stamps.length === 1 && ship.stamps[0].id === r.stamp.id && ship.output_pdf === r.outputPath && ship.order_id === `B-${size}`);
  check(`${size}: tracked product stores the SD number as tracking`, !ship.tracked || ship.tracking_number === r.stamp.code);

  // The envelope has a real text layer the Cardmarket parser reads back, from the stamped file
  // itself now that the stamp carries only its own text.
  const outBytes = new Uint8Array(fs.readFileSync(r.outputPath));
  const a = await analyseEnvelope(await loadPdf(outBytes), 0, { return_addresses: db.listAddresses() });
  check(`${size}: text layer reads back the recipient (same postcode as the sender)`,
    a.recipient.name === RECIPIENT.name && a.recipient.postcode === RECIPIENT.postcode && a.recipient.city === 'PARIS',
    JSON.stringify(a.recipient));
  check(`${size}: the sender is recognised as the chosen return address`, a.senderAddressId === shop.id);
  const doc = await loadPdf(new Uint8Array(fs.readFileSync(r.outputPath)));
  const txt = (await pageText(doc, 0)).items.map(i => i.str).join(' ');
  check(`${size}: the real stamp is on the output`, txt.includes(r.stamp.code));
  const sds = [...txt.matchAll(/SD\s*:?\s*([0-9A-Z]{11,20})/g)].map(m => m[1]);
  check(`${size}: exactly one SD number on the output, the stamp's own`, sds.length === 1 && sds[0] === r.stamp.code, sds.join(' '));
  const wide = await widenedText(outBytes);
  const wideSd = [...wide.matchAll(/SD\s*:?\s*([0-9A-Z]{11,20})/g)].map(m => m[1]);
  check(`${size}: even with the clip widened, only its own SD number and one "Timbre imprimé"`,
    wideSd.length === 1 && wideSd[0] === r.stamp.code && (wide.match(/Timbre imprim/g) || []).length === 1, wideSd.join(' '));
  const everything = await allPdfText(outBytes);
  check(`${size}: nothing of Blackcore Supply on the envelope (text, metadata, streams)`, !OUR_MARKS.test(everything),
    (everything.match(OUR_MARKS) || [''])[0]);
}

/* the brand check itself catches our name if it is ever added */
{
  const d = await pdflib.PDFDocument.create();
  const pg = d.addPage([400, 300]);
  pg.drawText('Shipped with blackcoresupply.com', { x: 20, y: 20, size: 8 });
  const bytes = await d.save();
  check('the brand check catches a Blackcore URL printed on an envelope', OUR_MARKS.test(await allPdfText(bytes)));
}

/* ---------------- international, other return address ---------------- */
{
  const spec = { size: 'DL', recipient: EU_RECIPIENT, returnAddressId: home.id };
  const pv = await modeB.preview(spec);
  const r = await modeB.create(spec);
  const ship = db.getShipment(r.shipmentId);
  check('EU letter uses international postage', ship.scope === 'international' && ship.product_id === intl.pid && ship.dest_country_code === 'DE');
  const a = await analyseEnvelope(await loadPdf(pv.bytes), 0, { return_addresses: db.listAddresses() });
  check('EU letter prints the country, read back by the parser', a.recipient.country === 'GERMANY' && a.recipient.name === EU_RECIPIENT.name);
  check('the other return address was used', ship.return_address_id === home.id && a.senderAddressId === home.id);
}

/* ---------------- characters outside the standard font ---------------- */
{
  const r = await modeB.create({ size: 'C5', recipient: { ...EU_RECIPIENT, name: 'Łukasz Testowy', countryCode: 'PL', postcode: '00-001', city: 'Warszawa' } });
  check('a name outside the standard font still prints, and says so', r.changedText && fs.existsSync(r.outputPath));
}

/* ---------------- a paid stamp can never be used twice ---------------- */
{
  const codes = made.map(m => m.stamp.code);
  check('every created envelope got a different stamp', new Set(codes).size === codes.length);
  check('a used stamp cannot be reserved again', db.reserveStampById(made[0].stamp.id) === null);
  const shipsBefore = db.searchShipments({}).length;
  let n = 0;
  while (available(dom.pid) > 0 && n < 50) {
    const r = await modeB.create({ size: 'C6', recipient: RECIPIENT, orderId: `drain-${n++}` });
    codes.push(r.stamp.code);
  }
  check('draining the stock never repeats a stamp', new Set(codes).size === codes.length, `${codes.length} stamps`);
  const filesBefore = outFiles().length;
  const msg = await rejects(modeB.create({ size: 'C6', recipient: RECIPIENT }));
  check('with no stock left, create is refused', /No available stamp/.test(msg || ''), msg || 'created');
  check('the refused create logged no shipment and wrote no file',
    db.searchShipments({}).length === shipsBefore + n && outFiles().length === filesBefore);
  const used = db.listStamps({ status: 'used' });
  check('used stamps equal mode B shipments', used.length === db.searchShipments({}).length);
  check('no hidden staged files are left', !outFiles().some(f => f.endsWith('.partial')));

  // Two creates at once compete for the last stamp: one wins, the other is refused.
  const rest = db.listStamps({ status: 'available', productId: intl.pid });
  for (const s of rest.slice(1)) db.voidStamp(s.id, 'test');
  const race = await Promise.allSettled([1, 2].map(i => modeB.create({ size: 'C6', recipient: EU_RECIPIENT, orderId: `race-${i}` })));
  check('two creates for one last stamp: one succeeds, one is refused',
    race.filter(x => x.status === 'fulfilled').length === 1 && race.filter(x => x.status === 'rejected').length === 1,
    race.map(x => x.status).join());
}

/* ---------------- a failure after reserving gives the stamp back ---------------- */
{
  for (const s of db.listStamps({ status: 'void' })) db.restoreStamp(s.id);
  const before = available(intl.pid);
  const ships = db.searchShipments({}).length, files = outFiles().length;
  db.setSettings({ anchor: 'top-left' });       // stamp would land on the return address
  const p = await modeB.preview({ size: 'C6', recipient: EU_RECIPIENT });
  check('preview catches a stamp over the return address', !p.ready && p.problems.some(x => /overlap|does not fit/.test(x)));
  const msg = await rejects(modeB.create({ size: 'C6', recipient: EU_RECIPIENT }));
  check('create refuses it', /overlap|does not fit/.test(msg || ''), msg || 'created');
  check('the reserved stamp went back to available', available(intl.pid) === before && db.stampSummary().every(r => !r.reserved));
  check('no shipment and no file', db.searchShipments({}).length === ships && outFiles().length === files);
  db.setSettings({ anchor: 'top-right' });

  // A stamp sheet file gone missing fails after the reservation; the stamp must come back.
  const st = db.listStamps({ status: 'available', productId: intl.pid })[0];
  const sheetPath = db.getStamp(st.id).stored_path;
  fs.renameSync(sheetPath, sheetPath + '.away');
  const msg2 = await rejects(modeB.create({ size: 'C6', recipient: EU_RECIPIENT }));
  fs.renameSync(sheetPath + '.away', sheetPath);
  check('a missing sheet file is reported', /missing/.test(msg2 || ''), msg2 || 'created');
  check('and the stamp is released', available(intl.pid) === before && db.stampSummary().every(r => !r.reserved));
}

/* ---------------- dearer stand-in needs an OK ---------------- */
{
  for (const s of db.listStamps({ status: 'available', productId: intl.pid })) db.voidStamp(s.id, 'test');
  const st = db.listStamps({ status: 'void', productId: intl.pid })[0];
  db.restoreStamp(st.id);
  db.raw().prepare("UPDATE stamps SET product_id='INT-LS-250' WHERE id=?").run(st.id);   // one dearer stamp in stock
  const p = await modeB.preview({ size: 'C6', recipient: EU_RECIPIENT, productId: 'INT-LS-20' });
  check('out of stock offers the dearer tier', !p.ready && p.upgrade && p.upgrade.id === 'INT-LS-250' && p.upgrade.extra_cents > 0);
  check('create without the OK is refused', /confirm/.test(await rejects(modeB.create({ size: 'C6', recipient: EU_RECIPIENT, productId: 'INT-LS-20' })) || ''));
  const pOk = await modeB.preview({ size: 'C6', recipient: EU_RECIPIENT, productId: 'INT-LS-20', acceptUpgrade: true });
  check('with the OK the preview is ready', pOk.ready, pOk.problems.join(' | '));
  const r = await modeB.create({ size: 'C6', recipient: EU_RECIPIENT, productId: 'INT-LS-20', acceptUpgrade: true });
  check('with the OK it uses the dearer stamp and notes it', r.upgraded && r.stamp.id === st.id && /out of stock/.test(db.getShipment(r.shipmentId).notes));
}

/* ---------------- audit H6: once recorded, the file is never lost ---------------- */
{
  const mixed = await importSheet(new URL('./fixtures/fixture-mixed-24.pdf', import.meta.url).pathname, dom.pid);
  const busy = () => { const e = new Error('resource busy'); e.code = 'EBUSY'; throw e; };
  const locked = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging, { rename: busy });
  const lockedB = createModeB({ db, output: locked });
  const r = await lockedB.create({ size: 'DL', recipient: RECIPIENT, orderId: 'H6' });
  const ship = db.getShipment(r.shipmentId);
  check('H6: a file that stays locked after the commit is kept, not deleted',
    r.kept === true && fs.existsSync(r.outputPath) && db.getStamp(r.stamp.id).status === 'used', `${mixed.count} imported, ${r.outputPath}`);
  check('H6: the shipment keeps the intended output path', ship.output_pdf.startsWith(db.getSettings().output_dir) && !fs.existsSync(ship.output_pdf));
  db.close();
  db.init(TMP);   // next launch
  check('H6: at the next launch the kept file is moved into the output folder',
    fs.existsSync(db.getShipment(r.shipmentId).output_pdf) && !fs.existsSync(r.outputPath));
  let n = 0;
  const flaky = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging,
    { rename: (a, b2) => { if (n++ < 2) busy(); fs.renameSync(a, b2); } });
  const r2 = await createModeB({ db, output: flaky }).create({ size: 'DL', recipient: RECIPIENT, orderId: 'H6b' });
  check('H6: a briefly locked file is moved after a retry', r2.kept === false && fs.existsSync(r2.outputPath) && n === 3, `${n} tries`);
}

/* ---------------- audit K2 / K3 ---------------- */
{
  const first = await modeB.create({ size: 'DL', recipient: RECIPIENT, orderId: 'K2-1' });
  check('K3: the printed return address is stored on the shipment', /Example Cards SARL/.test(db.getShipment(first.shipmentId).return_address_text || ''),
    db.getShipment(first.shipmentId).return_address_text);
  const usedBefore = db.stampSummary().reduce((n, r) => n + (r.used || 0), 0);
  const msg = await rejects(modeB.create({ size: 'DL', recipient: RECIPIENT, orderId: 'K2-1' }));
  check('K2: the same order again is refused without an OK, and no stamp is used', /already stamped on/.test(msg || '')
    && db.stampSummary().reduce((n, r) => n + (r.used || 0), 0) === usedBefore && db.stampSummary().every(r => !r.reserved), msg || 'created');
  const ok = await modeB.create({ size: 'DL', recipient: RECIPIENT, orderId: 'K2-1', confirmRepeat: true });
  check('K2: with the OK it is stamped with another stamp', ok.stamp.id !== first.stamp.id);
}

/* ---------------- envelopes without a stamp, and the order line (0.4.2) ---------------- */
{
  const stockBefore = JSON.stringify(db.stampSummary());
  const shipsBefore = db.searchShipments({}).length;
  const spec = { size: 'C6', recipient: { ...EU_RECIPIENT, countryCode: 'GB' }, noStamp: true, orderId: '1042' };
  const pv = await modeB.preview(spec);
  check('no stamp: outside the EU is fine, there is no postage to check', pv.ready && pv.noStamp && !pv.product, pv.problems.join(' | '));
  check('no stamp: the preview has no STAMP box', !Buffer.from(pv.bytes).toString('latin1').includes('STAMP'));
  const made = await modeB.create(spec);
  check('no stamp: the envelope is written to the output folder', made.noStamp && fs.existsSync(made.outputPath)
    && /^1042-Jan_Proefmann-no-stamp\.pdf$/.test(path.basename(made.outputPath)), made.outputPath);
  check('no stamp: no stamp was reserved or used', JSON.stringify(db.stampSummary()) === stockBefore && made.stamp === null);
  check('no stamp: nothing is logged in Shipments', db.searchShipments({}).length === shipsBefore && made.shipmentId === null);
  const again = await modeB.create(spec);
  check('no stamp: the same order can be made again', fs.existsSync(again.outputPath) && again.outputPath !== made.outputPath);
  check('no stamp: no file is left in staging', fs.readdirSync(db.getPaths().staging).filter(f => !f.startsWith('.')).length === 0,
    fs.readdirSync(db.getPaths().staging).join(','));

  const withOrder = await modeB.preview({ size: 'C6', recipient: RECIPIENT, noStamp: true, orderId: 'A-77' });
  const withoutOrder = await modeB.preview({ size: 'C6', recipient: RECIPIENT, noStamp: true, orderId: 'A-77', printOrder: false });
  check('the order line is printed by default, and not when switched off',
    withOrder.bytes.length > withoutOrder.bytes.length && withOrder.ready && withoutOrder.ready);
  db.setSettings({ print_order_number: '0' });
  const offBySetting = await modeB.preview({ size: 'C6', recipient: RECIPIENT, noStamp: true, orderId: 'A-77' });
  check('the setting switches the order line off', offBySetting.bytes.length === withoutOrder.bytes.length);
  db.setSettings({ print_order_number: '1' });

  // A stamped envelope with an order number still uses exactly one stamp and prints the order line.
  const usedBefore = db.stampSummary().reduce((n, r) => n + (r.used || 0), 0);
  const stamped = await modeB.create({ size: 'DL', recipient: RECIPIENT, orderId: 'ORD-0042' });
  check('a stamped envelope with an order line uses one stamp', db.stampSummary().reduce((n, r) => n + (r.used || 0), 0) === usedBefore + 1
    && !!stamped.stamp);
}

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
