// Shared state and small helpers for every screen. No DOM work beyond the toast, modal and view switching.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const money = (c) => (c == null ? '–' : '€' + (c / 100).toFixed(2));
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
/** A short date: '2 Dec' this year, '2 Dec 2025' otherwise. */
export const shortDate = (iso) => {
  const d = new Date(iso), now = new Date();
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
};
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/** Everything the screens share. `queue` holds mode A's envelope rows. */
export const S = {
  settings: {}, products: [], countries: {}, eu: new Set(), info: {},
  queue: [], selected: null, sheetCache: new Map(), uid: 0,
  mode: null, addresses: [],
};

export function fatal(where, e) {
  console.error(where, e);
  const t = document.getElementById('toast');
  if (t) { t.textContent = `${where}: ${e && e.message ? e.message : e}`; t.className = 'show bad'; }
}

let toastTimer;
export function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, bad ? 6000 : 3000);
}

export const placement = () => ({
  scalePct: Number(S.settings.stamp_scale_pct || 100),
  anchor: S.settings.anchor || 'top-right',
  marginRightMm: Number(S.settings.margin_right_mm || 2),
  marginTopMm: Number(S.settings.margin_top_mm || 1.3),
  gapMm: Number(S.settings.multi_gap_mm || 3),
});
export const padMm = () => Number(S.settings.safe_padding_mm || 2);

export function countryCode(name) {
  if (!name) return null;
  const k = String(name).trim().toUpperCase().replace(/\s+/g, ' ');
  return S.countries[k] || S.countries[k.normalize('NFD').replace(/[̀-ͯ]/g, '')]
      || (/^[A-Z]{2}$/.test(k) ? k : null);
}
export const isCounterOnly = (code) => code && code !== 'FR' && !S.eu.has(code);

const titleCase = (s) => String(s).toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase());
/** One option per country code, sorted by name, for selects. */
export function countryOptions(selected) {
  const byCode = Object.entries(S.countries).reduce((m, [name, code]) => (m.has(code) ? m : m.set(code, name)), new Map());
  return [...byCode.entries()].sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => `<option value="${code}" ${code === selected ? 'selected' : ''}>${esc(titleCase(name))} (${code})</option>`).join('');
}
export const countryName = (code) => {
  const hit = Object.entries(S.countries).find(([, c]) => c === code);
  return hit ? titleCase(hit[0]) : code || '';
};

export const defaultProduct = (scope) => scope === 'domestic'
  ? (S.settings.default_domestic_product || 'FR-LVS-20')
  : (S.settings.default_international_product || 'INT-LS-20');

export async function sheetBytes(storedPath) {
  if (!S.sheetCache.has(storedPath)) S.sheetCache.set(storedPath, await api.sheetBytes(storedPath));
  return S.sheetCache.get(storedPath);
}

/* ---------- views ---------- */
const views = {};
let current = null;
export const registerView = (name, render) => { views[name] = render; };
export const currentView = () => current;

// Longest screen entrance: 200 ms delay + --slow (450 ms), with room to spare.
const ENTRANCE_MS = 900;
export function show(v) {
  const changed = v !== current;
  current = v;
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  moveMarker();
  $$('.view').forEach(s => {
    const on = s.id === 'view-' + v;
    s.classList.toggle('hidden', !on);
    if (on && changed && !reduceMotion()) {
      s.classList.remove('enter'); void s.offsetWidth; s.classList.add('enter');
      // v0.4.1: the entrance plays once. Left on, every table that redraws (the queue while printing, a list
      // being created) replayed its rows' rise and went blank for a moment.
      clearTimeout(s.enterTimer);
      s.enterTimer = setTimeout(() => s.classList.remove('enter'), ENTRANCE_MS);
    }
  });
  if (changed) $('#main').scrollTop = 0;
  const r = views[v];
  if (r) renderView(v, r);
}

const BUSY_AFTER_MS = 150;
/** Run a view's render: a loading bar if it takes a while, and an inline error with Try again if it fails. */
function renderView(v, r) {
  const sec = $('#view-' + v);
  sec.querySelector(':scope > .view-error')?.remove();
  const t = setTimeout(() => sec.classList.add('busy'), BUSY_AFTER_MS);
  Promise.resolve(r())
    .catch(e => {
      console.error('Could not show ' + v, e);
      const box = document.createElement('div');
      box.className = 'view-error'; box.setAttribute('role', 'alert');
      box.innerHTML = `<div><b>This screen could not load.</b><div class="muted">${esc(e && e.message ? e.message : e)}</div></div>
        <span class="spacer"></span><button class="small">Try again</button>`;
      box.querySelector('button').onclick = () => renderView(v, r);
      sec.prepend(box);
    })
    .finally(() => { clearTimeout(t); sec.classList.remove('busy'); });
}

export function moveMarker() {
  const a = $('#nav button.active');
  if (a) $('#nav .marker').style.setProperty('--y', a.offsetTop + 'px');
}

/** Count a number up from 0, unless motion is reduced. */
export function countUp(el, to, fmt = String) {
  if (reduceMotion() || !Number.isFinite(to) || to === 0) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 700;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Number.isInteger(to) ? Math.round(to * e) : to * e);
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------- modal ---------- */
export const card = (title, sub, body, foot, cls = '') => `
  <div class="sheetcard ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header><h2>${title}</h2>${sub ? `<div class="sub">${sub}</div>` : ''}</header>
    <div class="body">${body}</div>
    ${foot ? `<footer>${foot}</footer>` : ''}
  </div>`;

let returnFocus = null;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, summary, [tabindex]:not([tabindex="-1"])';
export function openModal(html) {
  const m = $('#modal');
  if (m.classList.contains('hidden')) returnFocus = document.activeElement;
  m.className = 'modal'; m.innerHTML = html; m.onclick = null;
  const first = m.querySelector('input, select, button.primary');
  if (first) setTimeout(() => first.focus(), 0);
  return m;
}
export function closeModal() {
  // Audit N33: a dialog's backdrop handler must not outlive it.
  const m = $('#modal'); m.className = 'modal hidden'; m.innerHTML = ''; m.onclick = null;
  if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
  returnFocus = null;
}
// Tab stays inside an open dialog.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || $('#modal').classList.contains('hidden')) return;
  const els = [...$('#modal').querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
  if (!els.length) return;
  const first = els[0], last = els[els.length - 1];
  if (!$('#modal').contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
export const modalOpen = () => !$('#modal').classList.contains('hidden');

/* ---------- success panel (print sequence, created, imported) ---------- */
let successTimer;
/**
 * A panel that rises from the bottom with a tick that draws itself. `actions` are [{ label, run }].
 * It leaves on its own after a few seconds, or when an action is pressed.
 */
export function showSuccess(title, sub = '', actions = []) {
  const el = document.getElementById('success');
  if (!el) return;
  clearTimeout(successTimer);
  el.innerHTML = `<svg class="tick" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22"/><path d="M14 25l7 7 13-15"/></svg>
    <div class="txt"><b>${esc(title)}</b>${sub ? `<div class="muted">${esc(sub)}</div>` : ''}</div>
    ${actions.map((a, i) => `<button class="small" data-succ="${i}">${esc(a.label)}</button>`).join('')}
    <button class="tiny ghost" data-succ="x" aria-label="Close">✕</button>`;
  el.className = 'success';
  void el.offsetWidth;
  el.classList.add('show');
  const hide = () => { el.classList.remove('show'); setTimeout(() => el.classList.add('hidden'), 260); };
  el.querySelectorAll('[data-succ]').forEach(b => { b.onclick = () => { const a = actions[Number(b.dataset.succ)]; hide(); if (a) a.run(); }; });
  // v0.4.1 audit (WCAG 2.2.1): the panel waits while the pointer or keyboard focus is on it, then leaves 6 s later.
  const later = () => { clearTimeout(successTimer); successTimer = setTimeout(hide, 6000); };
  el.onmouseenter = el.onfocusin = () => clearTimeout(successTimer);
  el.onmouseleave = el.onfocusout = (e) => { if (!el.contains(e.relatedTarget)) later(); };
  later();
}
