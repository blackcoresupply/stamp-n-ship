// "Next step" hints and paper links, shared by every free Blackcore Supply tool.
// A hint is one quiet line at a natural moment (export done, a blurry card, a print that looks off) that
// points to another BCS tool or to a paper on the shop. The user can close it for good.
// Zero dependencies, no network calls; same single-file rules as bcs-tools.js (top-level names start with bcs).
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.
import { BCS_TOOLS } from './bcs-tools-data.js';
import { BCS_PAPERS, BCS_PAPER_LABELS, BCS_PAPER_SHOP_URL, BCS_SHOP_OPEN } from './bcs-paper-data.js';
import { BCS_NEXT_STEPS, BCS_NEXT_STEP_LABELS } from './bcs-next-step-data.js';
import { bcsToolsBaseUrl } from './bcs-tools.js';

const BCS_NEXT_STEP_LANGS = ['en', 'fr', 'de'];
const BCS_NEXT_STEP_STORE_PREFIX = 'bcs-next-step:closed:';

function bcsNextStepLang(lang) {
  return BCS_NEXT_STEP_LANGS.includes(lang) ? lang : 'en';
}

function bcsNextStepText(value, lang) {
  if (typeof value === 'string') return value;
  return value?.[lang] ?? value?.en ?? '';
}

function bcsNextStepQuery(current, campaign) {
  const params = new URLSearchParams({ utm_source: current, utm_medium: 'app' });
  if (campaign) params.set('utm_campaign', campaign);
  return `?${params}`;
}

/** The site's home in a language: the shop rows (#p-<ROW>) are on every language's home page. */
export function bcsShopBaseUrl(lang = 'en') {
  const l = bcsNextStepLang(lang);
  return l === 'en' ? BCS_PAPER_SHOP_URL : `${BCS_PAPER_SHOP_URL}${l}/`;
}

export function bcsPaperById(id, papers = BCS_PAPERS) {
  return papers.find((p) => p.id === id || (p.appIds ?? []).includes(id)) ?? null;
}

/** Only an Available paper with a shop row, on a shop that takes orders, gets a buy link. */
export function bcsPaperBuyable(paper, shopOpen = BCS_SHOP_OPEN) {
  return Boolean(shopOpen && paper && paper.status === 'available' && paper.row);
}

/**
 * Link to a paper's row on the shop, tagged with the tool it came from; null when it can't be bought.
 * options: lang, utm (false for hosts that refuse query strings), campaign (the hint id), shopOpen, papers.
 */
export function bcsPaperLink(paperId, current, options = {}) {
  const { lang = 'en', utm = true, campaign, shopOpen = BCS_SHOP_OPEN, papers = BCS_PAPERS } = options;
  if (!current) throw new Error('bcsPaperLink: pass the id of the tool it runs in as "current".');
  const paper = bcsPaperById(paperId, papers);
  if (!bcsPaperBuyable(paper, shopOpen)) return null;
  const query = utm ? bcsNextStepQuery(current, campaign) : '';
  return `${bcsShopBaseUrl(lang)}${query}#p-${encodeURIComponent(paper.row)}`;
}

/**
 * The papers a tool may list (a picker, a "print it on" line): everything except in-development papers,
 * site order kept. Each comes with its status words and a buy link, or href null ("Coming soon", no link).
 */
export function bcsPaperOptions(current, options = {}) {
  const { lang = 'en', papers = BCS_PAPERS } = options;
  const labels = { ...BCS_PAPER_LABELS.en, ...BCS_PAPER_LABELS[bcsNextStepLang(lang)] };
  return papers.filter((p) => p.status !== 'dev').map((p) => {
    const href = bcsPaperLink(p.id, current, options);
    const shown = href ? 'available' : 'soon'; // anything you can't buy today reads "Coming soon"
    return { ...p, href, statusLabel: labels[shown], buyLabel: href ? labels.buy : null, renderNote: labels.render };
  });
}

/** Link to another tool's place on the downloads page; null when that tool isn't live yet. */
export function bcsToolHintLink(toolId, current, options = {}) {
  const { lang = 'en', utm = true, campaign, tools = BCS_TOOLS } = options;
  const tool = tools.find((t) => t.id === toolId);
  if (!tool || tool.status !== 'live' || toolId === current) return null;
  const query = utm ? bcsNextStepQuery(current, campaign ?? 'next-step') : '';
  return `${bcsToolsBaseUrl(bcsNextStepLang(lang))}${query}#${encodeURIComponent(toolId)}`;
}

function bcsNextStepStore(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; } // storage can be blocked
}

export function bcsNextStepClosed(hintId, storage) {
  const store = bcsNextStepStore(storage);
  try { return store?.getItem(`${BCS_NEXT_STEP_STORE_PREFIX}${hintId}`) === '1'; } catch { return false; }
}

export function bcsNextStepClose(hintId, storage) {
  const store = bcsNextStepStore(storage);
  try { store?.setItem(`${BCS_NEXT_STEP_STORE_PREFIX}${hintId}`, '1'); } catch { /* blocked storage: closes for this visit only */ }
}

/** The first of a hint's papers that can be bought today, with its link; a host's own pick goes first. */
function bcsNextStepPaper(ids, current, linkOpts, preferred) {
  const papers = linkOpts.papers ?? BCS_PAPERS;
  const order = preferred ? [preferred, ...ids] : ids;
  for (const id of order) {
    const href = bcsPaperLink(id, current, linkOpts);
    if (href) return { paper: bcsPaperById(id, papers), href };
  }
  return null;
}

/**
 * Resolve a hint for the tool it runs in: { id, text, cta, href, target, paper } or null when it shouldn't
 * show (unknown, meant for another tool, closed before, or its target can't be reached today).
 * options: lang, utm, storage, paper (the paper the user picked, tried first; its id or the tool's own id),
 * and for tests: steps, tools, papers, shopOpen.
 */
export function bcsNextStepFor(hintId, current, options = {}) {
  const { lang = 'en', steps = BCS_NEXT_STEPS, storage, paper: preferred } = options;
  const step = steps[hintId];
  if (!step || (step.in && !step.in.includes(current))) return null;
  if (bcsNextStepClosed(hintId, storage)) return null;
  const linkOpts = { ...options, campaign: hintId };
  const l = bcsNextStepLang(lang);
  let href = null;
  let paper = null;
  if (step.target.papers) {
    const found = bcsNextStepPaper(step.target.papers, current, linkOpts, preferred);
    if (found) ({ href, paper } = found);
  } else {
    href = bcsToolHintLink(step.target.tool, current, linkOpts);
  }
  if (!href) return null;
  const text = bcsNextStepText(step.text, l).replaceAll('{paper}', paper?.name ?? '');
  return { id: hintId, text, cta: bcsNextStepText(step.cta, l), href, target: step.target, paper };
}

function bcsNextStepEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Show one hint. options:
 *   hint      the hint id (a key of BCS_NEXT_STEPS), required
 *   current   id of the tool it runs in, required
 *   mount     element to append to, required (hints sit next to the moment they belong to)
 *   lang, utm, onOpen(url, hint), storage, and for tests: steps, tools, papers, shopOpen
 * Returns { element, setLanguage(lang), destroy } or null when the hint shouldn't show.
 */
export function bcsNextStepMount(options) {
  const { hint, current, mount, lang = 'en', onOpen, storage } = options ?? {};
  if (!hint || !current) throw new Error('bcsNextStepMount: pass "hint" and "current".');
  if (!mount) throw new Error('bcsNextStepMount: pass the element to show it in as "mount".');
  if (onOpen !== undefined && typeof onOpen !== 'function') throw new Error('bcsNextStepMount: onOpen must be a function.');
  const first = bcsNextStepFor(hint, current, options);
  if (!first) return null;
  const doc = mount.ownerDocument;

  const root = bcsNextStepEl(doc, 'aside', 'bcs-next-step');
  root.dataset.hint = hint;
  const text = bcsNextStepEl(doc, 'span', 'bcs-next-step__text', first.text);
  const link = bcsNextStepEl(doc, 'a', 'bcs-next-step__link', first.cta);
  link.href = first.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (onOpen) link.addEventListener('click', (e) => { e.preventDefault(); onOpen(link.href, hint); });
  const close = bcsNextStepEl(doc, 'button', 'bcs-next-step__close', '×');
  close.type = 'button';
  const labelFor = (l) => bcsNextStepText(BCS_NEXT_STEP_LABELS.close, bcsNextStepLang(l));
  close.setAttribute('aria-label', labelFor(lang));
  root.setAttribute('aria-label', bcsNextStepText(BCS_NEXT_STEP_LABELS.region, bcsNextStepLang(lang)));
  root.append(text, ' ', link, close);

  const destroy = () => root.remove();
  close.addEventListener('click', () => { bcsNextStepClose(hint, storage); destroy(); });
  mount.append(root);

  const setLanguage = (nextLang) => {
    const next = bcsNextStepFor(hint, current, { ...options, lang: nextLang, storage: null });
    if (!next) return;
    text.textContent = next.text;
    link.textContent = next.cta;
    link.href = next.href;
    close.setAttribute('aria-label', labelFor(nextLang));
    root.setAttribute('aria-label', bcsNextStepText(BCS_NEXT_STEP_LABELS.region, bcsNextStepLang(nextLang)));
  };
  return { element: root, setLanguage, destroy };
}
