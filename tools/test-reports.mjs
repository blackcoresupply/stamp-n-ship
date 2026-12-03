// Reports summary and the shipment CSV export (audit P2): totals by product, country and month
// over a date range, and a CSV that spreadsheet apps open safely. Throwaway folders only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const reports = require('../electron/reports.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-reports-'));
db.init(TMP);
const raw = db.raw();
db.importSheet({ filename: 'r.pdf', storedPath: '/x/r.pdf', sha256: 'sha-r', pageCount: 1,
  stamps: Array.from({ length: 6 }, (_, i) => ({ pageIndex: 0, cellIndex: i, x: 0, y: 0, w: 1, h: 1,
    code: `9900077700000${i}X`, productId: i < 4 ? 'FR-LVS-20' : 'INT-LS-20', cropVerified: true })) });
const ship = (o, product, at) => {
  const st = db.reserveStamp(product);
  const id = db.commitShipment({ marketplace: 'Cardmarket', order_id: null, recipient_name: 'x', recipient_address: '',
    dest_country: 'FRANCE', dest_country_code: 'FR', scope: 'domestic', tracked: 1, tracking_number: st.code,
    product_id: product, postage_cents: st.price_cents, source_pdf: null, source_page: null, output_pdf: null, ...o }, [st.id]);
  raw.prepare('UPDATE shipments SET created_at=? WHERE id=?').run(at, id);
  return { id, st };
};
const a = ship({ order_id: '1001', recipient_name: '=HYPERLINK("http://evil.example","click")', recipient_address: '1 Rue A\n75001 Paris' }, 'FR-LVS-20', '2026-10-05T10:00:00.000Z');
ship({ order_id: '1002, extra', recipient_name: '+33 call me' }, 'FR-LVS-20', '2026-11-02T10:00:00.000Z');
ship({ order_id: '-5', recipient_name: '@SUM(A1)', dest_country: 'GERMANY', dest_country_code: 'DE', scope: 'international' }, 'INT-LS-20', '2026-11-20T10:00:00.000Z');
const c = ship({ order_id: '1004', recipient_name: 'Cancelled' }, 'FR-LVS-20', '2026-11-21T10:00:00.000Z');
raw.prepare("UPDATE shipments SET status='cancelled' WHERE id=?").run(c.id);

const all = reports.summary(raw, {});
check('summary: envelopes and stamps, cancelled left out', all.envelopes === 3 && all.stampsUsed === 3 && all.cancelled === 1, JSON.stringify(all));
const priceLVS = db.listProducts().find(p => p.id === 'FR-LVS-20').price_cents;
const priceINT = db.listProducts().find(p => p.id === 'INT-LS-20').price_cents;
check('summary: postage spent', all.postageCents === 2 * priceLVS + priceINT, `${all.postageCents}`);
check('summary: stamps by product', all.byProduct.find(r => r.productId === 'FR-LVS-20').stamps === 2
  && all.byProduct.find(r => r.productId === 'INT-LS-20').stamps === 1);
check('summary: by destination country', all.byCountry.find(r => r.countryCode === 'FR').envelopes === 2
  && all.byCountry.find(r => r.countryCode === 'DE').envelopes === 1);
check('summary: by month', all.byMonth.length === 2 && all.byMonth[0].month === '2026-10' && all.byMonth[1].envelopes === 2
  && all.byMonth[1].postageCents === priceLVS + priceINT, JSON.stringify(all.byMonth));
const nov = reports.summary(raw, { from: '2026-11-01', to: '2026-11-30' });
check('summary: a date range counts only its own days (end day included)', nov.envelopes === 2 && nov.cancelled === 1);
check('summary: a single day', reports.summary(raw, { from: '2026-10-05', to: '2026-10-05' }).envelopes === 1);
const bad = (o) => { try { reports.summary(raw, o); return null; } catch (e) { return e.message; } };
check('summary: bad dates are refused with a sentence', /must look like/.test(bad({ from: '05/10/2026' }) || '')
  && /after the end/.test(bad({ from: '2026-12-01', to: '2026-11-01' }) || '') && /must look like/.test(bad({ to: '2026-02-30x' }) || ''));

const { csv, rows } = reports.shipmentsCsv(raw, {});
const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
check('CSV: a header and one row per shipment (cancelled included, marked)', rows === 4 && lines.length === 5 && csv.includes('"cancelled"'));
check('CSV: every field is quoted', lines.every(l => /^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/.test(l)));
check('CSV: a formula in a name is neutralised', csv.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`));
check('CSV: + - @ starts are neutralised too', csv.includes(`"'+33 call me"`) && csv.includes(`"'-5"`) && csv.includes(`"'@SUM(A1)"`));
check('CSV: a comma in an order id stays in its cell', csv.includes('"1002, extra"'));
check('CSV: a multi-line address stays on one line', csv.includes('"1 Rue A, 75001 Paris"'));
check('CSV: no SD numbers unless asked', !csv.includes(a.st.code) && !/Tracking number/.test(csv));
const withCodes = reports.shipmentsCsv(raw, { includeCodes: true }).csv;
check('CSV: SD numbers when asked', withCodes.includes(a.st.code) && /Tracking number/.test(withCodes));
check('CSV: prices in euros with two decimals', csv.includes(`"${(priceLVS / 100).toFixed(2)}"`));
check('CSV: the date range applies', reports.shipmentsCsv(raw, { from: '2026-11-01' }).rows === 3);
check('CSV: starts with a UTF-8 BOM for Excel', csv.startsWith('﻿'));

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
