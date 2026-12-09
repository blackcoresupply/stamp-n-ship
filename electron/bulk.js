'use strict';
// Bulk envelopes (v0.4.1): many mode B envelopes from one CSV file or a block pasted from a
// spreadsheet. Parsing is pure. Each envelope is made by modeB.create, the same one-call path
// as a single envelope (reserve -> build -> stamp -> validate -> stage -> commit -> finalise),
// one row at a time, so every row has its own stamp and a failure never leaves a stamp
// half-used. Rows already made stay made; nothing is retried with the same stamp.
const fs = require('fs');
const { COUNTRIES, COUNTRY_NAMES, normaliseCountry } = require('./postage');

const MAX_ROWS = 200;
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const FIELDS = ['name', 'line1', 'line2', 'postcode', 'city', 'country', 'orderId'];
const KNOWN_CODES = new Set([...Object.values(COUNTRIES), ...Object.keys(COUNTRY_NAMES)]);

// Header words (lower case, accents and punctuation removed) for each field: English, French, German.
const ALIASES = {
  name: ['name', 'nom', 'fullname', 'nomcomplet', 'recipient', 'destinataire', 'client', 'customer', 'buyer', 'acheteur', 'empfanger'],
  line1: ['line1', 'address', 'address1', 'addressline1', 'adresse', 'adresse1', 'street', 'street1', 'rue', 'strasse'],
  line2: ['line2', 'address2', 'addressline2', 'adresse2', 'street2', 'complement', 'complementadresse', 'building', 'batiment', 'adresszusatz'],
  postcode: ['postcode', 'postalcode', 'zip', 'zipcode', 'codepostal', 'cp', 'plz', 'postleitzahl'],
  city: ['city', 'town', 'ville', 'localite', 'commune', 'ort', 'stadt'],
  country: ['country', 'countrycode', 'pays', 'land'],
  orderId: ['order', 'orderid', 'ordernumber', 'orderno', 'commande', 'numerocommande', 'ref', 'reference', 'bestellung'],
};
const headerKey = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const fieldFor = (cell) => { const k = headerKey(cell); return Object.keys(ALIASES).find(f => ALIASES[f].includes(k)) || null; };

/** Text from a string or bytes: UTF-8 (with or without BOM) when it decodes cleanly, else Windows-1252. */
function decode(input) {
  if (typeof input === 'string') {
    if (input.length > MAX_INPUT_BYTES) throw new Error('That text is too large for a batch (2 MB at most).');
    return { text: input.replace(/^﻿/, ''), encoding: 'text' };
  }
  if (!(input instanceof Uint8Array)) throw new Error('Give the file\'s contents or pasted text.');
  if (input.length > MAX_INPUT_BYTES) throw new Error('That file is too large for a batch (2 MB at most).');
  // UTF-16 (Excel's "Unicode Text") starts with a byte-order mark (audit N40).
  if (input[0] === 0xFF && input[1] === 0xFE) return { text: new TextDecoder('utf-16le').decode(input.subarray(2)), encoding: 'utf-16le' };
  if (input[0] === 0xFE && input[1] === 0xFF) return { text: new TextDecoder('utf-16be').decode(input.subarray(2)), encoding: 'utf-16be' };
  const bytes = input[0] === 0xEF && input[1] === 0xBB && input[2] === 0xBF ? input.subarray(3) : input;
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' }; }
  catch { return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }; }
}

/**
 * Split text into rows of cells for one delimiter; quotes ("" inside) may hold delimiters and
 * line breaks. One pass, linear in the input (audit N38: no trimming of the growing cell).
 */
function splitRows(text, delim) {
  const rows = []; let row = [], cell = '', quoted = false, hasText = false;
  const endCell = () => { row.push(cell); cell = ''; hasText = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !hasText) { quoted = true; cell = ''; hasText = true; }
    else if (c === delim) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endCell(); rows.push(row); row = [];
    } else { cell += c; if (c !== ' ' && c !== '\t') hasText = true; }
  }
  if (cell !== '' || row.length) { endCell(); rows.push(row); }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x !== ''));
}

/** Tab for spreadsheet pastes, else the delimiter that gives a steady column count of 2 or more. */
function detectDelimiter(text) {
  const head = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 10).join('\n');
  let best = null;
  for (const d of ['\t', ';', ',']) {
    const counts = splitRows(head, d).map(r => r.length);
    if (!counts.length || counts[0] < 2) continue;
    const score = counts.filter(n => n === counts[0]).length * 100 + counts[0];
    if (!best || score > best.score) best = { d, score };
  }
  return best ? best.d : ',';
}

/** Column order without a header: name, line1, [line2], postcode, city, country, [order id]. */
function defaultColumns(n) {
  if (n === 5) return ['name', 'line1', 'postcode', 'city', 'country'];
  if (n === 6) return ['name', 'line1', 'line2', 'postcode', 'city', 'country'];
  if (n >= 7) return ['name', 'line1', 'line2', 'postcode', 'city', 'country', 'orderId'];
  return null;
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** One row's fields, its country code and its own problems. Used on parse and again in main before create. */
function checkRow(raw, index) {
  const row = { index };
  for (const f of FIELDS) row[f] = clean(raw && raw[f]).slice(0, 200);
  const problems = [];
  for (const [f, label] of [['name', 'name'], ['line1', 'street'], ['postcode', 'postcode'], ['city', 'city'], ['country', 'country']]) {
    if (!row[f]) problems.push(`No ${label}.`);
  }
  row.countryCode = null;
  if (row.country) {
    const cc = normaliseCountry(row.country);
    if (cc && KNOWN_CODES.has(cc)) row.countryCode = cc;
    else problems.push(`Unknown country "${row.country.slice(0, 40)}".`);
  }
  return { ...row, problems };
}

/** Duplicate order ids within the batch: the second and later ones get a problem. */
function markDuplicates(rows) {
  const seen = new Map();
  return rows.map(r => {
    if (!r.orderId) return r;
    const key = r.orderId.toLowerCase();
    if (seen.has(key)) return { ...r, problems: [...r.problems, `Order ${r.orderId} is also on row ${seen.get(key)}.`] };
    seen.set(key, r.index);
    return r;
  });
}

/**
 * Parse a CSV file (comma or semicolon, UTF-8 or Windows-1252, with or without a header) or text
 * pasted from a spreadsheet (tabs). Returns { rows, columns, header, delimiter, encoding, problems }:
 * rows are { index (row number in the input), name, line1, line2, postcode, city, country,
 * countryCode, orderId, problems[] }; problems are about the whole input.
 */
function parse(input) {
  const { text, encoding } = decode(input);
  const delimiter = detectDelimiter(text);
  const table = splitRows(text, delimiter);
  const problems = [];
  if (!table.length) return { rows: [], columns: [], header: false, delimiter, encoding, problems: ['Nothing to read: the file or the pasted text is empty.'] };
  const mapped = table[0].map(fieldFor);
  const header = mapped.filter(Boolean).length >= 2;
  const columns = header ? mapped : defaultColumns(table[0].length);
  if (!columns) {
    return { rows: [], columns: [], header, delimiter, encoding,
      problems: ['Could not tell which column is which. Add a header row (name, address, postcode, city, country) or use the column order name, address, postcode, city, country.'] };
  }
  if (header) {
    const missing = ['name', 'line1', 'postcode', 'city', 'country'].filter(f => !columns.includes(f));
    if (missing.length) problems.push(`The header has no column for: ${missing.join(', ').replace('line1', 'address')}.`);
  }
  const body = header ? table.slice(1) : table;
  const firstLine = header ? 2 : 1;
  const rows = markDuplicates(body.map((cells, i) => {
    const raw = {};
    columns.forEach((f, c) => { if (f && raw[f] === undefined) raw[f] = cells[c]; });
    return checkRow(raw, firstLine + i);
  }));
  if (rows.length > MAX_ROWS) problems.push(`At most ${MAX_ROWS} envelopes per batch; this has ${rows.length}. Split it into smaller batches.`);
  return { rows, columns: columns.filter(Boolean), header, delimiter, encoding, problems };
}

/**
 * deps.modeB: electron/modeb.js createModeB(...); deps.db; deps.output: createOutput(...);
 * deps.checkPrintFile(bytes): the merged file's check (modea.js); deps.pdflib.
 */
function createBulk({ modeB, db, output, checkPrintFile, pdflib }) {
  /** Rows from the window are checked again here: their own flags are never trusted. */
  function recheck(rows) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('No envelopes in this batch.');
    if (rows.length > MAX_ROWS) throw new Error(`At most ${MAX_ROWS} envelopes per batch; this has ${rows.length}.`);
    return markDuplicates(rows.map((r, i) => checkRow(r, Number.isInteger(r && r.index) ? r.index : i + 1)));
  }
  const specFor = (r, opts) => ({
    size: opts.size, widthMm: opts.widthMm, heightMm: opts.heightMm,
    returnAddressId: opts.returnAddressId, acceptUpgrade: !!opts.acceptUpgrade,
    productId: (r.countryCode === 'FR' ? opts.domesticProductId : opts.internationalProductId) || undefined,
    orderId: r.orderId || null, marketplace: opts.marketplace || null,
    ...(opts.noStamp === true ? { noStamp: true } : {}),
    ...(opts.printOrder != null ? { printOrder: opts.printOrder === true } : {}),
    ...(Array.isArray(opts.images) ? { images: opts.images.map(String) } : {}),
    recipient: { name: r.name, line1: r.line1, line2: r.line2, postcode: r.postcode, city: r.city, countryCode: r.countryCode },
  });
  // A repeat only matters when a stamp goes on: an envelope without one can be made again freely.
  const repeatProblem = (r, opts = {}) => {
    const earlier = r.orderId && opts.noStamp !== true ? db.shippedOrder(r.orderId) : null;
    return earlier ? `Order ${r.orderId} was already stamped on ${earlier.created_at.slice(0, 10)}.` : null;
  };
  // A single envelope's stock line is not used here: stock is counted for the whole batch.
  const ownProblems = (list) => list.filter(x => !/out of stock|No available stamp/.test(x));
  const marks = (t) => (String(t).match(/\?/g) || []).length;
  /**
   * Lines the envelope font cannot print would come out with "?" in them (audit N37): that row
   * waits until its text is fixed, so no stamp goes on an address that cannot be read.
   */
  const unprintable = (p) => (p.changedLines || []).filter(l => marks(l.to) > marks(l.from));
  const rowProblems = (p) => [...ownProblems(p.problems),
    ...unprintable(p).map(l => `"${l.from.slice(0, 60)}" cannot be printed as typed and would come out as "${l.to.slice(0, 60)}". Change those letters (Latin letters only).`)];
  /** The dearer tier of the same product (as modeB offers it), by the stock left in this count. */
  const upgradeFor = (product, left) => db.stampSummary()
    .filter(p => p.scope === product.scope && p.tracked === product.tracked && p.weight_g > product.weight_g && (left[p.product_id] ?? p.available) > 0)
    .sort((a, b) => a.price_cents - b.price_cents)[0] || null;

  /**
   * Check every row as mode B would, without reserving anything, and count stock across the
   * batch. opts: { size, widthMm?, heightMm?, returnAddressId?, domesticProductId?,
   * internationalProductId?, acceptUpgrade?, noStamp?, printOrder?, images? }. Returns { rows: [{ index, ready, problems, product,
   * scope, upgraded }], ready, blocked, stock: { [productId]: { label, needed, available } } }.
   */
  async function preview(rows, opts = {}) {
    const checked = recheck(rows);
    const summary = db.stampSummary();
    const left = Object.fromEntries(summary.map(p => [p.product_id, p.available]));
    const stock = {};
    const out = [];
    for (const r of checked) {
      const problems = [...r.problems];
      const rep = repeatProblem(r, opts);
      if (rep) problems.push(rep);
      let product = null, upgraded = false, changedLines = [];
      if (!r.problems.length) {
        const p = await modeB.preview(specFor(r, opts));
        product = p.product;
        changedLines = p.changedLines || [];
        problems.push(...rowProblems(p));
        if (product) {
          const s = stock[product.id] ||= { label: product.label, needed: 0, available: left[product.id] || 0 };
          s.needed++;
          if (!problems.length) {
            const full = db.stampSummary().find(x => x.product_id === product.id) || product;
            if ((left[product.id] || 0) > 0) left[product.id]--;
            else {
              const up = opts.acceptUpgrade ? upgradeFor({ ...full, scope: product.scope, tracked: full.tracked, weight_g: full.weight_g }, left) : null;
              if (up) { left[up.product_id]--; upgraded = true; }
              else problems.push(`Not enough ${product.label} stamps: ${s.available} in stock for ${s.needed} envelopes so far.`);
            }
          }
        }
      }
      out.push({ index: r.index, ready: problems.length === 0, problems, product,
        scope: r.countryCode ? (r.countryCode === 'FR' ? 'domestic' : 'international') : null, upgraded,
        changedText: changedLines.length > 0, changedLines });
    }
    return { rows: out, ready: out.filter(r => r.ready).length, blocked: out.filter(r => !r.ready).length, stock };
  }

  /**
   * Make one envelope per ready row through modeB.create, then one merged print file.
   * Rows with problems are skipped and reported. A failure that is not the row's own (stamp,
   * sheet, disk, out of stock) stops the batch: rows already made stay made, the failed row's
   * stamp is back in stock (modeB.create released it), and the remaining rows are reported as
   * not made. opts: as preview, plus confirmRepeatOrders (order ids the user confirmed to stamp
   * again), mergedName.
   * Returns { results: [{ index, ok, skipped?, shipmentId?, outputPath?, stamp?, error? }], made,
   * failed, skipped, stopped, mergedPath, mergeError }.
   */
  async function create(rows, opts = {}) {
    const checked = recheck(rows);
    // Repeats are confirmed per order (audit N39), never for the whole batch.
    const confirmed = new Set((Array.isArray(opts.confirmRepeatOrders) ? opts.confirmRepeatOrders : []).map(x => String(x).trim().toLowerCase()));
    const results = [];
    let stopped = null;
    for (const r of checked) {
      if (stopped) { results.push({ index: r.index, ok: false, error: 'Not made: the batch stopped before this row.' }); continue; }
      const problems = [...r.problems];
      const rep = repeatProblem(r, opts);
      const repeatOk = !!rep && confirmed.has(r.orderId.toLowerCase());
      if (rep && !repeatOk) problems.push(rep);
      if (problems.length) { results.push({ index: r.index, ok: false, skipped: true, error: problems.join(' ') }); continue; }
      const spec = { ...specFor(r, opts), confirmRepeat: repeatOk };
      const own = rowProblems(await modeB.preview(spec));
      if (own.length) { results.push({ index: r.index, ok: false, skipped: true, error: own.join(' ') }); continue; }
      try {
        const made = await modeB.create(spec);
        results.push({ index: r.index, ok: true, shipmentId: made.shipmentId, outputPath: made.outputPath, kept: made.kept,
          stamp: made.stamp, trackingNumber: made.trackingNumber, upgraded: made.upgraded });
      } catch (e) {
        stopped = String(e && e.message ? e.message : e);
        results.push({ index: r.index, ok: false, error: stopped });
      }
    }
    const made = results.filter(x => x.ok);
    let mergedPath = null, mergeError = null;
    if (made.length) {
      try { mergedPath = await merge(made.map(x => x.outputPath), opts.mergedName); }
      catch (e) { mergeError = String(e && e.message ? e.message : e); console.error('[bulk] merged file failed', e); }
    }
    return { results, made: made.length, failed: results.filter(x => !x.ok && !x.skipped).length,
      skipped: results.filter(x => x.skipped).length, stopped, mergedPath, mergeError };
  }

  /** One print file with every envelope just made, checked like output:write (only used stamps). */
  async function merge(paths, name) {
    const out = await pdflib.PDFDocument.create();
    for (const p of paths) {
      const src = await pdflib.PDFDocument.load(fs.readFileSync(p), { updateMetadata: false });
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    }
    const bytes = await out.save();
    await checkPrintFile(bytes);
    const when = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    // A word character first: no hidden file such as "..pdf" (audit N40).
    return output.write(name && /^\w[\w .-]{0,79}\.pdf$/i.test(name) ? name : `batch-${when}-${paths.length}.pdf`, bytes);
  }

  return { preview, create };
}

module.exports = { MAX_ROWS, MAX_INPUT_BYTES, parse, decode, detectDelimiter, splitRows, checkRow, createBulk };
