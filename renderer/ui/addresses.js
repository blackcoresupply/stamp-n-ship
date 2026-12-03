// Return addresses: a card per saved address, add / edit in a modal, one default.
import { $, $$, S, esc, toast, registerView, card, openModal, closeModal, countryOptions, countryName } from './core.js';
import { xapi } from './backend.js';
import { refreshBanner } from './chrome.js';

export async function loadAddresses() {
  S.addresses = await xapi.addresses.list();
  return S.addresses;
}
/** The Cardmarket parser reads the address list from settings: refresh them after every change. */
async function changed() {
  S.settings = await api.settings();
  await renderAddresses();
  refreshBanner();
}
const incomplete = (a) => !a.line1 || !a.city;

export const addressLines = (a) => [a.name, a.line1, a.line2, [a.postcode, a.city].filter(Boolean).join(' '),
  a.country_code && a.country_code !== 'FR' ? countryName(a.country_code) : ''].filter(Boolean);

async function renderAddresses() {
  await loadAddresses();
  const grid = $('#addrGrid');
  grid.innerHTML = (S.addresses.length ? '' : `<div class="addrcard emptycard"><h3>No return address yet</h3>
      <p class="muted">Add yours. It goes on envelopes you create here, and it is how the app tells your address from the customer’s on Cardmarket envelopes.</p></div>`)
    + S.addresses.map((a, i) => `
    <div class="addrcard${a.is_default ? ' def' : ''}" style="--i:${i}">
      <div class="top"><span class="label">${esc(a.label || 'Address')}</span><span class="spacer"></span>
        ${incomplete(a) ? '<span class="tag warn">Incomplete</span>' : ''}${a.is_default ? '<span class="tag blue">Default</span>' : ''}</div>
      ${addressLines(a).map((l, i) => `<div class="${i === 0 ? 'nm' : ''}">${esc(l)}</div>`).join('')}
      ${incomplete(a) ? '<div class="muted small" style="margin-top:8px">Add the street and city to use it on envelopes you create here.</div>' : ''}
      <div class="acts">
        <button class="small${incomplete(a) ? ' primary' : ''}" data-edit="${a.id}">${incomplete(a) ? 'Complete' : 'Edit'}</button>
        ${a.is_default ? '' : `<button class="small" data-def="${a.id}">Make default</button>`}
        <span class="spacer"></span>
        <button class="small quiet" data-del="${a.id}">Delete</button>
      </div>
    </div>`).join('') + '<button class="addrcard add" id="addrNew"><span class="plus">+</span>Add address</button>';
  $('#addrNew').onclick = () => editAddress(null);
  $$('[data-edit]').forEach(b => { b.onclick = () => editAddress(S.addresses.find(a => a.id === Number(b.dataset.edit))); });
  $$('[data-def]').forEach(b => { b.onclick = async () => {
    await xapi.addresses.setDefault(Number(b.dataset.def));
    toast('Default return address changed.'); await changed();
  }; });
  $$('[data-del]').forEach(b => { b.onclick = async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Delete?'; return; }
    await xapi.addresses.remove(Number(b.dataset.del));
    toast('Address deleted.'); await changed();
  }; });
}

const FIELDS = [
  ['label', 'Label', 'Shop, Home'], ['name', 'Name', 'As printed on the envelope'],
  ['line1', 'Address', 'Street and number'], ['line2', 'Address line 2', 'Optional'],
];

function editAddress(a) {
  const v = a || { country_code: 'FR' };
  const body = `${FIELDS.map(([k, l, ph]) => `<label class="field"><span>${l}</span><input id="ad_${k}" value="${esc(v[k] || '')}" placeholder="${ph}"></label>`).join('')}
    <div class="row2">
      <label class="field"><span>Postcode</span><input id="ad_postcode" value="${esc(v.postcode || '')}"></label>
      <label class="field"><span>City</span><input id="ad_city" value="${esc(v.city || '')}"></label>
    </div>
    <label class="field"><span>Country</span><select id="ad_country_code">${countryOptions(v.country_code || 'FR')}</select></label>
    <label class="check"><input type="checkbox" id="ad_is_default" ${v.is_default || !S.addresses.length ? 'checked' : ''}><span>Use as default</span></label>
    <p class="muted small" style="margin-top:16px">Type the name and postcode exactly as they print on your Cardmarket envelopes, so the app tells your block from the customer's.</p>
    <div id="adMsg"></div>`;
  openModal(card(a ? 'Edit return address' : 'Add return address', '', body,
    `<button class="quiet" id="adCancel">Cancel</button><span class="spacer"></span><button class="primary" id="adSave">Save</button>`));
  $('#adCancel').onclick = closeModal;
  $('#adSave').onclick = async () => {
    const row = { ...(a ? { id: a.id } : {}) };
    for (const k of ['label', 'name', 'line1', 'line2', 'postcode', 'city', 'country_code']) row[k] = $('#ad_' + k).value.trim();
    row.is_default = $('#ad_is_default').checked;
    try {
      await xapi.addresses.save(row);
      closeModal(); toast(a ? 'Address saved.' : 'Address added.');
      await changed();
    } catch (e) { $('#adMsg').innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; }
  };
}

export function wireAddresses() {
  registerView('addresses', renderAddresses);
  $('#btnAddAddress').onclick = () => editAddress(null);
  document.addEventListener('sns:add-address', () => editAddress(null));
}
