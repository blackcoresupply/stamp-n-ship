// Settings: output and folders, postage defaults, stamp placement, backups, catalogue, about.
import { MM } from '../lib/pdfx.js';
import { layoutStamps } from '../lib/compose.js';
import { CELL_W, CELL_H } from '../lib/stampsheet.js';
import { $, $$, S, esc, toast, plural, registerView, placement, openModal, closeModal, card } from './core.js';
import { refreshBanner, openSite, openShortcuts } from './chrome.js';
import { updatesApi, setDailyCheck } from './updates.js';
import { assignAll, renderQueue } from './shipment-a.js';
import { canPrint, fillDefaultPrinter } from './print.js';
import { renderDesign } from './design.js';
import { fr } from './legal.js';

const NUMERIC = { stamp_scale_pct: [20, 300], margin_top_mm: [0, 50], margin_right_mm: [0, 50],
  multi_gap_mm: [0, 30], safe_padding_mm: [0, 20], low_stock_threshold: [0, 1000], max_stamps: [1, 6] };

// The row's label names its control for screen readers, and its note describes it.
let noteSeq = 0;
const row = (label, html, note) => {
  const nid = note ? `setnote-${++noteSeq}` : '';
  const named = html.replace(/<(input|select)(?![^>]*aria-label)/, `<$1 aria-label="${label}"${nid ? ` aria-describedby="${nid}"` : ''}`);
  return `<div class="setrow"><label>${label}</label><div class="val">${named}</div></div>${note ? `<div class="setnote" id="${nid}">${note}</div>` : ''}`;
};
const input = (key, cls = '') => `<input data-set="${key}" class="${cls}" value="${esc(S.settings[key] ?? '')}">`;
const toggle = (key) => `<input type="checkbox" data-setbool="${key}" ${S.settings[key] === '1' ? 'checked' : ''}>`;
const productSelect = (key, scope) => `<select data-set="${key}">${S.products.filter(x => x.scope === scope)
  .map(x => `<option value="${x.id}" ${x.id === S.settings[key] ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;

/** A C6 envelope's top-right corner with the stamp where the settings put it. */
function cornerSvg() {
  const w = 162, h = 114, wPt = w * MM, hPt = h * MM;
  const [rc] = layoutStamps(wPt, hPt, [{ w: CELL_W, h: CELL_H }], placement());
  const x = rc.x / MM, y = (hPt - rc.y - rc.h) / MM, sw = rc.w / MM, sh = rc.h / MM;
  return `<svg class="corner" viewBox="-4 -4 ${w + 8} ${h + 18}" aria-label="Stamp position on a C6 envelope">
    <rect x="0" y="0" width="${w}" height="${h}" rx="1" fill="#F7F7F4"/>
    <rect x="${x}" y="${y}" width="${sw}" height="${sh}" fill="#4466FF"/>
    <rect x="${x}" y="${y + sh * 0.4}" width="${sw}" height="${sh * 0.2}" fill="#F7F7F4" opacity=".25"/>
    <text x="0" y="${h + 10}" fill="#9A9C97" font-size="5" font-family="ui-monospace, monospace">C6 162 x 114. Stamp ${sw.toFixed(1)} x ${sh.toFixed(1)} mm, ${(w - x - sw).toFixed(1)} from the right, ${y.toFixed(1)} from the top</text>
  </svg>`;
}

/**
 * Another size is allowed, but first a notice says postal terms or local law may forbid it.
 * Shown while stamp_scale_pct is not 100 and scale_notice_ack_pct is not that size (docs/IPC.md).
 */
export const scaleNoticeDue = (st = S.settings) => String(st.stamp_scale_pct || '100') !== '100'
  && String(st.scale_notice_ack_pct || '') !== String(st.stamp_scale_pct);

/** Resolves true to use `pct`, false to keep (or go back to) 100%. Saves the choice either way. */
export function scaleNotice(pct) {
  return new Promise(resolve => {
    openModal(card('Print stamps at another size?', `${esc(pct)}% instead of 100%`,
      `<p>Your postal service’s terms, or the law where you post, may not allow a stamp to be changed, including its size. Check them before you post.</p>
       <p style="margin-top:8px">100% keeps the stamp exactly as bought.</p>
       <p class="muted" lang="fr" style="margin-top:12px">${fr`Les conditions de votre service postal, ou la loi du lieu d’envoi, peuvent interdire de modifier un timbre, y compris sa taille. Vérifiez-les avant d’envoyer.`}</p>`,
      '<span class="spacer"></span><button id="rsKeep" data-esc>Use 100%</button><button class="primary" id="rsGo">Use ' + esc(pct) + '%</button>'));
    const done = async (ok) => {
      S.settings = await api.setSettings(ok ? { stamp_scale_pct: String(pct), scale_notice_ack_pct: String(pct) } : { stamp_scale_pct: '100' });
      closeModal(); resolve(ok);
    };
    $('#rsKeep').onclick = () => done(false);
    $('#rsGo').onclick = () => done(true);
    setTimeout(() => $('#rsKeep').focus(), 0);
  });
}

/** 'stampnship-2026-12-02T01-23-45-batch.db' -> '2 Dec 2026, 01:23, after a batch'. */
export function backupLabel(name) {
  const m = /^stampnship-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-\d\d-?([a-z0-9-]*)\.db$/i.exec(name);
  if (!m) return name;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const why = { batch: 'after printing', manual: 'made by hand', launch: 'at launch', 'before-restore': 'before a restore' }[m[6]] || m[6];
  return `${d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${why ? `, ${why}` : ''}`;
}

/** Restore a backup (audit H1). Refused while envelopes are queued; the window reloads after. */
function confirmRestore(name) {
  if (S.queue.some(r => r.status !== 'done')) return toast('Print or clear the envelopes in New shipment first, then restore.', true);
  openModal(card('Restore this backup?', esc(backupLabel(name)),
    `<p>Stamps, shipments and settings go back to how they were then. Your current data is saved as a new backup first.</p>
     <p style="margin-top:8px">Stamps printed since then stay used, so none can print twice. The app reloads when it is done.</p>`,
    '<span class="spacer"></span><button id="rsCancel" data-esc>Cancel</button><button class="primary" id="rsOk">Restore</button>'));
  $('#rsCancel').onclick = closeModal;
  $('#rsOk').onclick = async () => {
    $('#rsOk').disabled = true;
    try {
      const r = await api.restoreBackup(name);
      closeModal();
      toast(`Restored ${backupLabel(r.restored)}. ${plural(r.voided, 'stamp')} printed after that backup stay${r.voided === 1 ? 's' : ''} used. Your previous data was saved as ${r.savedAs}.`);
    } catch (e) { $('#rsOk').disabled = false; toast(e.message, true); }
  };
}

async function renderSettings() {
  const s = S.settings;
  const p = await api.paths();
  $('#settingsBasic').innerHTML = [
    row('Output folder', `<span class="mono" title="${esc(p.output_dir)}">${esc(p.output_dir)}</span><button class="small" id="btnOutDir">Change</button>`),
    row('Watched folder', `<span class="mono" title="${esc(s.watch_dir || '')}">${esc(s.watch_dir || 'None')}</span><button class="small" id="btnWatchDir">Change</button><button class="small" id="btnWatchOpen">Open</button>`),
    row('Watch that folder', toggle('watch_enabled'), 'Files in <b>1 - Stamps to import</b> or <b>2 - Envelopes to stamp</b> are picked up, even if the app was closed, and moved to <b>Done</b> once processed.'),
    row('Open PDF after printing', toggle('open_pdf_after_generate')),
    ...(canPrint() ? [row('Default printer', '<select id="setPrinter"></select>', 'Envelopes print at actual size, one copy of each. You can pick another printer each time.')] : []),
    row('Default domestic postage', productSelect('default_domestic_product', 'domestic')),
    row('Default international postage', productSelect('default_international_product', 'international')),
    row('Low-stock warning at', input('low_stock_threshold', 'short')),
    row('Check for updates once a day', `<input type="checkbox" id="setUpdDaily">`, 'Asks blackcoresupply.com once a day. Sends the app version, the time and your IP address, nothing else.'),
    row('Combine stamps when out of stock', toggle('allow_combinations'), 'Makes up an envelope\'s price from several stamps you have. Off by default: check your postal service accepts combined online stamps first. Every combined envelope needs your OK.'),
    row('Most stamps per envelope', input('max_stamps', 'short')),
  ].join('');

  $('#settingsPlacement').innerHTML = [
    row('Stamp scale (%)', input('stamp_scale_pct', 'short'), '100% is the default and the recommended size.'),
    row('Margin from top (mm)', input('margin_top_mm', 'short')),
    row('Margin from right (mm)', input('margin_right_mm', 'short')),
    row('Gap between stamps (mm)', input('multi_gap_mm', 'short')),
    row('Keep-out padding (mm)', input('safe_padding_mm', 'short')),
  ].join('') + `<p class="setnote" style="padding-top:8px">100% keeps the stamp exactly as bought: 63.1 x 33.5 mm, the size on your La Poste sheet.</p>${Number(s.stamp_scale_pct) !== 100
      ? `<p class="setwarn" role="status">At ${esc(s.stamp_scale_pct)}% the stamp prints resized, ${(CELL_W / MM * Number(s.stamp_scale_pct) / 100).toFixed(1)} x ${(CELL_H / MM * Number(s.stamp_scale_pct) / 100).toFixed(1)} mm. Only 100% keeps it exactly as bought; check your postal service allows another size.</p>` : ''}${cornerSvg()}`;

  const backups = await api.backups();
  const info = await api.info();
  $('#settingsBackup').innerHTML = `
    <p>The database is copied at every launch and after every batch you print. The newest 30 copies are kept in
      <span class="mono">${esc(p.backups)}</span>. Stamp sheet PDFs live next to it in <span class="mono">${esc(p.sheets)}</span>; keep that folder too, the stamps print from it.</p>
    <div class="toolbar" style="margin:16px 0 0">
      <button id="btnBackupNow">Back up now</button><button id="btnBackupOpen" class="quiet">Open backups folder</button>
      <span class="spacer"></span><span class="muted">${backups.length} backup${backups.length === 1 ? '' : 's'}</span>
    </div>
    ${backups.length ? `<div class="toolbar restore" style="margin:16px 0 0">
      <select id="restorePick" aria-label="Backup to restore">${backups.map(b => `<option value="${esc(b.name)}">${esc(backupLabel(b.name))}</option>`).join('')}</select>
      <button id="btnRestore">Restore…</button></div>` : ''}`;
  $('#settingsAbout').innerHTML = `<div class="about"><div class="ver">Stamp’n’ship ${esc(info.version)}</div>
    <p class="muted">Free software under the MIT licence. Copyright 2026 Blackcore Supply. Your data stays on this computer.</p>
    <p class="muted">Not affiliated with La Poste or Cardmarket. Security issues: hello@blackcoresupply.com.</p>
    <button class="endorse" id="aboutSite" title="blackcoresupply.com"><img src="assets/by-blackcore-supply.svg" alt="by Blackcore Supply"></button>
    <div class="links"><button class="link" data-doc="terms">Terms</button><button class="link" data-doc="privacy">Privacy</button><button class="link" data-doc="licences">Licences</button><button class="link" id="aboutKeys">Keyboard shortcuts</button></div>
    </div>`;
  $('#aboutSite').onclick = openSite;
  fillDefaultPrinter($('#setPrinter'));
  renderDesign();
  updatesApi().status().then(st => { if ($('#setUpdDaily')) $('#setUpdDaily').checked = st.consent === true; }).catch(() => {});
  $('#setUpdDaily').onchange = (e) => setDailyCheck(e.target.checked).catch(err => toast(err.message, true));
  $('#aboutKeys').onclick = openShortcuts;
  $('#btnBackupNow').onclick = async () => { const f = await api.backupNow('manual'); toast('Backed up to ' + f.split(/[\\/]/).pop()); renderSettings(); };
  $('#btnBackupOpen').onclick = () => api.revealBackups();
  if ($('#btnRestore')) $('#btnRestore').onclick = () => confirmRestore($('#restorePick').value);
  $('#btnWatchOpen').onclick = () => api.watchReveal();
  $('#btnWatchDir').onclick = async () => {
    const s = await api.chooseFolder('watch');
    if (s) { S.settings = s; renderSettings(); toast('Watched folder moved.'); }
  };
  $('#btnOutDir').onclick = async () => {
    const s = await api.chooseFolder('output');
    if (s) { S.settings = s; renderSettings(); }
  };
  $$('[data-set]').forEach(i => { i.onchange = async () => {
    const key = i.dataset.set;
    let v = i.value.trim();
    if (NUMERIC[key]) {
      const n = Number(v.replace(',', '.'));
      const [lo, hi] = NUMERIC[key];
      if (!Number.isFinite(n) || n < lo || n > hi) { toast(`Needs a number between ${lo} and ${hi}.`, true); i.value = S.settings[key]; return; }
      v = String(n);
    }
    if (key === 'stamp_scale_pct' && scaleNoticeDue({ ...S.settings, stamp_scale_pct: v })) {
      await scaleNotice(v); renderSettings(); refreshBanner(); return;
    }
    S.settings = await api.setSettings({ [key]: v }); renderSettings(); refreshBanner();
  }; });
  $$('[data-setbool]').forEach(i => { i.onchange = async () => {
    S.settings = await api.setSettings({ [i.dataset.setbool]: i.checked ? '1' : '0' });
    if (i.dataset.setbool === 'allow_combinations' && S.queue.length) { await assignAll(false); renderQueue(); }
  }; });

  $('#productTable').innerHTML = `<thead><tr><th>ID</th><th>Label</th><th>Scope</th><th>Tracked</th>
      <th class="num">Weight</th><th class="num">Price €</th></tr></thead><tbody>${S.products.map(x => `
      <tr><td class="mono muted">${x.id}</td><td>${esc(x.label)}</td><td>${x.scope}</td>
      <td>${x.tracked ? 'yes' : 'no'}</td><td class="num">${x.weight_g} g</td>
      <td class="num"><input data-price="${x.id}" value="${(x.price_cents / 100).toFixed(2)}" style="width:88px;height:32px;text-align:right" aria-label="Price of ${esc(x.label)}"></td></tr>`).join('')}</tbody>`;
  $$('[data-price]').forEach(i => { i.onchange = async () => {
    const c = Math.round(parseFloat(i.value.replace(',', '.')) * 100);
    if (!Number.isFinite(c)) return toast('Not a number.', true);
    await api.updateProduct(i.dataset.price, { price_cents: c });
    S.products = await api.products(); toast('Price updated.');
  }; });
}

export function wireSettings() { registerView('settings', renderSettings); }
