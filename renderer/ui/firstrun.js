// First run, after the Terms: 1. your return address (saved to the address book), 2. import your first
// stamp sheet. Every step can be skipped; "Skip setup" ends it. Shown once (setting first_run_done).
import { $, S, esc, show, countryOptions, reduceMotion } from './core.js';
import { xapi } from './backend.js';

const DONE_SETTING = 'first_run_done';

/** Due on a fresh install: not done before, no return address and no stamps yet. */
export async function firstRunDue() {
  if (S.settings[DONE_SETTING] === '1') return false;
  if (S.addresses.length || S.settings.sender_name) return false;
  const sum = await api.stampSummary();
  return !sum.some(r => (r.total || 0) > 0);
}

const steps = (n) => `<ol class="fr-steps" aria-label="Setup progress">
  ${['Terms', 'Return address', 'First stamps'].map((t, i) => `<li class="${i < n ? 'done' : i === n ? 'now' : ''}"
    ${i === n ? 'aria-current="step"' : ''}><span class="dot" aria-hidden="true"></span>${t}</li>`).join('')}</ol>`;

const MARK = `<svg class="mark big" viewBox="0 0 512 512" aria-hidden="true"><rect class="env" width="512" height="512" mask="url(#mkEnv)"/>
  <g class="stamp"><rect width="512" height="512" mask="url(#mkStamp)"/></g></svg>`;

function addressStep(el, next, finish) {
  el.innerHTML = `<div class="terms-card fr-card">${MARK}${steps(1)}
    <h1 id="frTitle">Your return address</h1>
    <p class="lead">It goes on envelopes you create here, and it is how the app tells your address from the customer’s on Cardmarket envelopes. Type it as it prints there.</p>
    <div class="fr-form">
      <label class="field"><span>Name</span><input id="fr_name" autocomplete="name" placeholder="As printed on the envelope"></label>
      <label class="field"><span>Address</span><input id="fr_line1" autocomplete="address-line1" placeholder="Street and number"></label>
      <label class="field"><span class="sr">Address line 2</span><input id="fr_line2" autocomplete="address-line2" placeholder="Building, floor (optional)"></label>
      <div class="row3"><label class="field"><span>Postcode</span><input id="fr_postcode" autocomplete="postal-code"></label>
        <label class="field"><span>City</span><input id="fr_city" autocomplete="address-level2"></label>
        <label class="field"><span>Country</span><select id="fr_country_code">${countryOptions('FR')}</select></label></div>
      <div id="frMsg" role="alert"></div>
    </div>
    <div class="terms-foot"><button class="quiet" id="frSkipAll">Skip setup</button><span class="spacer"></span>
      <button id="frSkip">Skip this step</button><button class="primary" id="frSave">Save and continue</button></div></div>`;
  setTimeout(() => $('#fr_name').focus(), 50);
  $('#frSkipAll').onclick = () => finish();
  $('#frSkip').onclick = next;
  $('#frSave').onclick = async () => {
    const row = { label: 'Main', is_default: true };
    for (const k of ['name', 'line1', 'line2', 'postcode', 'city', 'country_code']) row[k] = $('#fr_' + k).value.trim();
    if (!row.name || !row.postcode) { $('#frMsg').innerHTML = '<div class="msg bad">Add at least your name and postcode.</div>'; return; }
    try {
      $('#frSave').disabled = true;
      await xapi.addresses.save(row);
      S.addresses = await xapi.addresses.list();
      S.settings = await api.settings();
      next();
    } catch (e) { $('#frSave').disabled = false; $('#frMsg').innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; }
  };
}

function stampsStep(el, finish) {
  el.innerHTML = `<div class="terms-card fr-card">${MARK}${steps(2)}
    <h1 id="frTitle">Import your first stamp sheet</h1>
    <p class="lead">Buy your stamps online as usual and download the stamp sheet PDF. The app reads every stamp on it, checks it, and adds it to your inventory. Each stamp prints once.</p>
    <div class="msg info"><b>One computer.</b> Keep your stamps on one computer. Don’t import the same sheet on another computer: the app can’t see what another computer printed.</div>
    <div class="fr-drop"><svg viewBox="0 0 120 80" aria-hidden="true"><rect x="6" y="6" width="108" height="68" rx="6" class="sheet"/>
      ${[0, 1, 2].map(r => [0, 1, 2, 3].map(c => `<rect x="${14 + c * 25}" y="${14 + r * 19}" width="20" height="14" rx="2" class="cell"/>`).join('')).join('')}</svg>
      <span>You can also drop the PDF anywhere in the window later.</span></div>
    <div class="terms-foot"><span class="spacer"></span><button id="frLater">Later</button>
      <button class="primary" id="frImport">Choose the sheet PDF</button></div></div>`;
  setTimeout(() => $('#frImport').focus(), 50);
  $('#frLater').onclick = () => finish();
  $('#frImport').onclick = () => finish(() => { show('inventory'); document.dispatchEvent(new CustomEvent('sns:import')); });
}

/** Runs the flow; resolves when it is finished or skipped. */
export function runFirstRun() {
  const el = $('#firstrun');
  el.classList.remove('hidden');
  return new Promise(resolve => {
    const finish = async (then) => {
      S.settings = await api.setSettings({ [DONE_SETTING]: '1' });
      const close = () => { el.classList.add('hidden'); el.classList.remove('out'); el.innerHTML = ''; resolve(); if (then) then(); };
      if (reduceMotion()) return close();
      el.classList.add('out'); setTimeout(close, 220);
    };
    addressStep(el, () => stampsStep(el, finish), finish);
  });
}
