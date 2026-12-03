'use strict';
// La Poste tariffs effective 1 Jan 2026.
// Domestic prices are the "Mon Timbre en Ligne" (printed-at-home) rates, which is
// what most online sellers buy. International tracked is the online rate; international
// untracked is the counter/physical rate (no online equivalent published).
// Source: laposte.fr/tarif-lettre-verte, laposte.fr/tarif-lettre-suivie,
//         tarif-lettre.com/tarif-lettre-internationale-2026
// VERIFY BEFORE RELYING ON THESE FOR ACCOUNTING.

const PRODUCTS = [
  // id, label, scope, tracked, weight_g, price_cents, printable
  ['FR-LV-20',    'Lettre Verte 20g',                'domestic',      0, 20,   149, 1],
  ['FR-LV-100',   'Lettre Verte 100g',               'domestic',      0, 100,  297, 1],
  ['FR-LV-250',   'Lettre Verte 250g',               'domestic',      0, 250,  518, 1],
  ['FR-LV-500',   'Lettre Verte 500g',               'domestic',      0, 500,  721, 1],
  ['FR-LV-1000',  'Lettre Verte 1kg',                'domestic',      0, 1000, 914, 1],
  ['FR-LV-2000',  'Lettre Verte 2kg',                'domestic',      0, 2000, 1106, 1],

  ['FR-LVS-20',   'Lettre Verte Suivie 20g',         'domestic',      1, 20,   199, 1],
  ['FR-LVS-100',  'Lettre Verte Suivie 100g',        'domestic',      1, 100,  347, 1],
  ['FR-LVS-250',  'Lettre Verte Suivie 250g',        'domestic',      1, 250,  568, 1],
  ['FR-LVS-500',  'Lettre Verte Suivie 500g',        'domestic',      1, 500,  771, 1],
  ['FR-LVS-1000', 'Lettre Verte Suivie 1kg',         'domestic',      1, 1000, 964, 1],
  ['FR-LVS-2000', 'Lettre Verte Suivie 2kg',         'domestic',      1, 2000, 1156, 1],

  ['INT-L-20',    'Lettre Internationale 20g',       'international', 0, 20,   225, 0],
  ['INT-L-100',   'Lettre Internationale 100g',      'international', 0, 100,  485, 0],
  ['INT-L-250',   'Lettre Internationale 250g',      'international', 0, 250,  1165, 0],
  ['INT-L-500',   'Lettre Internationale 500g',      'international', 0, 500,  1660, 0],
  ['INT-L-2000',  'Lettre Internationale 2kg',       'international', 0, 2000, 3170, 0],

  ['INT-LS-20',   'Lettre Internationale Suivie 20g',  'international', 1, 20,   499, 1],
  ['INT-LS-100',  'Lettre Internationale Suivie 100g', 'international', 1, 100,  750, 1],
  ['INT-LS-250',  'Lettre Internationale Suivie 250g', 'international', 1, 250,  1409, 1],
  ['INT-LS-500',  'Lettre Internationale Suivie 500g', 'international', 1, 500,  1899, 1],
  ['INT-LS-2000', 'Lettre Internationale Suivie 2kg',  'international', 1, 2000, 3359, 1],
];

// Country name (as printed on Cardmarket envelopes, any language) -> ISO code
const COUNTRIES = {
  'FRANCE': 'FR', 'FRANCIA': 'FR', 'FRANKREICH': 'FR', 'FRANKRIJK': 'FR',
  'GERMANY': 'DE', 'DEUTSCHLAND': 'DE', 'ALLEMAGNE': 'DE', 'GERMANIA': 'DE', 'DUITSLAND': 'DE',
  'ITALY': 'IT', 'ITALIA': 'IT', 'ITALIE': 'IT', 'ITALIEN': 'IT',
  'SPAIN': 'ES', 'ESPANA': 'ES', 'ESPAÑA': 'ES', 'ESPAGNE': 'ES', 'SPANIEN': 'ES',
  'DENMARK': 'DK', 'DANMARK': 'DK', 'DANEMARK': 'DK', 'DÄNEMARK': 'DK',
  'NETHERLANDS': 'NL', 'NEDERLAND': 'NL', 'PAYS-BAS': 'NL', 'NIEDERLANDE': 'NL',
  'BELGIUM': 'BE', 'BELGIQUE': 'BE', 'BELGIE': 'BE', 'BELGIË': 'BE', 'BELGIEN': 'BE',
  'AUSTRIA': 'AT', 'OSTERREICH': 'AT', 'ÖSTERREICH': 'AT', 'AUTRICHE': 'AT',
  'PORTUGAL': 'PT', 'POLAND': 'PL', 'POLSKA': 'PL', 'POLOGNE': 'PL', 'POLEN': 'PL',
  'SWEDEN': 'SE', 'SVERIGE': 'SE', 'SUEDE': 'SE', 'SUÈDE': 'SE', 'SCHWEDEN': 'SE',
  'FINLAND': 'FI', 'SUOMI': 'FI', 'FINLANDE': 'FI',
  'IRELAND': 'IE', 'IRLANDE': 'IE', 'IRLAND': 'IE',
  'CZECH REPUBLIC': 'CZ', 'CZECHIA': 'CZ', 'CESKA REPUBLIKA': 'CZ', 'TSCHECHIEN': 'CZ',
  'SLOVAKIA': 'SK', 'SLOVENSKO': 'SK', 'SLOVAQUIE': 'SK',
  'SLOVENIA': 'SI', 'SLOVENIJA': 'SI', 'HUNGARY': 'HU', 'MAGYARORSZAG': 'HU', 'HONGRIE': 'HU',
  'ROMANIA': 'RO', 'ROUMANIE': 'RO', 'BULGARIA': 'BG', 'BULGARIE': 'BG',
  'GREECE': 'GR', 'GRECE': 'GR', 'GRÈCE': 'GR', 'GRIECHENLAND': 'GR',
  'CROATIA': 'HR', 'HRVATSKA': 'HR', 'CROATIE': 'HR',
  'LUXEMBOURG': 'LU', 'LITHUANIA': 'LT', 'LATVIA': 'LV', 'ESTONIA': 'EE',
  'CYPRUS': 'CY', 'MALTA': 'MT',
  // Non-EU: flagged as counter-only
  'UNITED KINGDOM': 'GB', 'GREAT BRITAIN': 'GB', 'ROYAUME-UNI': 'GB', 'ENGLAND': 'GB',
  'SWITZERLAND': 'CH', 'SUISSE': 'CH', 'SCHWEIZ': 'CH',
  'NORWAY': 'NO', 'NORGE': 'NO', 'NORVEGE': 'NO',
  'UNITED STATES': 'US', 'USA': 'US', 'ETATS-UNIS': 'US', 'CANADA': 'CA',
  'JAPAN': 'JP', 'AUSTRALIA': 'AU', 'BRAZIL': 'BR', 'BRASIL': 'BR',
};

const EU = new Set(['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT',
                    'LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE']);

// The name printed as the last line of an address created in the app (mode B), in English
// capitals, which La Poste accepts for international letters. Only destinations that can be
// stamped are listed: everything else is counter-only.
const COUNTRY_NAMES = {
  AT: 'AUSTRIA', BE: 'BELGIUM', BG: 'BULGARIA', HR: 'CROATIA', CY: 'CYPRUS', CZ: 'CZECHIA',
  DK: 'DENMARK', EE: 'ESTONIA', FI: 'FINLAND', FR: 'FRANCE', DE: 'GERMANY', GR: 'GREECE',
  HU: 'HUNGARY', IE: 'IRELAND', IT: 'ITALY', LV: 'LATVIA', LT: 'LITHUANIA', LU: 'LUXEMBOURG',
  MT: 'MALTA', NL: 'NETHERLANDS', PL: 'POLAND', PT: 'PORTUGAL', RO: 'ROMANIA', SK: 'SLOVAKIA',
  SI: 'SLOVENIA', ES: 'SPAIN', SE: 'SWEDEN',
};

// The app assumes you ship from France. Anything outside the EU is flagged as counter-only
// (customs form needed), so it is never stamped automatically.
const COUNTER_ONLY = (code) => code !== 'FR' && !EU.has(code);

function normaliseCountry(raw) {
  if (!raw) return null;
  const key = String(raw).trim().toUpperCase().replace(/\s+/g, ' ');
  if (COUNTRIES[key]) return COUNTRIES[key];
  // strip accents and retry
  const flat = key.normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (COUNTRIES[flat]) return COUNTRIES[flat];
  if (/^[A-Z]{2}$/.test(key)) return key;
  return null;
}

module.exports = { PRODUCTS, COUNTRIES, COUNTRY_NAMES, EU, COUNTER_ONLY, normaliseCountry };
