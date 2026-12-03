// "More tools from Blackcore Supply": a small mark that opens into a panel of the other free tools.
// Zero dependencies, no network calls, works offline, in Electron and inside single-file builds.
// Every top-level name starts with bcsTools so it can share one script scope with a host app.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.
import { BCS_MARK_SVG, BCS_TOOLS, BCS_TOOLS_BASE_URL } from './bcs-tools-data.js';

const BCS_TOOLS_CLOSE_DELAY_MS = 350;
const BCS_TOOLS_DEFAULT_LABELS = { toggle: 'More tools from Blackcore Supply', soon: 'Coming soon', list: 'Free tools from Blackcore Supply' };
let bcsToolsCount = 0;

/** Link to a tool's place on the downloads page, tagged with where the click came from unless utm is false. */
export function bcsToolsLink(toolId, currentId, baseUrl = BCS_TOOLS_BASE_URL, utm = true) {
  const anchor = `#${encodeURIComponent(toolId)}`;
  if (!utm) return `${baseUrl}${anchor}`;
  const params = new URLSearchParams({ utm_source: currentId, utm_medium: 'app', utm_campaign: 'more-tools' });
  return `${baseUrl}?${params}${anchor}`;
}

/** The tools to list: every tool except the one the panel runs in, live ones first, order kept otherwise. */
export function bcsToolsEntries(currentId, tools = BCS_TOOLS, baseUrl = BCS_TOOLS_BASE_URL, utm = true) {
  const others = tools.filter((t) => t.id !== currentId);
  const ordered = [...others.filter((t) => t.status === 'live'), ...others.filter((t) => t.status !== 'live')];
  return ordered.map((t) => ({ ...t, href: bcsToolsLink(t.id, currentId, baseUrl, utm) }));
}

/** A pitch is one string, or one per language ({ en, fr, de }); a missing language falls back to English. */
export function bcsToolsPitch(tool, lang = 'en') {
  const p = tool.pitch;
  if (typeof p === 'string') return p;
  return p?.[lang] ?? p?.en ?? '';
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
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  // A host that opens links itself (an Electron main-process allowlist, say) takes the click here.
  if (onOpen) a.addEventListener('click', (e) => { e.preventDefault(); onOpen(tool.href, tool.id); });
  const text = bcsToolsEl(doc, 'span', 'bcs-tools__text');
  const name = bcsToolsEl(doc, 'span', 'bcs-tools__name', tool.name);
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
 *   labels     { toggle, soon, list } for other languages
 *   lang       pitch language, 'en' (default), 'fr' or 'de'; change later with setLanguage
 *   utm        false to link without utm_ tags (default true)
 *   onOpen     (url, toolId) => void: the host opens the link itself instead of the browser
 *   tools, baseUrl  for tests and previews
 * Returns { element, open, close, isOpen, setLanguage(lang, labels), destroy }.
 */
export function bcsToolsMount(options) {
  const { current, mount, placement = 'corner', labels: labelOverrides, lang = 'en', utm = true, onOpen, tools = BCS_TOOLS, baseUrl = BCS_TOOLS_BASE_URL } = options ?? {};
  if (onOpen !== undefined && typeof onOpen !== 'function') throw new Error('bcsToolsMount: onOpen must be a function.');
  if (!current) throw new Error('bcsToolsMount: pass the id of the tool it runs in as "current".');
  const host = mount ?? document.body;
  const doc = host.ownerDocument;
  const labels = { ...BCS_TOOLS_DEFAULT_LABELS, ...labelOverrides };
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
  const entries = bcsToolsEntries(current, tools, baseUrl, utm);
  for (const tool of entries) list.append(bcsToolsItem(doc, tool, labels, onOpen, lang));
  panel.append(list);
  root.append(panel, toggle);

  let closeTimer = 0;
  let pinned = false;
  const isOpen = () => root.dataset.open === 'true';
  const setOpen = (open) => {
    clearTimeout(closeTimer);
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
  host.append(root);

  /** Switch the pitches and, if given, the three labels to another language without rebuilding. */
  const setLanguage = (nextLang, nextLabels) => {
    const l = { ...labels, ...nextLabels };
    root.querySelector('.bcs-tools__label').textContent = l.toggle;
    list.setAttribute('aria-label', l.list);
    for (const soon of root.querySelectorAll('.bcs-tools__soon')) soon.textContent = l.soon;
    for (const el of root.querySelectorAll('.bcs-tools__pitch')) {
      const tool = entries.find((t) => t.id === el.dataset.tool);
      if (tool) el.textContent = bcsToolsPitch(tool, nextLang);
    }
  };

  const destroy = () => {
    clearTimeout(closeTimer);
    doc.removeEventListener('pointerdown', onDocPointer);
    root.remove();
  };
  return { element: root, open, close, isOpen, setLanguage, destroy };
}
