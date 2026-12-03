// Shipments: the log of every printed envelope, with tracking, arrival and cancel.
import { $, $$, esc, shortDate, money, toast, fatal, plural, registerView, debounce, openModal, closeModal, card } from './core.js';

const shipFilter = () => ({
  q: $('#shipSearch').value.trim() || undefined,
  country: $('#shipCountry').value || undefined,
  arrived: $('#shipArrived').value || undefined,
  limit: 1000,
});
const filtering = () => { const f = shipFilter(); return !!(f.q || f.country || f.arrived); };
const currentShipments = () => api.shipments(shipFilter());

async function renderShipments() {
  const rows = await currentShipments();
  const sel = $('#shipCountry');
  if (sel.options.length <= 1) {
    const all = await api.shipments({ limit: 2000 });
    const codes = [...new Set(all.map(r => r.dest_country_code).filter(Boolean))].sort();
    sel.innerHTML = '<option value="">All countries</option>' + codes.map(c => `<option>${c}</option>`).join('');
  }
  $('#shipCount').textContent = plural(rows.length, 'shipment');
  $('#shipTable').innerHTML = rows.length ? `<thead><tr><th>Sent</th><th class="c-order">Order</th><th>Recipient</th><th>Dest</th>
      <th class="num">Postage</th><th>Tracking</th><th>Arrived</th><th></th></tr></thead><tbody>${rows.map(r => `
      <tr class="${r.status === 'cancelled' ? 'cancelled' : ''}">
      <td class="muted date nowrap">${shortDate(r.created_at)}<div class="muted mono">#${r.id}</div></td>
      <td class="mono c-order">${esc(r.order_id || '')}</td>
      <td>${esc(r.recipient_name || '')}<div class="muted mono ord">${esc(r.order_id || '')}</div><div class="muted">${esc((r.recipient_address || '').split('\n').pop())}</div></td>
      <td>${esc(r.dest_country_code || '')}</td><td class="num">${money(r.postage_cents)}</td>
      <td class="mono nowrap">${r.tracking_number
          ? `${esc(r.tracking_number)} <button class="tiny ghost" data-cp="${esc(r.tracking_number)}">Copy</button>`
          : `<input data-track="${r.id}" placeholder="Add" style="width:140px;height:28px" aria-label="Tracking number">`}</td>
      <td><label class="arrived"><input type="checkbox" data-arrived="${r.id}" ${r.arrived_at ? 'checked' : ''} aria-label="Arrived">
        <span>${r.status === 'cancelled' ? '<span class="tag warn">cancelled</span>'
          : r.arrived_at ? esc(new Date(r.arrived_at).toLocaleDateString()) : '<span class="tag dim">in transit</span>'}</span></label></td>
      <td class="nowrap num">${r.output_pdf ? `<button class="tiny" data-pdf="${esc(r.output_pdf)}">PDF</button>` : ''}
        <button class="tiny ghost" data-cancel="${r.id}" data-to="${r.status === 'cancelled' ? 'printed' : 'cancelled'}"
          title="${r.status === 'cancelled' ? 'Mark as sent again' : 'Order cancelled or envelope never posted. The stamp stays used.'}">
          ${r.status === 'cancelled' ? 'Un-cancel' : 'Cancel'}</button></td></tr>`).join('')}</tbody>`
    : filtering()
      ? '<tbody><tr><td><div class="empty"><h3>No shipments match</h3><p class="muted">Nothing fits this search and these filters.</p><button class="small" id="shipClear">Clear search and filters</button></div></td></tr></tbody>'
      : '<tbody><tr><td><div class="empty"><h3>No shipments yet</h3><p class="muted">Printed envelopes are logged here with their tracking numbers.</p></div></td></tr></tbody>';
  const clr = $('#shipClear');
  if (clr) clr.onclick = () => { $('#shipSearch').value = ''; $('#shipCountry').value = ''; $('#shipArrived').value = ''; renderShipments(); };

  $$('[data-arrived]').forEach(cb => { cb.onchange = async () => {
    const id = Number(cb.dataset.arrived);
    try {
      await api.setArrived(id, cb.checked);
      toast(cb.checked ? `Shipment #${id} marked as arrived.` : `Shipment #${id} back to in transit.`);
      renderShipments();
    } catch (e) { cb.checked = !cb.checked; fatal('Could not save', e); }
  }; });
  $$('[data-cp]').forEach(b => { b.onclick = async () => { await api.copy(b.dataset.cp); toast('Tracking number copied.'); }; });
  $$('[data-cancel]').forEach(b => { b.onclick = async () => {
    if (b.dataset.to === 'cancelled' && b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Cancel?'; return; }
    await api.updateShipment(Number(b.dataset.cancel), { status: b.dataset.to });
    toast(b.dataset.to === 'cancelled' ? 'Shipment marked cancelled. Its stamp stays used.' : 'Shipment back to sent.');
    renderShipments();
  }; });
  // Scoped to the table: the shared tools panel also carries a data-open attribute.
  $$('#shipTable [data-pdf]').forEach(b => { b.onclick = () => api.openOutput(b.dataset.pdf).catch(e => toast(e.message, true)); });
  $$('[data-track]').forEach(i => { i.onchange = async () => {
    await api.updateShipment(Number(i.dataset.track), { tracking_number: i.value.trim() });
    toast('Tracking number saved.'); renderShipments();
  }; });
}

export function wireShipments() {
  registerView('shipments', renderShipments);
  $('#shipSearch').oninput = debounce(renderShipments, 250);
  $('#shipCountry').onchange = renderShipments;
  $('#shipArrived').onchange = renderShipments;
  $('#btnCopyTracking').onclick = async () => {
    const rows = await currentShipments();
    const txt = rows.filter(r => r.tracking_number).map(r => `${defuse(r.order_id).replace(/[\t\r\n]/g, ' ')}\t${defuse(r.tracking_number)}`).join('\n');
    if (!txt) return toast('No tracking numbers in this view.', true);
    await api.copy(txt); toast('Order IDs and tracking numbers copied.');
  };
  $('#btnExportTracking').onclick = () => exportShipments({});
}

/**
 * Export shipments to CSV through main (api.reports.exportCsv: it asks where to save, quotes every field and
 * defuses formulas). `range` is { from, to } as YYYY-MM-DD. Tracking and stamp codes only on request.
 */
export function exportShipments(range = {}) {
  return new Promise(resolve => {
    openModal(card('Export shipments', range.from ? `From ${esc(range.from)}` : 'All shipments',
      `<p>A CSV file with one line per envelope: date, order, recipient, country, postage. Cancelled envelopes are marked.</p>
       <label class="check" style="margin-top:16px"><input type="checkbox" id="csvCodes"><span>Include tracking numbers and stamp codes</span></label>`,
      '<button class="quiet" id="csvCancel" data-esc>Cancel</button><span class="spacer"></span><button class="primary" id="csvGo">Choose where to save</button>'));
    $('#csvCancel').onclick = () => { closeModal(); resolve(null); };
    $('#csvGo').onclick = async () => {
      const includeCodes = $('#csvCodes').checked;
      closeModal();
      try {
        const r = await api.reports.exportCsv({ ...range, includeCodes });
        if (r) toast(`${plural(r.rows, 'shipment')} written to ${r.path.split(/[\\/]/).pop()}.`);
        resolve(r);
      } catch (e) { toast(e.message, true); resolve(null); }
    };
  });
}

/** A spreadsheet runs a cell that starts with = + - @, tab or CR as a formula (audit P2). Prefix ' to stop it. */
export const defuse = (v) => { const t = String(v ?? ''); return /^[=+\-@\t\r]/.test(t) ? "'" + t : t; };
