// "More tools from Blackcore Supply": the shared Blackcore panel (renderer/vendor/bcs-tools/, unmodified), mounted
// inline in the footer with no UTM tags. Links go through api.site.open, which takes the tool's
// /downloads/#<id> entry on blackcoresupply.com; the panel's onOpen hook hands us each link.
import { bcsToolsMount } from '../vendor/bcs-tools/bcs-tools.js';
import { bcsNextStepMount } from '../vendor/bcs-tools/bcs-next-step.js';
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

// The owner's pick (5 Dec, funnel plan item 13): one line pointing to Cardscale after an envelope is made, and
// no paper link. The shared module keeps it hidden until Cardscale is live on the downloads page, and for
// good once the user closes it. Its link is /downloads/#cardscale, which main's site.open accepts.
export const NEXT_STEP_HINT = 'sns-scans-cardscale';

/** Show the Cardscale line in host; null when it shouldn't show. overrides: test data (tools, storage). */
export function mountNextStep(host, overrides = {}) {
  if (!host) return null;
  return bcsNextStepMount({
    hint: NEXT_STEP_HINT, current: CURRENT_TOOL, mount: host, utm: false,
    onOpen: (url) => { openSitePath(sitePath(url)).catch(err => toast(err.message, true)); },
    ...overrides,
  });
}
