// "More tools from Blackcore Supply": the shared Blackcore panel (renderer/vendor/bcs-tools/, unmodified), mounted
// inline in the footer with no UTM tags. Links go through api.site.open, which takes the tool's
// /downloads/#<id> entry on blackcoresupply.com; the panel's onOpen hook hands us each link.
import { bcsToolsMount } from '../vendor/bcs-tools/bcs-tools.js';
import { xapi } from './backend.js';
import { toast } from './core.js';

export const CURRENT_TOOL = 'stamp-n-ship';

/** The site path for a link: '/downloads/#inkdial'. */
export const sitePath = (url) => { const u = new URL(url); return u.pathname + u.hash; };

// The opener is swappable so test:ui can check the path without launching a browser.
let opener = (path) => xapi.site.open(path);
export const setToolOpener = (fn) => { opener = fn; };

/** Open a tool's /downloads/#<id> entry; main refuses anything else (no fallback, audit N32). */
export async function openSitePath(path) {
  await opener(path);
}

export function mountMoreTools(host) {
  const panel = bcsToolsMount({
    current: CURRENT_TOOL, mount: host, placement: 'inline', utm: false,
    onOpen: (url) => { panel.close(); openSitePath(sitePath(url)).catch(err => toast(err.message, true)); },
  });
  return panel;
}
