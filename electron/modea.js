'use strict';
// Mode A in the main process (audit H5): stamp a marketplace envelope in one call the renderer
// cannot interleave. The renderer sends the envelope's bytes, the page, the stamps it reserved,
// its drag offset, the keep-out rectangles it measured and the shipment details; main reads the
// sheets itself, composes from the proved one-stamp pages, validates placement and postage,
// checks the finished PDF holds exactly those stamps' SD numbers (decoded through the fonts,
// pdftext.js), stages, records the shipment and finalises. Nothing that is printed can differ
// from what is recorded.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const pdflib = require('pdf-lib');

const MAX_ENVELOPE_BYTES = 20 * 1024 * 1024;
const MAX_STAMPS = 6;
const libUrl = (f) => pathToFileURL(path.join(__dirname, '..', 'renderer', 'lib', f)).href;
let loading = null;
const libs = () => (loading ||= Promise.all(['compose.js', 'combine.js', 'pdftext.js'].map(f => import(libUrl(f))))
  .then(([compose, combine, pdftext]) => ({ compose, combine, pdftext })));

const text = (v, max = 500) => (v == null ? null : String(v).slice(0, max));
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/** The SD numbers a PDF's content draws, and how much of its text could not be decoded. */
async function codesIn(bytes, pdftext) {
  const doc = await pdflib.PDFDocument.load(bytes, { updateMetadata: false });
  return pdftext.documentText(doc, pdflib);
}

/** spec.keepOut: [{x,y,w,h}] from the renderer's analysis; validated, capped. */
function cleanRects(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 500).filter(r => r && [r.x, r.y, r.w, r.h].every(finite) && r.w >= 0 && r.h >= 0)
    .map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
}

/**
 * deps.db:     electron/db.js (initialised)
 * deps.output: electron/output.js createOutput(...)
 */
function createModeA({ db, output }) {
  /**
   * The envelope as it comes in (audit N11): every PDF written before 9d04d06 hides a whole
   * stamp sheet, and a crafted file could carry any code. Refuse an envelope with text that
   * cannot be decoded (it could hide a code) or that carries any SD number: one from the inventory
   * or the used-codes record (whatever its status) is named as such, any other is refused too.
   * Returns the codes it carries (always none when it returns).
   */
  async function checkEnvelopeIn(envelopeBytes) {
    const { pdftext } = await libs();
    const before = await codesIn(envelopeBytes, pdftext);
    if (before.unreadable) throw new Error('This envelope has text that cannot be checked for stamps, so it was not stamped.');
    if (before.sd.some(c => db.knownCode(c))) throw new Error('This envelope already carries a stamp from your inventory.');
    // Marketplace envelopes carry no SD number. One the inventory has never seen could belong to
    // a sheet imported later, which would then hand out a stamp already printed (audit N17).
    if (before.sd.length) throw new Error('This envelope already carries a stamp, so it was not stamped again.');
    return before.sd;
  }

  /**
   * True when pdfBytes holds every one of these stamps' SD numbers and no other code than those
   * and the ones the envelope already had (`envelopeCodes`). A stamp's own code drawn twice
   * counts once (audit N14); any code from elsewhere is refused. Unreadable text is refused.
   */
  async function holdsExactly(pdfBytes, stampIds, envelopeCodes = []) {
    const { pdftext } = await libs();
    const codes = stampIds.map(id => db.getStamp(id)?.code);
    if (!codes.length || codes.some(c => !c)) return false;
    const after = await codesIn(pdfBytes, pdftext);
    if (after.unreadable) return false;
    const allowed = new Set([...codes, ...envelopeCodes]);
    return after.sd.every(c => allowed.has(c)) && codes.every(c => after.sd.includes(c));
  }

  function checkSpec(s) {
    const bytes = s.envelopeBytes instanceof Uint8Array ? s.envelopeBytes : null;
    if (!bytes || !bytes.length) throw new Error('No envelope to stamp.');
    if (bytes.length > MAX_ENVELOPE_BYTES) throw new Error('That envelope file is too large.');
    if (!Number.isInteger(s.pageIndex) || s.pageIndex < 0) throw new Error('No envelope page given.');
    const ids = Array.isArray(s.stampIds) ? s.stampIds : [];
    if (!ids.length || ids.length > MAX_STAMPS || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) {
      throw new Error('The stamps for this envelope are not valid.');
    }
    // Every stamp must be reserved now (and so crop-checked); commitShipment checks it again.
    const stamps = ids.map(id => db.getStamp(id));
    stamps.forEach((st, i) => {
      if (!st) throw new Error(`Stamp ${ids[i]} does not exist.`);
      if (st.status !== 'reserved') throw new Error(`Stamp ${ids[i]} is not reserved for this envelope (it is ${st.status}).`);
      if (!st.code) throw new Error(`Stamp ${ids[i]} has no SD number.`);
    });
    return { bytes, ids, stamps };
  }

  /** Sheets are read by main from its own records, never taken from the renderer. */
  function stampParts(stamps) {
    const sheets = new Map();
    return stamps.map(st => {
      const file = db.resolveSheetPath(st.stored_path);
      if (!sheets.has(file)) {
        try { sheets.set(file, new Uint8Array(fs.readFileSync(file))); }
        catch { throw new Error(`The stamp sheet for stamp ${st.id} is missing. Keep the sheet and import it again.`); }
      }
      return { sheetBytes: sheets.get(file), pageIndex: st.page_index, rect: { x: st.x, y: st.y, w: st.w, h: st.h } };
    });
  }

  /**
   * spec: { envelopeBytes, pageIndex, stampIds, offset: {dx,dy}, keepOut: [rects], filename,
   *         shipment: { order_id, marketplace, recipient_name, recipient_address, dest_country,
   *         dest_country_code, scope, product_id, source_pdf, source_page, notes } }
   * Returns { shipmentId, outputPath, kept, stampRects, trackingNumber }. Rejects with a
   * sentence; then nothing is recorded or written and the stamps stay reserved.
   */
  async function stampEnvelope(spec) {
    const { compose, combine } = await libs();
    const s = spec || {};
    const { bytes, ids, stamps } = checkSpec(s);
    let pages = 0;
    try { pages = (await pdflib.PDFDocument.load(bytes, { updateMetadata: false })).getPageCount(); }
    catch { throw new Error('That envelope is not a readable PDF.'); }
    if (s.pageIndex >= pages) throw new Error('That page is not in the envelope file.');
    const settings = db.getSettings();
    const placement = compose.placementFromSettings(settings);
    const o = s.offset || {};
    const offset = finite(o.dx) && finite(o.dy) && Math.abs(o.dx) < 2000 && Math.abs(o.dy) < 2000 ? { dx: o.dx, dy: o.dy } : null;
    const envelopeCodes = await checkEnvelopeIn(bytes);
    const res = await compose.composeEnvelope({ envelopeBytes: bytes, pageIndex: s.pageIndex, stamps: stampParts(stamps), placement, offset });

    // Placement: on the page, not over each other, clear of the printed text the renderer measured.
    const pad = Number(settings.safe_padding_mm || 2);
    const keepOut = cleanRects(s.keepOut);
    if (res.stampRects.some(r => compose.outsidePage(r, res.pageWidth, res.pageHeight))) throw new Error('A stamp would run off the envelope.');
    if (compose.overlapEachOther(res.stampRects)) throw new Error('Two stamps would overlap each other.');
    if (res.stampRects.some(r => compose.collides(r, keepOut, pad))) throw new Error('A stamp would cover printed text on the envelope.');

    // Postage for the product the envelope needs.
    const sh = s.shipment || {};
    const product = db.listProducts().find(p => p.id === sh.product_id);
    if (!product) throw new Error('The postage type for this envelope is not known.');
    const scope = sh.scope === 'international' ? 'international' : 'domestic';
    const problems = combine.postageProblems(product, stamps, scope);
    if (problems.length) throw new Error(problems.join('. ') + '.');

    // The finished PDF must hold exactly these stamps' SD numbers: never "no code found = fine".
    if (!(await holdsExactly(res.bytes, ids, envelopeCodes))) {
      throw new Error('The stamped envelope does not hold exactly the stamps recorded for it. Nothing was printed.');
    }

    // The same order stamped twice (a file left in the inbox, a reprint) needs an explicit OK (K2).
    const before = db.shippedOrder(text(sh.order_id, 80));
    if (before && s.confirmRepeat !== true) {
      throw new Error(`Order ${sh.order_id} was already stamped on ${before.created_at.slice(0, 10)}. Confirm to stamp it again with another stamp.`);
    }

    const tracked = product.tracked ? stamps.filter(st => st.tracked).map(st => st.code) : [];
    let staged = null, committed = false;
    try {
      staged = output.stage(text(s.filename, 180) || 'envelope.pdf', res.bytes);
      const shipmentId = db.commitShipment({
        marketplace: text(sh.marketplace, 60) || 'Cardmarket', order_id: text(sh.order_id, 80),
        recipient_name: text(sh.recipient_name, 200), recipient_address: text(sh.recipient_address, 1000),
        dest_country: text(sh.dest_country, 80), dest_country_code: text(sh.dest_country_code, 2),
        scope, tracked: tracked.length ? 1 : 0, tracking_number: tracked.length ? tracked.join(' ') : null,
        product_id: product.id, postage_cents: stamps.reduce((n, st) => n + (st.price_cents || 0), 0),
        source_pdf: text(sh.source_pdf, 1000), source_page: Number.isInteger(sh.source_page) ? sh.source_page : null,
        output_pdf: staged.final, notes: text(sh.notes, 1000),
      }, ids);
      committed = true;
      const done = await output.finalizeKeeping(staged.tmp, staged.final);
      if (!done.kept && done.path !== staged.final) db.updateShipment(shipmentId, { output_pdf: done.path });
      return { shipmentId, outputPath: done.path, kept: done.kept, stampRects: res.stampRects,
        trackingNumber: tracked.length ? tracked.join(' ') : null };
    } catch (e) {
      if (staged && !committed) { try { output.discard(staged.tmp); } catch (e2) { console.error('[modea] discard failed', e2); } }
      throw e;
    }
  }

  /**
   * A print file written through output:write (the merged batch) may carry only SD numbers of
   * stamps recorded as used, and no text that cannot be checked (audit N18). Throws otherwise.
   * Returns the SD numbers it carries (printing logs them, audit N36).
   */
  async function checkPrintFile(pdfBytes) {
    const { pdftext } = await libs();
    let found;
    try { found = await codesIn(pdfBytes, pdftext); } catch { throw new Error('That is not a readable PDF.'); }
    if (found.unreadable || found.sd.some(c => db.getStampByCode(c)?.status !== 'used')) {
      throw new Error('This file carries a stamp that is not recorded as used, so it was not written.');
    }
    return [...new Set(found.sd)];
  }

  return { stampEnvelope, holdsExactly, checkEnvelopeIn, checkPrintFile };
}

module.exports = { createModeA, MAX_ENVELOPE_BYTES };
