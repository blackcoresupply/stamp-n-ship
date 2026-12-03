'use strict';
// Reports for the designer's Reports screen, and the shipment CSV export (audit P2), built in the
// main process from the database. Pure functions over a better-sqlite3 handle, so they can be
// tested without Electron; main adds the save dialog.
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** { fromIso, toIso } for created_at >= fromIso AND created_at < toIso. Dates are YYYY-MM-DD, inclusive. */
function range({ from, to } = {}) {
  const check = (d, name) => {
    if (d == null || d === '') return null;
    if (typeof d !== 'string' || !DATE.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) {
      throw new Error(`The ${name} date must look like 2026-12-31.`);
    }
    return d;
  };
  const f = check(from, 'start'), t = check(to, 'end');
  if (f && t && f > t) throw new Error('The start date is after the end date.');
  const next = t ? new Date(Date.parse(t + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) : null;
  return { fromIso: f ? `${f}T00:00:00` : '0000', toIso: next ? `${next}T00:00:00` : '9999' };
}

/**
 * Totals for shipments created between from and to (inclusive). Cancelled shipments are
 * counted apart and left out of the totals.
 * Returns { from, to, envelopes, cancelled, postageCents, stampsUsed,
 *           byProduct: [{ productId, label, stamps, postageCents }],
 *           byCountry: [{ countryCode, country, envelopes, postageCents }],
 *           byMonth:   [{ month, envelopes, stamps, postageCents }] }
 */
function summary(raw, opts = {}) {
  const { fromIso, toIso } = range(opts);
  const w = `created_at >= @fromIso AND created_at < @toIso`;
  const p = { fromIso, toIso };
  const live = `${w} AND status <> 'cancelled'`;
  const one = (sql) => raw.prepare(sql).get(p);
  const tot = one(`SELECT COUNT(*) n, COALESCE(SUM(postage_cents),0) c FROM shipments WHERE ${live}`);
  const cancelled = one(`SELECT COUNT(*) n FROM shipments WHERE ${w} AND status = 'cancelled'`).n;
  const stampsUsed = one(`SELECT COUNT(*) n FROM shipment_stamps ss JOIN shipments sh ON sh.id = ss.shipment_id
    WHERE sh.created_at >= @fromIso AND sh.created_at < @toIso AND sh.status <> 'cancelled'`).n;
  const byProduct = raw.prepare(
    `SELECT st.product_id productId, pr.label label, COUNT(*) stamps, COALESCE(SUM(pr.price_cents),0) postageCents
     FROM shipment_stamps ss JOIN shipments sh ON sh.id = ss.shipment_id
     JOIN stamps st ON st.id = ss.stamp_id LEFT JOIN products pr ON pr.id = st.product_id
     WHERE sh.created_at >= @fromIso AND sh.created_at < @toIso AND sh.status <> 'cancelled'
     GROUP BY st.product_id ORDER BY stamps DESC, st.product_id`).all(p);
  const byCountry = raw.prepare(
    `SELECT COALESCE(dest_country_code,'') countryCode, COALESCE(MAX(dest_country),'') country,
            COUNT(*) envelopes, COALESCE(SUM(postage_cents),0) postageCents
     FROM shipments WHERE ${live} GROUP BY COALESCE(dest_country_code,'') ORDER BY envelopes DESC, countryCode`).all(p);
  const byMonth = raw.prepare(
    `SELECT substr(sh.created_at,1,7) month, COUNT(DISTINCT sh.id) envelopes, COUNT(ss.stamp_id) stamps,
            (SELECT COALESCE(SUM(s2.postage_cents),0) FROM shipments s2
              WHERE substr(s2.created_at,1,7) = substr(sh.created_at,1,7)
                AND s2.created_at >= @fromIso AND s2.created_at < @toIso AND s2.status <> 'cancelled') postageCents
     FROM shipments sh LEFT JOIN shipment_stamps ss ON ss.shipment_id = sh.id
     WHERE sh.created_at >= @fromIso AND sh.created_at < @toIso AND sh.status <> 'cancelled'
     GROUP BY month ORDER BY month`).all(p);
  return { from: opts.from || null, to: opts.to || null, envelopes: tot.n, cancelled, postageCents: tot.c,
    stampsUsed, byProduct, byCountry, byMonth };
}

/**
 * A spreadsheet cell, safe to open in Excel or Numbers (audit P2): always quoted, quotes doubled,
 * and a value that starts like a formula (= + - @, tab, CR) gets a leading apostrophe.
 */
function cell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

const euros = (c) => (c == null ? '' : (c / 100).toFixed(2));

/**
 * The shipments between from and to as CSV text (UTF-8 with BOM, CRLF, header row).
 * SD numbers (tracking numbers and stamp codes) are left out unless includeCodes is true.
 * Returns { csv, rows }.
 */
function shipmentsCsv(raw, opts = {}) {
  const { fromIso, toIso } = range(opts);
  const rows = raw.prepare(
    `SELECT sh.*, pr.label product_label,
            (SELECT GROUP_CONCAT(st.code, ' ') FROM shipment_stamps ss JOIN stamps st ON st.id = ss.stamp_id
             WHERE ss.shipment_id = sh.id) codes,
            (SELECT COUNT(*) FROM shipment_stamps ss WHERE ss.shipment_id = sh.id) stamp_count
     FROM shipments sh LEFT JOIN products pr ON pr.id = sh.product_id
     WHERE sh.created_at >= @fromIso AND sh.created_at < @toIso ORDER BY sh.created_at, sh.id`).all({ fromIso, toIso });
  const head = ['Date', 'Order', 'Marketplace', 'Recipient', 'Address', 'Country', 'Country code', 'Postage',
    'Stamps', 'Postage (EUR)', 'Status', 'Arrived'];
  if (opts.includeCodes) head.push('Tracking number', 'Stamp SD numbers');
  const lines = [head.map(cell).join(',')];
  for (const r of rows) {
    const row = [r.created_at.slice(0, 10), r.order_id, r.marketplace, r.recipient_name,
      (r.recipient_address || '').replace(/\r?\n/g, ', '), r.dest_country, r.dest_country_code,
      r.product_label || r.product_id, r.stamp_count, euros(r.postage_cents), r.status,
      r.arrived_at ? r.arrived_at.slice(0, 10) : ''];
    if (opts.includeCodes) row.push(r.tracking_number, r.codes);
    lines.push(row.map(cell).join(','));
  }
  return { csv: '﻿' + lines.join('\r\n') + '\r\n', rows: rows.length };
}

module.exports = { summary, shipmentsCsv, cell, range };
