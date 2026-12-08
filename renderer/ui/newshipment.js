// New shipment: the A / B choice. Two cards until a mode is picked, then a segmented control in the header.
import { $, $$, S, registerView, reduceMotion } from './core.js';
import { renderQueue, reselect } from './shipment-a.js';
import { renderEnvelopeForm } from './shipment-b.js';
import { renderBulk } from './bulk.js';

export function setMode(m) {
  S.mode = m;
  const picked = m === 'a' || m === 'b';
  $('#modes').classList.toggle('hidden', picked);
  $('#modeSeg').classList.toggle('hidden', !picked);
  $('#paneA').classList.toggle('hidden', m !== 'a');
  $('#paneB').classList.toggle('hidden', m !== 'b');
  $$('#modeSeg button').forEach((b, i) => {
    const on = b.dataset.mode === m;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on) $('#modeSeg').style.setProperty('--i', i);
  });
  $('#newLead').textContent = m === 'a' ? 'Drop Cardmarket envelopes. Each gets a stamp from your inventory, then prints.'
    : m === 'b' ? 'Make an envelope from scratch: size, recipient, return address, postage.'
    : 'Stamp Cardmarket envelopes, or make an envelope here.';
  if (m === 'a') { renderQueue(); reselect(); }
  if (m === 'b') setWhich(S.bWhich || 'one');
}

/** Mode B: one envelope from the form, or many from a list (v0.4.1). */
export function setWhich(w) {
  S.bWhich = w;
  $('#bOne').classList.toggle('hidden', w !== 'one');
  $('#bMany').classList.toggle('hidden', w !== 'many');
  $$('#bWhich button').forEach((b, i) => {
    const on = b.dataset.which === w;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on) $('#bWhich').style.setProperty('--i', i);
  });
  $('#newLead').textContent = w === 'many'
    ? 'Paste a list or import a CSV file. Fix what needs it, then make them all in one go.'
    : 'Make an envelope from scratch: size, recipient, return address, postage.';
  if (w === 'many') renderBulk(); else renderEnvelopeForm();
}

function renderNew() {
  if (!S.mode) {
    const modes = $('#modes');
    if (!reduceMotion()) { modes.classList.remove('play'); void modes.offsetWidth; modes.classList.add('play'); }
  }
  setMode(S.mode);
}

export function wireNewShipment() {
  registerView('new', renderNew);
  $$('#modes .mode').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
  $$('#modeSeg button').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
  $$('#bWhich button').forEach(b => { b.onclick = () => setWhich(b.dataset.which); });
  $('#bWhich').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setWhich(S.bWhich === 'many' ? 'one' : 'many');
    $(`#bWhich button[data-which="${S.bWhich}"]`).focus();
  });
  $('#modeSeg').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setMode(S.mode === 'a' ? 'b' : 'a');
    $(`#modeSeg button[data-mode="${S.mode}"]`).focus();
  });
}
