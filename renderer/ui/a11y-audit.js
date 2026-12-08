// Accessibility and speed checks for the scripted UI run (npm run test:ui) only. Nothing here runs in normal use.
// Contrast follows WCAG 2.2 (4.5:1 for text, 3:1 for large text and focus rings), names follow the accessible-name
// rules in their simple form (text, aria-label, aria-labelledby, title, a <label>), frames are timed with rAF.

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/** sRGB colour string -> [r, g, b, a] (0-255, alpha 0-1). Handles rgb() and rgba() as getComputedStyle gives them. */
function rgba(str) {
  const m = String(str).match(/rgba?\(([^)]+)\)/);
  if (!m) return [0, 0, 0, 0];
  const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
}
const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** WCAG contrast ratio between two opaque colours. */
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1); };

/**
 * The colour actually behind an element. Uses what is painted under its centre (elementsFromPoint), so a sibling
 * drawn behind it (the segmented control's sliding fill) counts; falls back to its ancestors when off screen.
 */
function backdrop(el) {
  let r = el.getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight) { el.scrollIntoView({ block: 'center' }); r = el.getBoundingClientRect(); }
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const onScreen = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight;
  const stack = onScreen ? document.elementsFromPoint(cx, cy) : [];
  const at = stack.indexOf(el);
  const chain = at >= 0 ? stack.slice(at) : (() => { const a = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) a.push(n); return a; })();
  const layers = [];
  for (const n of chain) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;   // gradients and images: not judged here
    const c = rgba(cs.backgroundColor);
    const o = Number(cs.opacity);
    if (c[3] > 0) { layers.push([c[0], c[1], c[2], c[3] * o]); if (c[3] * o >= 1) break; }
  }
  let out = rgba(getComputedStyle(document.body).backgroundColor);
  for (let i = layers.length - 1; i >= 0; i--) out = over(layers[i], out);
  return out;
}

/**
 * The ring a keyboard user would see. Focus set from a script only matches :focus-visible when Chromium thinks
 * the keyboard is in use, so when it does not match, the :focus-visible and :focus rules that apply are read from
 * the style sheets in order (later wins) and their var()s resolved.
 */
function keyboardRing(el) {
  const cs = getComputedStyle(el);
  if (el.matches(':focus-visible')) return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0, color: cs.outlineColor, shadow: cs.boxShadow };
  const root = getComputedStyle(document.documentElement);
  const resolve = (v) => String(v || '').replace(/var\((--[\w-]+)\)/g, (_, k) => root.getPropertyValue(k).trim());
  // A probe takes every matching rule's outline and box-shadow in order; its computed style is the ring.
  const probe = document.createElement('span');
  probe.style.cssText = `position:fixed;left:-99px;top:0;outline:${cs.outline};box-shadow:${cs.boxShadow}`;
  const props = ['outline', 'outline-style', 'outline-width', 'outline-color', 'box-shadow'];
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules && !rule.selectorText) {
        if (!rule.media || matchMedia(rule.media.mediaText).matches) walk(rule.cssRules);
        continue;
      }
      if (!rule.selectorText || !/:focus/.test(rule.selectorText)) continue;
      // A hidden test window never has focus, so :focus itself never matches there: judge the rest of the selector.
      const sel = rule.selectorText.split(',').map(x => x.replace(/:focus(-visible)?(?![-\w])/g, '').trim() || '*').join(',');
      let hit = false; try { hit = el.matches(sel); } catch { hit = false; }
      if (!hit) continue;
      for (const p of props) { const v = rule.style.getPropertyValue(p); if (v) probe.style.setProperty(p, resolve(v)); }
    }
  };
  for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch { /* other origin */ } }
  document.body.appendChild(probe);
  const ps = getComputedStyle(probe);
  const ring = { style: ps.outlineStyle, width: parseFloat(ps.outlineWidth) || 0, color: ps.outlineColor, shadow: ps.boxShadow };
  probe.remove();
  return ring;
}

const visible = (el) => {
  if (!el.isConnected || el.closest('.hidden, [hidden], [aria-hidden="true"]')) return false;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
};
const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`;

/** Every visible element with its own text, checked against what is behind it. */
export function contrastScan(root = document.body) {
  const failures = [], seen = new Set();
  let checked = 0, min = Infinity, minAt = '';
  for (const el of root.querySelectorAll('*')) {
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own || !visible(el) || el.closest('svg, canvas')) continue;
    // Disabled controls are exempt in WCAG 1.4.3.
    if (el.closest('button:disabled, input:disabled, select:disabled')) continue;
    const cs = getComputedStyle(el);
    const bg = backdrop(el);
    if (!bg) continue;
    const fg = over(rgba(cs.color), bg);
    const r = ratio(fg, bg);
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    const need = large ? 3 : 4.5;
    checked++;
    if (r < min) { min = r; minAt = describe(el); }
    const key = `${describe(el)}|${cs.color}`;
    if (r < need && !seen.has(key)) {
      seen.add(key);
      failures.push({ at: describe(el), text: el.textContent.trim().slice(0, 40), ratio: Number(r.toFixed(2)), need, fg: cs.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})` });
    }
  }
  return { checked, min: Number((min === Infinity ? 0 : min).toFixed(2)), minAt, failures };
}

/** Accessible name in its simple form. */
export function accessibleName(el) {
  const by = el.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
  if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
  if (el.labels && el.labels.length) return [...el.labels].map(l => l.textContent).join(' ').trim();
  const t = (el.innerText || el.textContent || '').trim();
  if (t && !/^(input|select|textarea)$/i.test(el.tagName)) return t;
  return (el.getAttribute('title') || '').trim();
}

/** Visible controls without a name, and any positive tabindex (it breaks the reading order). */
export function nameScan(root = document.body) {
  const missing = [], positive = [];
  let checked = 0;
  for (const el of root.querySelectorAll(`${FOCUSABLE}, [role="button"], [role="radio"], [role="tab"], [role="switch"]`)) {
    if (!visible(el) || el.type === 'hidden' || el.getAttribute('tabindex') === '-1' && !el.matches('button, input, select, textarea, [role]')) continue;
    checked++;
    if (!accessibleName(el)) missing.push(describe(el));
    if (Number(el.getAttribute('tabindex')) > 0) positive.push(describe(el));
  }
  return { checked, missing, positive };
}

/**
 * Focus each reachable control and check a ring is drawn and can be seen: an outline of at least 3:1 against
 * what is behind it, or a box-shadow ring (WCAG 2.4.7, 2.4.11, 1.4.11).
 */
export function focusScan(root = document.body) {
  const weak = [];
  let checked = 0;
  const keep = document.activeElement;
  for (const el of root.querySelectorAll(FOCUSABLE)) {
    if (!visible(el) || el.tabIndex < 0 || el.disabled) continue;
    el.focus();
    if (document.activeElement !== el) continue;
    checked++;
    const ring = keyboardRing(el);
    const hasOutline = ring.style !== 'none' && ring.width >= 1.5;
    const hasShadow = ring.shadow && ring.shadow !== 'none';
    const bg = backdrop(el.parentElement || el) || [10, 10, 12, 1];
    const r = hasOutline ? ratio(over(rgba(ring.color), bg), bg) : 0;
    if (!(hasOutline && r >= 3) && !hasShadow) weak.push(`${describe(el)} (${hasOutline ? `ring ${r.toFixed(2)}:1` : 'no ring'})`);
  }
  if (keep && keep.focus) keep.focus();
  return { checked, weak };
}

/**
 * Time frames while `run` plays: rAF intervals in ms. A frame over 25 ms is a dropped frame at 60 Hz.
 * Returns { frames, p50, p95, max, dropped, fps }.
 */
export async function frameStats(run, ms = 900) {
  const gaps = [];
  let last = 0, live = true;
  const tick = (t) => { if (last) gaps.push(t - last); last = t; if (live) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  await new Promise(r => setTimeout(r, 50));
  await run();
  await new Promise(r => setTimeout(r, ms));
  live = false;
  const s = [...gaps].sort((a, b) => a - b);
  const q = (p) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
  const total = gaps.reduce((a, b) => a + b, 0);
  return { frames: gaps.length, p50: Number(q(0.5).toFixed(1)), p95: Number(q(0.95).toFixed(1)), max: Number((s[s.length - 1] || 0).toFixed(1)),
    dropped: gaps.filter(g => g > 25).length, fps: total ? Number((gaps.length * 1000 / total).toFixed(0)) : 0 };
}
