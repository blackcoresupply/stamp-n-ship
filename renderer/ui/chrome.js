// The frame around every screen: side rail stock meter, banner, footer, legal documents, first-launch terms.
import { $, $$, S, esc, plural, toast, show, card, openModal, closeModal, reduceMotion } from './core.js';
import { xapi } from './backend.js';
import { mountMoreTools } from './moretools.js';
import { loadSheets, sheetsToDiscard, acknowledgeDiscarded } from './sheets.js';
import { termsHtml, privacyHtml, licencesHtml, wireLicences, HOLDER, PRIVACY_VERSION } from './legal.js';

/* ---------- rail: stock meter and queue count ---------- */
export async function refreshStock() {
  const sum = await api.stampSummary();
  const available = sum.reduce((n, r) => n + (r.available || 0), 0);
  const reserved = sum.reduce((n, r) => n + (r.reserved || 0), 0);
  const total = sum.reduce((n, r) => n + (r.total || 0) - (r.used || 0), 0);
  $('#stockPill').textContent = `${plural(available, 'stamp')} available` + (reserved ? `, ${reserved} reserved` : '');
  $('#stockBar').style.setProperty('--v', total ? Math.max(0.02, available / total) : 0);
  const low = Number(S.settings.low_stock_threshold || 5);
  $('#stock .meter').classList.toggle('low', available <= low);
  return sum;
}

export function updateQueueCount() {
  const open = S.queue.filter(r => r.status !== 'done').length;
  $('#queueCount').textContent = open ? String(open) : '';
}

/* ---------- banner: what blocks shipping right now ---------- */
export async function refreshBanner() {
  const b = $('#banner');
  const sum = await refreshStock();
  updateQueueCount();
  const set = (html, action, label) => {
    const was = b.dataset.html;
    b.dataset.html = html;
    b.className = 'banner' + (was !== html && !reduceMotion() ? ' pop' : '');
    b.innerHTML = `${html}<span class="spacer"></span>${label ? `<button id="bAct" class="small">${label}</button>` : ''}`;
    if (label) $('#bAct').onclick = action;
  };
  if (!S.addresses.length && !S.settings.sender_name && !S.settings.sender_postcode) {
    return set(`<span class="label">First</span><span>Add your return address, so it is never mistaken for the customer's.</span>`,
      () => { show('addresses'); document.dispatchEvent(new CustomEvent('sns:add-address')); }, 'Add return address');
  }
  await loadSheets().catch(e => console.error('sheets', e));
  const discard = sheetsToDiscard();
  if (discard.length) {
    const names = discard.map(s => `<span class="mono">${esc(s.filename)}</span>`).join(', ');
    return set(`<span class="label">Used up</span><span>Every stamp on ${names} is used. Delete or discard that La Poste file and any printouts of it.</span>`,
      async () => { await acknowledgeDiscarded(discard.map(s => s.id)); refreshBanner(); }, 'Done');
  }
  const importNow = async () => { show('inventory'); document.dispatchEvent(new CustomEvent('sns:import')); };
  if (!sum.length) return set('<span class="label">Stock</span><span>No postage yet. Import a La Poste stamp sheet, or drop its PDF anywhere in this window.</span>', importNow, 'Import stamps');
  const available = sum.reduce((n, r) => n + (r.available || 0), 0);
  if (!available) return set('<span class="label">Stock</span><span>Every stamp is used. Import another sheet to keep shipping.</span>', importNow, 'Import stamps');
  const low = Number(S.settings.low_stock_threshold || 5);
  const lowRows = sum.filter(r => r.total > 0 && (r.available || 0) <= low);
  if (lowRows.length) {
    return set(`<span class="label">Low</span><span>${lowRows.map(r => `${esc(r.label)}: ${r.available || 0} left`).join(', ')}</span>`);
  }
  b.className = 'banner hidden'; b.dataset.html = '';
}

/* ---------- legal documents ---------- */
const DOCS = {
  terms: { title: 'Terms of use', sub: () => 'Conditions d’utilisation', body: () => termsHtml(S.termsVersion) },
  privacy: { title: 'Privacy', sub: () => 'Your stamps, addresses and shipments stay on this computer',
    body: async () => privacyHtml(PRIVACY_VERSION, (await api.paths().catch(() => ({}))).data) },
  licences: { title: 'Licences', sub: () => `Stamp’n’ship is free software under the MIT licence, copyright ${HOLDER}`, body: licencesHtml, after: wireLicences },
};

/** Open Terms, Privacy or Licences. `onClose` runs when it is closed in any way (Close, Escape, backdrop). */
export async function openDoc(kind, { onClose } = {}) {
  const d = DOCS[kind];
  if (!d) return;
  const body = await d.body();
  const m = openModal(card(d.title, esc(d.sub()), body, '<span class="spacer"></span><button class="primary" id="docClose">Close</button>', 'wide'));
  const close = () => { closeModal(); if (onClose) onClose(); };
  $('#docClose').onclick = close;
  if (d.after) d.after(m);
  m.onclick = (e) => { if (e.target === m) close(); };
}

export function openSite() {
  xapi.site.open('home').catch(e => toast(e.message, true));
}

/* ---------- first launch ---------- */
/**
 * Shows the Terms screen until the current version is accepted. In a scripted test run it shows the
 * screen but does not hold up the app (the test checks a fresh install has accepted nothing, then
 * presses the button itself).
 */
export async function termsGate({ wait = true } = {}) {
  const st = await xapi.terms.status();
  S.termsVersion = st.currentVersion;
  const accepted = st.accepted ?? (!!st.acceptedVersion && st.acceptedVersion === st.currentVersion);
  if (accepted) return;
  const t = $('#terms');
  $('#termsVersion').textContent = `· terms ${esc(st.currentVersion)}`;
  $('#termsText').innerHTML = termsHtml(st.currentVersion);
  $('#termsQuit').onclick = () => window.close();
  t.classList.remove('hidden');
  const done = new Promise(resolve => {
    $('#termsAccept').onclick = async () => {
      await xapi.terms.accept(st.currentVersion);
      if (reduceMotion()) { t.classList.add('hidden'); return resolve(); }
      t.classList.add('out');
      setTimeout(() => { t.classList.add('hidden'); t.classList.remove('out'); resolve(); }, 220);
    };
    setTimeout(() => $('#termsAccept').focus(), 50);
  });
  if (wait) await done;
}

/* ---------- keyboard ---------- */
const VIEWS = ['dashboard', 'new', 'inventory', 'shipments', 'addresses', 'reports', 'updates', 'settings'];
const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
export const SHORTCUTS = [
  [`${mod} 1 to 8`, 'Go to Dashboard, New shipment, Stamp inventory, Shipments, Return addresses, Reports, Updates, Settings'],
  ['?', 'Show these shortcuts'],
  ['Esc', 'Close a dialog'],
  ['↑ ↓', 'New shipment: move through the queue'],
  ['Delete', 'New shipment: remove the selected envelope'],
  [`${mod} Enter`, 'New shipment: print every ready envelope'],
  ['← → ↑ ↓', 'Preview: move the focused stamp 1 mm (Shift: 5 mm)'],
  ['← →', 'Switch between Cardmarket envelopes and Create an envelope'],
];

export function openShortcuts() {
  openModal(card('Keyboard shortcuts', 'Everything works without a mouse',
    `<table class="keys"><tbody>${SHORTCUTS.map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join('')}</tbody></table>`,
    '<span class="spacer"></span><button class="primary" id="keysClose" data-esc>Close</button>'));
  $('#keysClose').onclick = closeModal;
}

function typing() {
  const a = document.activeElement;
  return a && (/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) || a.isContentEditable);
}

function onGlobalKey(e) {
  if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) {
    const esc = $('#modal [data-esc]') || $('#modal #docClose');
    if (esc) { e.preventDefault(); esc.click(); }
    return;
  }
  if (!$('#terms').classList.contains('hidden') || !$('#firstrun').classList.contains('hidden')) return;
  if ((e.metaKey || e.ctrlKey) && /^[1-8]$/.test(e.key)) { e.preventDefault(); show(VIEWS[Number(e.key) - 1]); return; }
  if (e.key === '?' && !typing() && $('#modal').classList.contains('hidden')) { e.preventDefault(); openShortcuts(); }
}

/* ---------- wiring ---------- */
export function wireChrome() {
  $$('#nav button').forEach(b => { b.onclick = () => show(b.dataset.view); });
  $('#logoHome').onclick = () => show('dashboard');
  $('#footSite').onclick = openSite;
  mountMoreTools($('#moreTools'));
  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-doc]');
    if (d) openDoc(d.dataset.doc);
  });
  document.addEventListener('keydown', onGlobalKey);
  window.addEventListener('resize', () => document.dispatchEvent(new CustomEvent('sns:resize')));
}
