// Dashboard: four stat tiles, stock bars, recent shipments.
import { shortDate } from './core.js';
import { $, S, esc, money, registerView, countUp, show } from './core.js';
import { refreshBanner } from './chrome.js';

let played = false;

async function renderDashboard() {
  refreshBanner();
  const d = await api.dashboard();
  const low = Number(S.settings.low_stock_threshold || 5);
  const tiles = [
    ['Shipped today', d.today, String, 'hero'],
    ['In transit', d.inTransit, String, ''],
    ['Stamps available', d.available, String, d.available === 0 ? 'warn' : ''],
    ['Postage today', d.spendToday || 0, (v) => money(Math.round(v)), ''],
  ];
  $('#stats').innerHTML = tiles.map(([l, , , cls], i) => `<div class="stat ${cls}"><div class="label">${l}</div><div class="n" data-i="${i}">0</div></div>`).join('');
  tiles.forEach(([, n, fmt], i) => {
    const el = $(`#stats .n[data-i="${i}"]`);
    if (played) el.textContent = fmt(n); else countUp(el, Number(n) || 0, fmt);
  });
  played = true;
  $('#statline').textContent = `${d.arrived} arrived · ${d.reserved} stamps reserved · ${money(d.spendAll)} postage all time`;
  $('#dashLead').textContent = d.today ? `${d.today} envelope${d.today === 1 ? '' : 's'} out today.` : 'Nothing shipped yet today.';

  $('#stockTable').innerHTML = d.stock.length ? `<div class="bars">${d.stock.map(r => {
    const avail = r.available || 0, live = (r.total || 0) - (r.used || 0);
    return `<div class="bar-row${avail <= low ? ' low' : ''}"><span class="nm">${esc(r.label)}</span>
      <span class="ct">${avail} of ${live} left</span>
      <div class="meter${avail <= low ? ' low' : ''}"><i style="--v:${live ? Math.max(0.01, avail / live) : 0}"></i></div></div>`;
  }).join('')}</div>`
    : '<div class="empty"><h3>No stamps yet</h3><p class="muted">Import a La Poste sheet to start.</p></div>';

  $('#recentTable').innerHTML = d.recent.length ? `<table class="grid"><thead><tr>
      <th>Date</th><th>Recipient</th><th>Dest</th><th>Status</th></tr></thead><tbody>
      ${d.recent.map(r => `<tr><td class="muted date nowrap">${shortDate(r.created_at)}</td>
        <td>${esc(r.recipient_name)}<div class="muted mono">${esc(r.tracking_number || '')}</div></td><td>${esc(r.dest_country_code || '')}</td>
        <td>${r.status === 'cancelled' ? '<span class="tag warn">cancelled</span>'
          : r.arrived_at ? '<span class="tag ok">arrived</span>' : '<span class="tag dim">in transit</span>'}</td>
        </tr>`).join('')}</tbody></table>`
    : '<div class="empty"><h3>Nothing shipped yet</h3><p class="muted">Printed envelopes show up here.</p></div>';
}

export function wireDashboard() {
  registerView('dashboard', renderDashboard);
  $('#dashNew').onclick = () => show('new');
  $('#dashImport').onclick = () => { show('inventory'); document.dispatchEvent(new CustomEvent('sns:import')); };
}
