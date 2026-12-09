'use strict';
// Mode B: create an envelope inside the app and stamp it.
//
// Runs in the main process so the whole path is one function the renderer cannot interleave:
// reserve a stamp -> build the envelope -> put the stamp on with composeEnvelope (the same
// code as mode A) -> validate the PDF that was produced -> stage -> commit the shipment ->
// finalise. On any failure before the commit the stamp is released and the staged file
// deleted. A preview never reserves anything and never carries a real stamp.
// An envelope made with noStamp touches no stamp at all: it keeps the stamp corner clear, is
// written to the output folder and is not logged as a shipment (nothing was paid for it).
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { COUNTRY_NAMES, COUNTER_ONLY } = require('./postage');

// A La Poste stamp cell (docs/NOTES.md), for the preview when no stamp is in stock. Same as
// CELL_W / CELL_H in renderer/lib/stampsheet.js, which is not loaded here because it pulls in
// pdf.js; tools/test-modeb.mjs checks the two agree.
const DEFAULT_STAMP = Object.freeze({ w: 178.74, h: 94.92 });

const libUrl = (f) => pathToFileURL(path.join(__dirname, '..', 'renderer', 'lib', f)).href;
let libsLoading = null;
const libs = () => (libsLoading ||= Promise.all(
  ['makeenvelope.js', 'compose.js', 'combine.js'].map(f => import(libUrl(f))))
  .then(([make, compose, combine]) => ({ make, compose, combine })));

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/**
 * deps.db:     electron/db.js (initialised)
 * deps.output: electron/output.js createOutput(...)
 * deps.design: electron/design.js createDesign(...), the user's logo and fonts (optional)
 */
function createModeB({ db, output, design = null }) {
  /** The envelope presets and custom limits, for the size picker. */
  async function sizes() {
    const { make } = await libs();
    return { presets: make.ENVELOPE_SIZES.map(s => ({ ...s })), custom: { ...make.CUSTOM_LIMITS } };
  }

  /**
   * Everything about a spec that does not depend on which stamp is used.
   * Returns { problems, size, recipient, countryCode, scope, sender, target }.
   */
  async function plan(spec) {
    const { make } = await libs();
    const s = spec || {};
    const problems = [];
    let size = null;
    try { size = make.resolveSize(s); } catch (e) { problems.push(e.message); }

    const r = s.recipient || {};
    const recipient = {
      name: clean(r.name), line1: clean(r.line1), line2: clean(r.line2),
      postcode: clean(r.postcode), city: clean(r.city), countryCode: clean(r.countryCode).toUpperCase(),
    };
    problems.push(...make.recipientProblems(recipient));
    const cc = recipient.countryCode;
    const noStamp = s.noStamp === true;
    if (!noStamp && /^[A-Z]{2}$/.test(cc) && COUNTER_ONLY(cc)) problems.push(`${cc} is outside the EU. Take this one to the counter.`);
    const scope = cc === 'FR' ? 'domestic' : 'international';

    const sender = s.returnAddressId != null ? db.getAddress(Number(s.returnAddressId)) : db.defaultAddress();
    if (!sender) {
      problems.push(s.returnAddressId != null ? 'That return address no longer exists. Pick another one.'
        : 'Add a return address first.');
    } else if (!sender.name || !sender.line1 || !sender.postcode || !sender.city) {
      problems.push(`The return address "${sender.label}" is missing its street, postcode or city. Complete it in Return addresses.`);
    }

    const settings = db.getSettings();
    if (noStamp) return { problems, size, recipient, countryCode: cc, scope, sender, target: null, settings, spec: s, noStamp };
    const productId = s.productId || (scope === 'domestic'
      ? (settings.default_domestic_product || 'FR-LVS-20')
      : (settings.default_international_product || 'INT-LS-20'));
    const target = db.listProducts().find(p => p.id === productId) || null;
    if (!target) problems.push(`Unknown postage product ${productId}.`);
    else if (!target.printable) problems.push(`${target.label} cannot be bought online. Take this one to the counter.`);
    else if (target.scope !== scope) {
      problems.push(`${target.label} is ${target.scope} postage but this letter goes ${scope === 'domestic' ? 'within France' : 'abroad'}.`);
    }
    return { problems, size, recipient, countryCode: cc, scope, sender, target, settings, spec: s, noStamp };
  }

  /** The order line to print, or '' (printOrder false, no order id, or the setting is off). */
  function orderText(p) {
    const s = p.spec || {};
    const on = s.printOrder != null ? s.printOrder === true : p.settings.print_order_number !== '0';
    return on ? s.orderId : '';
  }

  /** The dearer tier of the same product to offer when the wanted one is out of stock. */
  function upgradeFor(target) {
    if (!target) return null;
    return db.stampSummary()
      .filter(p => p.scope === target.scope && p.tracked === target.tracked
                && p.weight_g > target.weight_g && p.available > 0)
      .sort((a, b) => a.price_cents - b.price_cents)[0] || null;
  }

  /** Build the envelope page for this plan and stamp size, and check where the stamp lands. */
  async function layout(p, stampSize) {
    const { make, compose } = await libs();
    const placement = compose.placementFromSettings(p.settings);
    const padMm = Number(p.settings.safe_padding_mm || 2);
    const pw = p.size.widthMm * compose.MM, ph = p.size.heightMm * compose.MM;
    const rects = compose.layoutStamps(pw, ph, [stampSize], placement);
    const built = await make.buildEnvelope({
      size: p.size.id.startsWith('custom') ? 'custom' : p.size.id,
      widthMm: p.size.widthMm, heightMm: p.size.heightMm,
      recipient: p.recipient, sender: p.sender,
      recipientCountryName: p.scope === 'international' ? COUNTRY_NAMES[p.countryCode] : null,
      senderCountryName: p.scope === 'international' ? COUNTRY_NAMES[p.sender.country_code] || p.sender.country_code : null,
      orderLine: make.orderLine(orderText(p)),
      ...(design ? design.forEnvelope(p.settings, Array.isArray(p.spec && p.spec.images) ? p.spec.images.map(String) : undefined) : {}),
    }, rects, padMm);
    const problems = [...built.problems];
    const bad = rects.some(r => compose.collides(r, built.textRects, padMm) || compose.outsidePage(r, pw, ph))
             || compose.overlapEachOther(rects);
    if (bad) problems.push('The stamp would overlap the addresses or run off the envelope. Check the placement in Settings.');
    return { built, rects, placement, padMm, problems };
  }

  const describe = (t) => t && { id: t.id, label: t.label, price_cents: t.price_cents, tracked: t.tracked, scope: t.scope };

  /**
   * Preview: PDF bytes with a dashed STAMP box where the stamp will go. Reserves nothing.
   * Returns { bytes, pageWidth, pageHeight, size, ready, problems, product, available,
   *           upgrade, changedText }. User mistakes come back in `problems`, not as errors.
   */
  async function preview(spec) {
    const { make } = await libs();
    const p = await plan(spec);
    if (p.noStamp) return previewUnstamped(p);
    const available = p.target ? db.stampSummary().find(r => r.product_id === p.target.id)?.available || 0 : 0;
    const upgrade = available ? null : upgradeFor(p.target);
    const result = {
      bytes: null, pageWidth: null, pageHeight: null, size: p.size, ready: false,
      problems: [...p.problems], product: describe(p.target), available,
      upgrade: upgrade && { id: upgrade.product_id, label: upgrade.label, price_cents: upgrade.price_cents,
        extra_cents: upgrade.price_cents - (p.target ? p.target.price_cents : 0) },
      changedText: false, changedLines: [],
    };
    const upgradeAccepted = !!(spec && spec.acceptUpgrade && upgrade);
    if (p.target && !available && !upgradeAccepted) {
      result.problems.push(upgrade
        ? `${p.target.label} is out of stock. A ${upgrade.label} stamp is available instead (${money(result.upgrade.extra_cents)} more): confirm to use it.`
        : `No available stamp for ${p.target.label}.`);
    }
    if (!p.size || !p.sender) return result;
    const peek = p.target && db.listStamps({ status: 'available', productId: available ? p.target.id : upgrade?.product_id })[0];
    const stampSize = peek ? { w: peek.w, h: peek.h } : { ...DEFAULT_STAMP };
    const l = await layout(p, stampSize);
    result.problems.push(...l.problems);
    result.bytes = await make.drawStampPlaceholders(l.built.bytes, l.rects);
    result.pageWidth = l.built.pageWidth; result.pageHeight = l.built.pageHeight;
    result.changedText = l.built.changedText;
    result.changedLines = l.built.changedLines || [];
    result.ready = result.problems.length === 0;
    return result;
  }

  /** Preview of an envelope without a stamp: exactly the page create() will write. */
  async function previewUnstamped(p) {
    const result = { bytes: null, pageWidth: null, pageHeight: null, size: p.size, ready: false, noStamp: true,
      problems: [...p.problems], product: null, available: 0, upgrade: null, changedText: false, changedLines: [] };
    if (!p.size || !p.sender) return result;
    const l = await layout(p, { ...DEFAULT_STAMP });
    result.problems.push(...l.problems);
    result.bytes = l.built.bytes;
    result.pageWidth = l.built.pageWidth; result.pageHeight = l.built.pageHeight;
    result.changedText = l.built.changedText;
    result.changedLines = l.built.changedLines || [];
    result.ready = result.problems.length === 0;
    return result;
  }

  /**
   * Make an envelope without a stamp. The stamp corner stays clear (laid out for a standard stamp)
   * so postage can go on later. Nothing is reserved or recorded; the file goes to the output folder.
   */
  async function createUnstamped(p) {
    const l = await layout(p, { ...DEFAULT_STAMP });
    if (l.problems.length) throw new Error(l.problems.join(' '));
    const orderId = clean(p.spec.orderId) || null;
    const fname = `${orderId || 'envelope'}-${(p.recipient.name || 'recipient').replace(/[^\w]+/g, '_')}-no-stamp.pdf`;
    const staged = output.stage(fname, l.built.bytes);
    let dest;
    try { dest = output.finalize(staged.tmp); }
    catch (e) { try { output.discard(staged.tmp); } catch (e2) { console.error('[modeb] discard failed', e2); } throw e; }
    return { shipmentId: null, outputPath: dest, kept: false, stamp: null, trackingNumber: null,
      upgraded: false, changedText: l.built.changedText, noStamp: true };
  }

  /** Reserve the stamp for a plan: the wanted product, or the dearer tier if accepted. */
  function reserveFor(p, acceptUpgrade) {
    const st = db.reserveStamp(p.target.id);
    if (st) return { stamp: st, upgraded: false };
    const up = upgradeFor(p.target);
    if (up && acceptUpgrade) {
      const s2 = db.reserveStamp(up.product_id);
      if (s2) return { stamp: s2, upgraded: true };
    }
    throw new Error(up
      ? `${p.target.label} is out of stock. A ${up.label} stamp is available instead: confirm to use it.`
      : `No available stamp for ${p.target.label}.`);
  }

  /**
   * Create the envelope for real: reserve, build, stamp, validate, stage, commit, finalise.
   * spec: { size, widthMm?, heightMm?, recipient:{ name, line1, line2, postcode, city, countryCode },
   *         returnAddressId?, productId?, acceptUpgrade?, orderId?, marketplace?, notes?,
   *         noStamp?, printOrder?, images?: [imageId] }
   * Returns { shipmentId, outputPath, stamp:{ id, code, productId, label }, trackingNumber,
   *           upgraded, changedText }. Throws a plain sentence when nothing was made.
   */
  async function create(spec) {
    const { compose, combine } = await libs();
    const p = await plan(spec);
    if (p.problems.length) throw new Error(p.problems.join(' '));
    if (p.noStamp) return createUnstamped(p);

    const { stamp: st, upgraded } = reserveFor(p, !!(spec && spec.acceptUpgrade));
    let staged = null, committed = false;
    try {
      const l = await layout(p, { w: st.w, h: st.h });
      if (l.problems.length) throw new Error(l.problems.join(' '));
      const sheetBytes = new Uint8Array(fs.readFileSync(db.resolveSheetPath(st.stored_path)));
      const res = await compose.composeEnvelope({
        envelopeBytes: l.built.bytes, pageIndex: 0, placement: l.placement,
        stamps: [{ sheetBytes, pageIndex: st.page_index, rect: { x: st.x, y: st.y, w: st.w, h: st.h } }],
      });

      // Validate the PDF that was actually produced, exactly as mode A does.
      const bad = res.stampRects.some(x => compose.collides(x, l.built.textRects, l.padMm)
                                          || compose.outsidePage(x, res.pageWidth, res.pageHeight))
               || compose.overlapEachOther(res.stampRects);
      if (bad) throw new Error('placement validation failed');
      if (Math.abs(res.pageWidth - l.built.pageWidth) > 0.01 || Math.abs(res.pageHeight - l.built.pageHeight) > 0.01) {
        throw new Error('output page size differs from the envelope');
      }
      const postage = combine.postageProblems(p.target, [st], p.scope);
      if (postage.length) throw new Error(postage.join(' '));

      const tracked = p.target.tracked && st.tracked && st.code ? 1 : 0;
      const r = p.recipient;
      const orderId = clean(spec.orderId) || null;
      const earlier = db.shippedOrder(orderId);
      if (earlier && spec.confirmRepeat !== true) {
        throw new Error(`Order ${orderId} was already stamped on ${earlier.created_at.slice(0, 10)}. Confirm to stamp it again with another stamp.`);
      }
      const fname = `${orderId || 'envelope'}-${(r.name || 'recipient').replace(/[^\w]+/g, '_')}.pdf`;
      staged = output.stage(fname, res.bytes);

      const shipmentId = db.commitShipment({
        marketplace: clean(spec.marketplace) || null,
        order_id: orderId, recipient_name: r.name,
        recipient_address: [r.line1, r.line2, `${r.postcode} ${r.city}`].filter(Boolean).join('\n'),
        dest_country: COUNTRY_NAMES[p.countryCode] || p.countryCode, dest_country_code: p.countryCode,
        scope: p.scope, tracked, tracking_number: tracked ? st.code : null,
        product_id: p.target.id, postage_cents: st.price_cents,
        source_pdf: null, source_page: null, output_pdf: staged.final,
        notes: upgraded ? `${p.target.label} out of stock, used ${st.product_label}` : (clean(spec.notes) || null),
        return_address_id: p.sender.id, envelope_size: p.size.id,
        return_address_text: [p.sender.name, p.sender.line1, p.sender.line2, `${p.sender.postcode} ${p.sender.city}`]
          .filter(x => x && x.trim()).join('\n'),
      }, [st.id]);
      committed = true;
      // The shipment is recorded and the stamp is used. Only now does the file appear, and from
      // here on it is never deleted (audit H6): if it cannot be moved into the output folder it
      // stays staged, the shipment keeps its intended path, and the next launch moves it there.
      const done = await output.finalizeKeeping(staged.tmp, staged.final);
      if (!done.kept && done.path !== staged.final) db.updateShipment(shipmentId, { output_pdf: done.path });
      staged = null;
      try { db.backup('create'); } catch (e) { console.error('[modeb] backup after create failed', e); }
      return {
        shipmentId, outputPath: done.path,
        kept: done.kept,   // true: the PDF is in data/staging and moves to the output folder at the next launch
        stamp: { id: st.id, code: st.code, productId: st.product_id, label: st.product_label },
        trackingNumber: tracked ? st.code : null, upgraded, changedText: l.built.changedText,
      };
    } catch (e) {
      // Before the commit: nothing is recorded, so the staged file goes and the stamp comes back.
      // After it: the file is the only printable copy of a used stamp and is never deleted.
      if (staged && !committed) { try { output.discard(staged.tmp); } catch (e2) { console.error('[modeb] discard failed', e2); } }
      if (!committed) db.releaseStamps([st.id]);
      throw e;
    }
  }

  return { sizes, preview, create };
}

const money = (c) => '€' + (c / 100).toFixed(2);

module.exports = { createModeB, DEFAULT_STAMP };
