// Updates: what's new, current against latest version, a badge in the rail when a newer one is out, the
// download button, Check now, and the daily check (the owner: "daily, but ask first"; Legal 8.3).
// The developer's api.updates (docs/IPC.md): status() from the cache, check() now, setConsent(bool),
// onUpdates(cb) after every check. Feed text is shown as plain text only, never as HTML.
import { $, esc, toast, registerView, openModal, closeModal, card } from './core.js';
import { openBcs } from './brand.js';
import { openDoc } from './chrome.js';
import { fr } from './legal.js';

/** What changed in this build, shown when the feed's history does not cover it yet. */
export const WHATS_NEW = [
  { version: '0.4.0', notes: 'A livelier app: a short intro, smoother screens, and the stamp lands on the envelope with weight.\n'
    + 'Blackcore Supply links on the Dashboard and in the side menu.\nThis Updates tab, with an optional daily check for new versions.' },
];

export const updatesApi = () => api.updates;

let last = null, manual = false;
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'not yet');
/** Feed text as plain text: escaped, line breaks kept by CSS (white-space: pre-line). */
const plain = (t) => `<div class="plain">${esc(String(t || '').slice(0, 4000))}</div>`;

/** Rail badge: shown, with one pop, when a newer version is out. */
export function setBadge(st) {
  const b = $('#updBadge');
  const on = !!(st && st.available);
  if (on && b.classList.contains('hidden')) { b.classList.remove('hidden'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  if (!on) b.classList.add('hidden');
}

function lineFor(st) {
  if (st.checking) return '<div class="msg info">Checking…</div>';
  if (st.available) return `<div class="msg ok upd-new"><b>Stamp’n’ship ${esc(st.latest)} is out${st.date ? ` (${esc(st.date)})` : ''}.</b>
    Download it from blackcoresupply.com and install it over this one. Your stamps and shipments stay.</div>`;
  if (st.error === 'offline') return manual ? '<div class="msg info">Could not reach the update server. Try again later.</div>' : '';
  if (st.error) return `<div class="msg bad">${esc(st.error)}</div>`;
  if (st.lastChecked) return '<div class="msg info">You have the latest version.</div>';
  return `<div class="msg info">${st.consent === true ? 'The first check runs shortly.' : 'Not checked yet. Press Check now to look once.'}</div>`;
}

function statusHtml(st) {
  return `<h2>Version</h2>
    <div class="vers"><div><div class="label">This computer</div><div class="v">${esc(st.current)}</div></div>
      <svg class="varr" aria-hidden="true"><use href="#i-arrow"/></svg>
      <div><div class="label">Latest</div><div class="v${st.available ? ' newer' : ''}">${esc(st.latest || '–')}</div></div></div>
    ${st.unsupported ? '<div class="msg bad"><b>This version is no longer supported.</b> Install the latest one to keep stamping.</div>' : ''}
    ${lineFor(st)}
    <p class="muted small" style="margin-top:12px">Last checked: ${esc(when(st.lastChecked))}</p>
    ${st.available ? '<button class="primary" id="updDownload">Download the new version</button>' : ''}`;
}

function notesHtml(st) {
  const entries = [];
  if (st.available && st.notes) entries.push({ version: st.latest, date: st.date, notes: st.notes });
  for (const h of st.history || []) if (!entries.some(e => e.version === h.version)) entries.push(h);
  for (const w of WHATS_NEW) if (!entries.some(e => e.version === w.version)) entries.push(w);
  return entries.map(v => `<div class="relnote"><div class="label">Version ${esc(v.version)}${v.date ? ` · ${esc(v.date)}` : ''}</div>${plain(v.notes)}</div>`).join('');
}

/** Draw the Updates tab for a status. */
export function paint(st) {
  last = st;
  $('#updStatus').innerHTML = statusHtml(st);
  $('#updNotes').innerHTML = notesHtml(st);
  $('#updDaily').checked = st.consent === true;
  setBadge(st);
  const dl = $('#updDownload');
  if (dl) dl.onclick = () => openBcs('update').catch(e => toast(e.message, true));
}

export async function refreshUpdates() { const st = await api.updates.status(); setBadge(st); return st; }

async function renderUpdates() { paint(await api.updates.status()); }

export async function setDailyCheck(on) {
  const st = await api.updates.setConsent(!!on);
  if (last) paint({ ...last, ...st }); else setBadge(st);
  toast(on ? 'Stamp’n’ship will check for updates once a day.' : 'Daily update checks are off.');
  return st;
}

/**
 * First launch, after the Terms, before any automatic check: ask once whether to check daily (Legal 8.3).
 * Its own step, Yes and No equally weighted, nothing preselected; closing it (Escape) means No.
 */
export function askConsentIfNeeded(st) {
  if (!st || st.consent !== null && st.consent !== undefined) return Promise.resolve(false);
  return new Promise(resolve => {
    const ask = () => {
      openModal(card('Check for updates once a day?', 'Off unless you say yes',
        `<p>If you say yes, once a day Stamp’n’ship asks blackcoresupply.com whether a newer version exists, and tells you
           when one is out.</p>
         <p style="margin-top:8px"><b>What is sent:</b> the app version, the time and, like any internet request, your
           computer’s IP address. Nothing else: never your stamps, addresses or shipments.</p>
         <p style="margin-top:8px"><b>To whom:</b> Blackcore Supply, through its website host (Cloudflare).
           <b>How often:</b> once a day.</p>
         <p style="margin-top:8px">You can switch it off in Settings at any time, as easily as you switch it on.
           “Check now” on the Updates tab works either way. <button class="link" id="consentPrivacy">Privacy</button></p>
         <section class="lang consent-fr" lang="fr">${fr`
           <h3>Vérifier les mises à jour une fois par jour ?</h3>
           <p>Si vous acceptez, Stamp’n’ship demande une fois par jour à blackcoresupply.com si une nouvelle version existe,
             et vous prévient lorsqu’elle est disponible.</p>
           <p style="margin-top:8px"><b>Ce qui est envoyé :</b> la version de l’application, l’heure et, comme pour toute
             requête sur internet, l’adresse IP de votre ordinateur. Rien d’autre : jamais vos timbres, adresses ou envois.</p>
           <p style="margin-top:8px"><b>Destinataire :</b> Blackcore Supply, via son hébergeur (Cloudflare).
             <b>Fréquence :</b> une fois par jour.</p>
           <p style="margin-top:8px">Vous pouvez désactiver cette vérification à tout moment dans Settings, aussi facilement
             que vous l’avez activée. Le bouton « Check now » de l’onglet Updates fonctionne dans tous les cas.</p>`}</section>`,
        '<div class="equal2"><button id="consentNo" data-esc>No<span class="fr" lang="fr">Non</span></button><button id="consentYes">Yes, check daily<span class="fr" lang="fr">Oui, vérifier chaque jour</span></button></div>'));
      const done = async (on) => { closeModal(); await api.updates.setConsent(on); resolve(true); };
      $('#consentYes').onclick = () => done(true);
      $('#consentNo').onclick = () => done(false);
      // Audit N28: Privacy opens in the question's place and, however it is closed, the question comes back,
      // so start-up always ends in Yes or No.
      $('#consentPrivacy').onclick = (e) => { e.stopPropagation(); openDoc('privacy', { onClose: ask }); };
      // Nothing preselected: focus the dialog itself, not either answer.
      setTimeout(() => { const c = document.querySelector('#modal .sheetcard'); if (c) { c.tabIndex = -1; c.focus(); } }, 0);
    };
    ask();
  });
}

export function wireUpdates() {
  registerView('updates', renderUpdates);
  // After every check, manual or daily: refresh the badge, and the tab if it is open. Never a modal.
  if (typeof api.onUpdates === 'function') api.onUpdates((st) => { if (!$('#view-updates').classList.contains('hidden')) paint(st); else setBadge(st); });
  $('#updCheck').onclick = async () => {
    const b = $('#updCheck');
    b.disabled = true; b.classList.add('checking'); b.textContent = 'Checking…';
    manual = true;
    try {
      const st = await api.updates.check();
      paint(st);
      if (!st.error) toast(st.available ? `Stamp’n’ship ${st.latest} is out.` : 'You have the latest version.');
    } catch (e) { toast(`Could not check: ${e.message}`, true); }
    finally { b.disabled = false; b.classList.remove('checking'); b.textContent = 'Check now'; }
  };
  $('#updDaily').onchange = (e) => setDailyCheck(e.target.checked).catch(err => toast(err.message, true));
}
