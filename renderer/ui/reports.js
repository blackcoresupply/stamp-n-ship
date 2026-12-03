// Reports: postage spent, envelopes per month, stamps by postage and by destination, CSV export.
// Figures come from main (api.reports.summary). Cancelled envelopes are counted apart, not in the totals.
import { $, $$, esc, money, plural, registerView, countUp, countryName } from './core.js';
import { exportShipments } from './shipments.js';

const RANGES = { month: 'This month', '12m': 'Last 12 months', year: 'This year', all: 'All time' };
let range = '12m';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** First day of the range as YYYY-MM-DD, or null for all time. */
export function rangeStart(r, now = new Date()) {
  if (r === 'month') return ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  if (r === 'year') return ymd(new Date(now.getFullYear(), 0, 1));
  if (r === '12m') return ymd(new Date(now.getFullYear(), now.getMonth() - 11, 1));
  return null;
}

/** Main's summary in the shape the screen draws. */
export function fromSummary(d) {
  return {
    totals: { envelopes: d.envelopes, postage_cents: d.postageCents, stamps: d.stampsUsed, cancelled: d.cancelled },
    byMonth: d.byMonth.map(m => ({ key: m.month, envelopes: m.envelopes, postage_cents: m.postageCents })),
    byProduct: d.byProduct.map(p => ({ key: p.productId, label: p.label || p.productId, envelopes: p.stamps, postage_cents: p.postageCents, unit: 'stamp' })),
    byDestination: d.byCountry.map(c => ({ key: c.countryCode, label: c.country || countryName(c.countryCode) || 'Unknown', envelopes: c.envelopes, postage_cents: c.postageCents })),
  };
}

async function loadSummary() {
  const from = rangeStart(range);
  return fromSummary(await api.reports.summary(from ? { from } : {}));
}

/** Every month in the range, empty ones included, so the chart has no gaps. */
function monthSeries(byMonth) {
  const have = new Map(byMonth.map(m => [m.key, m]));
  const first = range === 'all' ? (byMonth[0] && byMonth[0].key) : rangeStart(range).slice(0, 7);
  if (!first) return [];
  const out = [], now = new Date();
  let [y, m] = first.split('-').map(Number);
  while (y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth() + 1)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(have.get(key) || { key, envelopes: 0, postage_cents: 0 });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

const monthName = (key) => new Date(`${key}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short' });

function monthChart(series) {
  if (!series.length) return '';
  const max = Math.max(1, ...series.map(s => s.envelopes));
  // Drawn at the box's own width so the labels print at their real size, not scaled down.
  const W = Math.max(480, Math.round(($('#repMonths') && $('#repMonths').clientWidth) || 800)), H = 190, pad = 28, bw = (W - pad) / series.length;
  const bars = series.map((s, i) => {
    const h = Math.round((s.envelopes / max) * (H - 48));
    const x = pad + i * bw + bw * 0.18, w = bw * 0.64, y = H - 24 - h;
    return `<g class="bar" style="--i:${i}"><title>${esc(monthName(s.key))} ${s.key.slice(0, 4)}: ${plural(s.envelopes, 'envelope')}, ${money(s.postage_cents)}</title>
      <rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${Math.max(h, s.envelopes ? 2 : 0)}" rx="3"/>
      ${s.envelopes ? `<text x="${(x + w / 2).toFixed(1)}" y="${y - 6}" class="v">${s.envelopes}</text>` : ''}
      <text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" class="m">${esc(monthName(s.key))}</text></g>`;
  }).join('');
  return `<svg class="monthchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Envelopes per month">
    <line x1="${pad}" y1="${H - 24}" x2="${W}" y2="${H - 24}" class="axis"/>${bars}</svg>`;
}

function barList(rows, total) {
  if (!rows.length) return '<p class="muted">Nothing yet.</p>';
  return `<ul class="barlist">${rows.slice(0, 8).map((r, i) => `<li style="--i:${i}">
    <div class="row"><span>${esc(r.label)}</span><span class="muted">${plural(r.envelopes, r.unit || 'envelope')} · ${money(r.postage_cents)}</span></div>
    <div class="meter"><i style="--v:${total ? r.envelopes / total : 0}"></i></div></li>`).join('')}</ul>`;
}

async function renderReports() {
  $$('#repRange button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
  const d = await loadSummary();
  const t = d.totals;
  countUp($('#repPostage'), t.postage_cents, money);
  countUp($('#repEnvelopes'), t.envelopes);
  $('#repAvg').textContent = t.envelopes ? money(Math.round(t.postage_cents / t.envelopes)) : '–';
  countUp($('#repStamps'), t.stamps);
  $('#repCancelled').textContent = t.cancelled ? `${plural(t.cancelled, 'cancelled envelope')} not counted` : '';
  const empty = !t.envelopes;
  $('#repEmpty').classList.toggle('hidden', !empty);
  $('#repBody').classList.toggle('hidden', empty);
  if (empty) return;
  $('#repMonths').innerHTML = monthChart(monthSeries(d.byMonth));
  $('#repProducts').innerHTML = barList(d.byProduct, t.stamps);
  $('#repDest').innerHTML = barList(d.byDestination, t.envelopes);
}

export function wireReports() {
  registerView('reports', renderReports);
  $('#repRange').innerHTML = Object.entries(RANGES).map(([k, l]) => `<button class="small" data-range="${k}">${l}</button>`).join('');
  $$('#repRange button').forEach(b => { b.onclick = () => { range = b.dataset.range; renderReports(); }; });
  $('#repExport').onclick = () => exportShipments(rangeStart(range) ? { from: rangeStart(range) } : {});
}
