// Blackcore Supply links: the rail byline, the rail links and the Dashboard panel. In the app window only,
// never on anything printed (Legal). site.open takes a name: 'home', 'supplies', 'tools', 'community' or
// 'update' (docs/IPC.md); main opens only those pages.
import { $$, toast } from './core.js';

// Swappable so test:ui can check what would open without launching a browser.
let opener = (target) => api.site.open(target);
export const setBcsOpener = (fn) => { opener = fn; };

/** Open one of Blackcore Supply's pages (or its community) in the user's browser. */
export const openBcs = (name) => opener(name);

export function wireBrand() {
  const go = (name) => openBcs(name).catch(e => toast(e.message, true));
  $$('[data-bcs]').forEach(b => { b.onclick = () => go(b.dataset.bcs); });
  const rail = document.getElementById('railBcs');
  if (rail) rail.onclick = () => go('home');
}
