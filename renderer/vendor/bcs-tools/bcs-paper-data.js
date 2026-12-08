// The Blackcore Supply papers, for every free tool that suggests or lists them.
// Source: copy/paper-catalogue-for-apps-2026-12-05.md. Names are exactly as on the site and invoice.
// No weights or thicknesses here (Legal). Status changes are one line: a paper's `status`, or BCS_SHOP_OPEN.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.

/** Flip to true the day the shop takes orders. Until then no paper gets a buy link, whatever its status. */
export const BCS_SHOP_OPEN = false;

/** Each paper's link is its row on the shop page (the row opens and selects it). */
export const BCS_PAPER_SHOP_URL = 'https://blackcoresupply.com/';

/**
 * status: 'available' (can be bought once the shop is open), 'pre-order', 'soon' (name only, no link),
 * 'dev' (in development: never listed). Only 'available' papers get a buy link (catalogue, 5 Dec).
 * appIds: the ids the tools already use for this paper (UV Texture Studio's foil picker says holo for Rainbow Holo).
 */
export const BCS_PAPERS = [
  { id: 'BLK', appIds: ['plain'], row: 'BLK', code: 'BCS-01', name: 'Black Core Cardstock, Satin', status: 'pre-order', image: 'black-core.webp' },
  { id: 'BKH', appIds: [], row: 'BLK', code: 'BCS-01.1', name: 'Black Core Cardstock, Heavy', status: 'soon', image: 'black-core-heavy.webp' },
  { id: 'BKL', appIds: [], row: 'BLK', code: 'BCS-01.2', name: 'Black Core Cardstock, Lustre', status: 'soon', image: 'black-core-lustre.webp' },
  { id: 'WSG', appIds: [], row: 'BLK', code: 'BCS-01.3', name: 'White Core Cardstock, Semi-Gloss', status: 'soon', image: 'white-semi-gloss.webp' },
  { id: 'FOIL', appIds: ['rainbow', 'holo'], row: 'FOIL', code: 'BCS-02', name: 'Rainbow Holo', status: 'pre-order', image: 'rainbow-holo.webp' },
  { id: 'SRG', appIds: ['surge'], row: 'SRG', code: 'BCS-03', name: 'Surge Foil', status: 'available', image: 'surge.webp' },
  { id: 'TWL', appIds: ['twill'], row: 'TWL', code: 'BCS-04', name: 'Twill Foil', status: 'available', image: 'twill.webp' },
  { id: 'DBL', appIds: [], row: 'DBL', code: 'BCS-05', name: 'Double Mirror Foil', status: 'soon', image: 'double-mirror.webp' },
  { id: 'GLD', appIds: [], row: 'GLD', code: 'BCS-10', name: 'Gold Mirror Foil', status: 'soon', image: 'gold-mirror.webp' },
  { id: 'BGD', appIds: ['brushed'], row: 'BGD', code: 'BCS-11', name: 'Brushed Gold Foil', status: 'soon', image: 'brushed-gold.webp' },
  { id: 'HAL', appIds: [], row: null, code: 'BCS-06', name: 'Halo', status: 'dev', image: 'halo.webp' },
  { id: 'FRC', appIds: [], row: null, code: 'BCS-07', name: 'Fractured', status: 'dev', image: 'fractured.webp' },
  { id: 'FCT', appIds: [], row: null, code: 'BCS-08', name: 'Facet', status: 'dev', image: 'facet.webp' },
  { id: 'GLX', appIds: [], row: null, code: 'BCS-09', name: 'Galaxy', status: 'dev', image: 'galaxy.webp' },
];

/** The words around a paper, as the site says them (storefront i18n.js: soon, preorder.status, concept.labelPlain). */
export const BCS_PAPER_LABELS = {
  en: { available: 'Available', 'pre-order': 'Pre-order', soon: 'Coming soon', buy: 'Get this paper', render: 'Render. Actual sheet might differ.' },
  fr: { available: 'Disponible', 'pre-order': 'Précommande', soon: 'Bientôt', buy: 'Voir ce papier', render: 'Rendu. La feuille réelle peut différer.' },
  de: { available: 'Verfügbar', 'pre-order': 'Vorbestellung', soon: 'Demnächst', buy: 'Dieses Papier ansehen', render: 'Rendering. Das echte Blatt kann abweichen.' },
};
