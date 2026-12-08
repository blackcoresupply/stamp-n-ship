// "More tools from Blackcore Supply": a small mark that opens into a panel of the other free tools.
// Zero dependencies, no network calls, works offline, in Electron and inside single-file builds.
// Every top-level name starts with bcsTools so it can share one script scope with a host app.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.
import { BCS_MARK_SVG, BCS_TOOLS, BCS_TOOLS_BASE_URL, BCS_TOOLS_BASE_URLS, BCS_TOOLS_LABELS } from './bcs-tools-data.js';

const BCS_TOOLS_CLOSE_DELAY_MS = 350;
let bcsToolsCount = 0;

/** Link to a tool's place on the downloads page, tagged with where the click came from unless utm is false. */
export function bcsToolsLink(toolId, currentId, baseUrl = BCS_TOOLS_BASE_URL, utm = true) {
  const anchor = `#${encodeURIComponent(toolId)}`;
  if (!utm) return `${baseUrl}${anchor}`;
  const params = new URLSearchParams({ utm_source: currentId, utm_medium: 'app', utm_campaign: 'more-tools' });
  return `${baseUrl}?${params}${anchor}`;
}

/** The downloads hub for a language; unknown languages get the English hub. */
export function bcsToolsBaseUrl(lang = 'en') {
  return BCS_TOOLS_BASE_URLS[lang] ?? BCS_TOOLS_BASE_URL;
}

/** The tools to list: every tool except the one the panel runs in, live ones first, order kept otherwise. */
export function bcsToolsEntries(currentId, tools = BCS_TOOLS, baseUrl = BCS_TOOLS_BASE_URL, utm = true) {
  const others = tools.filter((t) => t.id !== currentId);
  const ordered = [...others.filter((t) => t.status === 'live'), ...others.filter((t) => t.status !== 'live')];
  return ordered.map((t) => ({ ...t, href: bcsToolsLink(t.id, currentId, baseUrl, utm) }));
}

/** A text is one string, or one per language ({ en, fr, de }); a missing language falls back to English. */
function bcsToolsText(value, lang) {
  if (typeof value === 'string') return value;
  return value?.[lang] ?? value?.en ?? '';
}

export function bcsToolsPitch(tool, lang = 'en') {
  return bcsToolsText(tool.pitch, lang);
}

export function bcsToolsName(tool, lang = 'en') {
  return bcsToolsText(tool.name, lang);
}

/** The fixed words for a language, with any host overrides on top. */
export function bcsToolsLabels(lang = 'en', overrides = {}) {
  return { ...BCS_TOOLS_LABELS.en, ...BCS_TOOLS_LABELS[lang], ...overrides };
}

function bcsToolsEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Icons are our own constant SVG strings from the data file, never user input. */
function bcsToolsIcon(doc, svg, className) {
  const holder = bcsToolsEl(doc, 'span', className);
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = svg;
  return holder;
}

function bcsToolsItem(doc, tool, labels, onOpen, lang) {
  const li = bcsToolsEl(doc, 'li', 'bcs-tools__item');
  const a = bcsToolsEl(doc, 'a', 'bcs-tools__link');
  a.href = tool.href;
  a.dataset.tool = tool.id;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  // A host that opens links itself (an Electron main-process allowlist, say) takes the click here.
  if (onOpen) a.addEventListener('click', (e) => { e.preventDefault(); onOpen(a.href, tool.id); });
  const text = bcsToolsEl(doc, 'span', 'bcs-tools__text');
  const name = bcsToolsEl(doc, 'span', 'bcs-tools__name');
  const nameText = bcsToolsEl(doc, 'span', 'bcs-tools__name-text', bcsToolsName(tool, lang));
  nameText.dataset.tool = tool.id;
  name.append(nameText);
  if (tool.status !== 'live') name.append(' ', bcsToolsEl(doc, 'span', 'bcs-tools__soon', labels.soon));
  const pitch = bcsToolsEl(doc, 'span', 'bcs-tools__pitch', bcsToolsPitch(tool, lang));
  pitch.dataset.tool = tool.id;
  text.append(name, pitch);
  a.append(bcsToolsIcon(doc, tool.icon, 'bcs-tools__icon'), text);
  li.append(a);
  return li;
}

/**
 * Mount the panel. options:
 *   current    id of the tool it runs in (hidden from the list), required
 *   mount      element to append to (default document.body)
 *   placement  'corner' (fixed, bottom right) or 'inline' (flows in a footer)
 *   lang       'en' (default), 'fr' or 'de': labels, names and pitches; change later with setLanguage
 *   labels     { toggle, soon, list, note } to override the built-in words
 *   utm        false to link without utm_ tags (default true)
 *   onOpen     (url, toolId) => void: the host opens the link itself instead of the browser
 *   baseUrl    fixed downloads URL; by default it follows lang (/downloads/, /fr/downloads/, /de/downloads/)
 *   tools      for tests and previews
 * Returns { element, open, close, isOpen, setLanguage(lang, labels), destroy }.
 */
export function bcsToolsMount(options) {
  const { current, mount, placement = 'corner', labels: labelOverrides, lang = 'en', utm = true, onOpen, tools = BCS_TOOLS, baseUrl: fixedBase } = options ?? {};
  const baseFor = (l) => fixedBase ?? bcsToolsBaseUrl(l);
  if (onOpen !== undefined && typeof onOpen !== 'function') throw new Error('bcsToolsMount: onOpen must be a function.');
  if (!current) throw new Error('bcsToolsMount: pass the id of the tool it runs in as "current".');
  const host = mount ?? document.body;
  const doc = host.ownerDocument;
  const labels = bcsToolsLabels(lang, labelOverrides);
  const id = `bcs-tools-panel-${++bcsToolsCount}`;

  const root = bcsToolsEl(doc, 'div', `bcs-tools bcs-tools--${placement === 'inline' ? 'inline' : 'corner'}`);
  root.dataset.open = 'false';
  const toggle = bcsToolsEl(doc, 'button', 'bcs-tools__toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  toggle.append(bcsToolsIcon(doc, BCS_MARK_SVG, 'bcs-tools__mark'), bcsToolsEl(doc, 'span', 'bcs-tools__label', labels.toggle));
  const panel = bcsToolsEl(doc, 'div', 'bcs-tools__panel');
  panel.id = id;
  panel.inert = true;
  const list = bcsToolsEl(doc, 'ul', 'bcs-tools__list');
  list.setAttribute('aria-label', labels.list);
  const entries = bcsToolsEntries(current, tools, baseFor(lang), utm);
  for (const tool of entries) list.append(bcsToolsItem(doc, tool, labels, onOpen, lang));
  const note = bcsToolsEl(doc, 'p', 'bcs-tools__note', labels.note);
  panel.append(list, note);
  root.append(toggle, panel); // panel after the button, so Tab goes from the button into the links

  let closeTimer = 0;
  let pinned = false;
  // The panel lives in the browser's top layer (a popover kept shown but invisible while closed), so
  // a host's own stacking (a footer under its main content, say) can never cover it. It is placed
  // next to the toggle from script; without popover support it stays in the page as before.
  const topLayer = typeof panel.showPopover === 'function';
  const place = () => {
    if (!topLayer) return;
    const r = toggle.getBoundingClientRect();
    const view = doc.defaultView;
    panel.style.setProperty('--bcs-tools-bottom', `${view.innerHeight - r.top + 8}px`);
    if (placement === 'inline') panel.style.setProperty('--bcs-tools-left', `${Math.max(8, r.left)}px`);
    else panel.style.setProperty('--bcs-tools-right', `${Math.max(8, view.innerWidth - r.right)}px`);
  };
  const isOpen = () => root.dataset.open === 'true';
  const setOpen = (open) => {
    clearTimeout(closeTimer);
    if (open) place();
    root.dataset.open = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    panel.inert = !open;
    if (!open) pinned = false;
  };
  const open = () => setOpen(true);
  const close = () => setOpen(false);
  const closeSoon = () => { clearTimeout(closeTimer); closeTimer = setTimeout(close, BCS_TOOLS_CLOSE_DELAY_MS); };

  const onPointerEnter = (e) => { if (e.pointerType === 'mouse') open(); };
  const onPointerLeave = (e) => { if (e.pointerType === 'mouse' && !pinned && !root.contains(doc.activeElement)) closeSoon(); };
  // A click pins a hover-opened panel instead of closing it; a second click closes. Taps and keys toggle.
  const onClick = () => {
    if (isOpen() && !pinned && root.matches(':hover')) { pinned = true; return; }
    if (isOpen()) close(); else { open(); pinned = true; }
  };
  const onFocusIn = () => { if (toggle.matches(':focus-visible')) open(); };
  const onFocusOut = (e) => { if (!root.contains(e.relatedTarget)) close(); };
  const onKey = (e) => { if (e.key === 'Escape' && isOpen()) { e.stopPropagation(); close(); toggle.focus(); } };
  const onDocPointer = (e) => { if (isOpen() && !root.contains(e.target)) close(); };

  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  toggle.addEventListener('click', onClick);
  toggle.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  root.addEventListener('keydown', onKey);
  doc.addEventListener('pointerdown', onDocPointer);
  const onMove = () => { if (isOpen()) place(); };
  doc.defaultView.addEventListener('resize', onMove);
  doc.addEventListener('scroll', onMove, { capture: true, passive: true });
  host.append(root);
  if (topLayer) {
    panel.popover = 'manual';
    panel.classList.add('bcs-tools__panel--top');
    panel.showPopover();
  }

  /** Switch the pitches and, if given, the three labels to another language without rebuilding. */
  const setLanguage = (nextLang, nextLabels) => {
    const l = bcsToolsLabels(nextLang, { ...labelOverrides, ...nextLabels });
    root.querySelector('.bcs-tools__label').textContent = l.toggle;
    list.setAttribute('aria-label', l.list);
    note.textContent = l.note;
    for (const soon of root.querySelectorAll('.bcs-tools__soon')) soon.textContent = l.soon;
    const byId = (el) => entries.find((t) => t.id === el.dataset.tool);
    for (const el of root.querySelectorAll('.bcs-tools__pitch')) { const t = byId(el); if (t) el.textContent = bcsToolsPitch(t, nextLang); }
    for (const el of root.querySelectorAll('.bcs-tools__name-text')) { const t = byId(el); if (t) el.textContent = bcsToolsName(t, nextLang); }
    for (const a of root.querySelectorAll('.bcs-tools__link')) a.href = bcsToolsLink(a.dataset.tool, current, baseFor(nextLang), utm);
  };

  const destroy = () => {
    clearTimeout(closeTimer);
    doc.removeEventListener('pointerdown', onDocPointer);
    doc.defaultView.removeEventListener('resize', onMove);
    doc.removeEventListener('scroll', onMove, { capture: true });
    root.remove();
  };
  return { element: root, open, close, isOpen, setLanguage, destroy };
}
