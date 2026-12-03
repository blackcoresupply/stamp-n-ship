'use strict';
// The web pages the app may open in the user's browser (v0.4): a few named Blackcore Supply
// targets, a tool's entry on the downloads page, and the download page of an update. Nothing
// else. Kept free of Electron so it can be tested on plain Node.
const { cleanPage } = require('./updates');

const SITE_ORIGIN = 'https://blackcoresupply.com';
/** Named targets for the Blackcore Supply buttons. 'update' is the feed's download page. */
const TARGETS = Object.freeze({
  home: 'https://blackcoresupply.com/',
  supplies: 'https://blackcoresupply.com/#shop',
  tools: 'https://blackcoresupply.com/downloads/',
  community: 'https://www.reddit.com/r/blackcoresupply/',
});
const TARGET_NAMES = [...Object.keys(TARGETS), 'update'];
// The shared "More tools from Blackcore Supply" panel links to a tool's entry on the downloads
// page, /downloads/#<tool-id> (the path, or the full address).
const DOWNLOADS_ANCHOR = /^(?:https:\/\/blackcoresupply\.com)?\/downloads\/#([a-z0-9-]{1,40})$/;

const refused = (input) => new Error(`Refused to open "${String(input).slice(0, 80)}": only the Blackcore Supply pages the app knows can be opened.`);

/**
 * The URL to open, or an Error explaining the refusal. Accepts:
 * - a target name: home, supplies, tools, community, update (update = updatePage, the download
 *   page from the update feed, which must be on blackcoresupply.com);
 * - /downloads/#<tool-id> (or the full address), for the tools panel;
 * - exactly one of the target addresses (a link in the window that points at one).
 * Anything else is refused: other paths, hosts, queries, fragments, http.
 */
function siteTarget(input, { updatePage = null } = {}) {
  if (typeof input !== 'string' || !input || input.length > 200) return refused(input);
  if (input === 'update') {
    const page = cleanPage(updatePage);
    return page || new Error('There is no download page yet: check for updates first.');
  }
  if (Object.prototype.hasOwnProperty.call(TARGETS, input)) return TARGETS[input];
  const anchor = input.match(DOWNLOADS_ANCHOR);
  if (anchor) return `${SITE_ORIGIN}/downloads/#${anchor[1]}`;
  if (Object.values(TARGETS).includes(input)) return input;
  return refused(input);
}

// Bump when the Terms or Privacy text changes in a way users must accept again.
const TERMS_VERSION = '2026-12-01';

module.exports = { SITE_ORIGIN, TARGETS, TARGET_NAMES, siteTarget, TERMS_VERSION };
