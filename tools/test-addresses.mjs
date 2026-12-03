// Return address book, the upgrade seed from v0.2 settings, terms acceptance, and telling the
// sender from the recipient on Cardmarket envelopes when there are several return addresses.
// Throwaway database and synthetic fixtures only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { analyseEnvelope, senderMatch, senderMatchers } from '../renderer/lib/envelope.js';
import { findEnvelopes } from './locate.mjs';
import { FIXTURE_SENDER } from './fixtures/sender.mjs';

const require = createRequire(import.meta.url);
const db = require('../electron/db.js');
const { TERMS_VERSION } = require('../electron/site.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-addr-'));

// Invented addresses, none of them real.
const SHOP = { label: 'Shop', name: 'Example Cards SARL', line1: '4 Rue Fictive du Test', postcode: '13001', city: 'Marseille' };
const HOME = { label: 'Home', name: FIXTURE_SENDER.name, line1: FIXTURE_SENDER.street,
               postcode: FIXTURE_SENDER.postcode, city: FIXTURE_SENDER.city };

/* ---------------- upgrade seed ---------------- */
{
  // A v0.2 install: sender name and postcode in settings, no address book yet.
  const dir = path.join(TMP, 'upgrade');
  db.init(dir);
  db.setSettings({ sender_name: 'Old Seller', sender_postcode: '33000', return_addresses_seeded: '0' });
  db.raw().exec('DELETE FROM return_addresses');
  db.close();
  db.init(dir);
  const list = db.listAddresses();
  check('upgrade: one default address seeded from the old settings',
    list.length === 1 && list[0].is_default === 1 && list[0].name === 'Old Seller' && list[0].postcode === '33000',
    JSON.stringify(list.map(a => [a.name, a.postcode, a.is_default])));
  check('upgrade: the seeded address keeps empty street and city for the user to fill in',
    list[0].line1 === '' && list[0].city === '');
  db.removeAddress(list[0].id);
  db.close();
  db.init(dir);
  check('upgrade: seeding happens once; a deleted seed does not come back', db.listAddresses().length === 0);
  db.close();

  const fresh = path.join(TMP, 'fresh');
  db.init(fresh);
  check('fresh install: no address is invented', db.listAddresses().length === 0);
  check('fresh install: the stamp prints at its own size (100%) by default', db.getSettings().stamp_scale_pct === '100');
  db.setSettings({ sender_name: 'Later Seller' });   // entered in the v0.2 banner after first launch
  db.close();
  db.init(fresh);
  check('fresh install: a name entered later is seeded on the next launch',
    db.listAddresses().length === 1 && db.listAddresses()[0].name === 'Later Seller');
  db.close();
}

/* ---------------- address book ---------------- */
db.init(path.join(TMP, 'book'));
{
  check('validation: a name is required', /name/i.test(throws(() => db.saveAddress({ ...SHOP, name: ' ' })) || ''));
  check('validation: a street is required', /street/i.test(throws(() => db.saveAddress({ ...SHOP, line1: '' })) || ''));
  check('validation: a French postcode has five digits', /five digits/.test(throws(() => db.saveAddress({ ...SHOP, postcode: '1300' })) || ''));
  check('validation: country is a two-letter code', /two-letter/.test(throws(() => db.saveAddress({ ...SHOP, country_code: 'France' })) || ''));
  check('validation: over-long lines are refused', /too long/.test(throws(() => db.saveAddress({ ...SHOP, line1: 'x'.repeat(61) })) || ''));
  check('validation: nothing was saved by the refused attempts', db.listAddresses().length === 0);

  const shop = db.saveAddress(SHOP);
  check('the first address becomes the default', shop.is_default === 1 && shop.country_code === 'FR');
  check('the default is mirrored into the old sender settings',
    db.getSettings().sender_name === SHOP.name && db.getSettings().sender_postcode === SHOP.postcode);
  const home = db.saveAddress({ ...HOME, line2: '  Bât   B  ' });
  check('a second address is not the default', home.is_default === 0);
  check('whitespace is tidied', home.line2 === 'Bât B');
  const unlabelled = db.saveAddress({ ...SHOP, label: '', name: 'Third Name', line1: '1 Rue Fictive Trois' });
  check('a missing label falls back to the name', unlabelled.label === 'Third Name');
  check('three addresses listed, default first', db.listAddresses().length === 3 && db.listAddresses()[0].id === shop.id);

  const edited = db.saveAddress({ ...home, city: 'Paris 1er' });
  check('saving with an id updates in place', edited.id === home.id && edited.city === 'Paris 1er' && db.listAddresses().length === 3);
  check('updating an unknown id is refused', /not found/.test(throws(() => db.saveAddress({ ...SHOP, id: 9999 })) || ''));

  db.setDefaultAddress(home.id);
  check('setDefault moves the default', db.getAddress(home.id).is_default === 1 && db.getAddress(shop.id).is_default === 0);
  check('exactly one default', db.listAddresses().filter(a => a.is_default).length === 1);
  check('the old sender settings follow the default', db.getSettings().sender_name === HOME.name);
  check('setDefault on an unknown id is refused', /not found/.test(throws(() => db.setDefaultAddress(9999)) || ''));

  check('removing the default promotes another', db.removeAddress(home.id) === true
    && db.listAddresses().filter(a => a.is_default).length === 1 && !db.getAddress(home.id));
  check('removing an unknown id returns false', db.removeAddress(9999) === false);
  db.removeAddress(unlabelled.id);
  db.saveAddress({ ...HOME, city: 'Paris' });
  check('save with is_default makes it the default', db.saveAddress({ ...SHOP, name: 'Fourth', line1: '9 Rue', is_default: true }).is_default === 1
    && db.listAddresses().filter(a => a.is_default).length === 1);
  check('settings never store the address book', (() => { db.setSettings({ return_addresses: [{ x: 1 }] });
    return !('return_addresses' in db.getSettings()); })());
}

/* ---------------- terms ---------------- */
{
  const s0 = db.termsStatus(TERMS_VERSION);
  check('terms: nothing accepted on a new install', s0.acceptedVersion === null && s0.acceptedAt === null
    && s0.currentVersion === TERMS_VERSION && s0.accepted === false);
  check('terms: accepting an old version is refused', /not the current/.test(throws(() => db.acceptTerms('1999-01-01', TERMS_VERSION)) || ''));
  const s1 = db.acceptTerms(TERMS_VERSION, TERMS_VERSION);
  check('terms: the accepted version and time are stored', s1.acceptedVersion === TERMS_VERSION && s1.accepted
    && !Number.isNaN(Date.parse(s1.acceptedAt)));
  check('terms: a newer version needs accepting again', db.termsStatus('2099-01-01').accepted === false);
}

/* ---------------- sender matching with several addresses ---------------- */
{
  const m = senderMatchers({ return_addresses: [SHOP, HOME] });
  check('match: by name', senderMatch(HOME.name, m)?.kind === 'name');
  check('match: by street line', senderMatch(HOME.line1, m)?.kind === 'line1');
  check('match: postcode with the address\'s city', senderMatch(`${SHOP.postcode} ${SHOP.city}`, m)?.kind === 'postcode');
  check('match: the same postcode in another town is not the sender', senderMatch(`${SHOP.postcode} Aubagne`, m) === null);
  check('match: a longer name that only contains the sender\'s is not the sender',
    senderMatch('Alexandra Martinez', senderMatchers({ return_addresses: [{ name: 'Alex Martin' }] })) === null);
  check('match: accents and case do not matter', senderMatch('EXAMPLE CARDS SARL', m)?.kind === 'name'
    && senderMatch('Lucía García', senderMatchers({ return_addresses: [{ name: 'Lucia Garcia' }] }))?.kind === 'name');
  check('match: old single-address settings still work', senderMatch('75001 Paris', senderMatchers({ sender_postcode: '75001' }))?.kind === 'postcode');

  const envs = findEnvelopes(9);
  const bookFirst = { return_addresses: [{ id: 1, ...SHOP }, { id: 2, ...HOME }] };
  const unrelated = { return_addresses: [{ id: 1, ...SHOP }] };
  let ok = 0, okFallback = 0, idRight = 0;
  for (const f of envs) {
    const doc = await loadPdf(new Uint8Array(fs.readFileSync(f)));
    const a = await analyseEnvelope(doc, 0, bookFirst);
    const sender = (a.senderBlock?.text || []).join(' ');
    if (sender.includes(FIXTURE_SENDER.name) && !(a.recipientBlock?.text || []).join(' ').includes(FIXTURE_SENDER.name)
        && a.recipient.name && a.recipient.country) ok++;
    if (a.senderAddressId === 2) idRight++;
    const b = await analyseEnvelope(doc, 0, unrelated);
    if (b.recipient.name === a.recipient.name) okFallback++;
  }
  check('Cardmarket envelopes: the sender is found when it is the second saved address', ok === envs.length, `${ok}/${envs.length}`);
  check('Cardmarket envelopes: the matching address is reported', idRight === envs.length, `${idRight}/${envs.length}`);
  check('Cardmarket envelopes: same recipient when no saved address matches (topmost-block fallback)',
    okFallback >= envs.length - 1, `${okFallback}/${envs.length}`);
}

db.close();
fs.rmSync(TMP, { recursive: true, force: true });
/* audit K1: no name match, a customer in the same postcode and city as a saved address */
{
  const { analyseEnvelope: analyse } = await import('../renderer/lib/envelope.js');
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const d = await PDFDocument.create();
  const pg = d.addPage([459.21, 323.15]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  // the shop name is printed, the book only knows a personal name; same postcode and city
  ['Example Cards Shop', '33 Avenue Fictive du Commerce', '75002 PARIS'].forEach((t, i) => pg.drawText(t, { x: 22, y: 300 - i * 9, size: 7, font: f }));
  ['Camille Client', '9 Rue Fictive Ailleurs', '75011 PARIS', 'FRANCE'].forEach((t, i) => pg.drawText(t, { x: 200, y: 180 - i * 15, size: 12, font: f }));
  const settings = { return_addresses: [{ id: 7, name: 'Alex Personal', line1: '12 Rue Fictive Privée', postcode: '75011', city: 'Paris', country_code: 'FR' }] };
  const a = await analyse(await loadPdf(new Uint8Array(await d.save())), 0, settings);
  check('K1: without a name match the topmost block is the sender, not the customer sharing the postcode',
    a.recipient.name === 'Camille Client' && a.senderBlock && a.senderBlock.text.join(' ').includes('Example Cards Shop'),
    JSON.stringify({ recipient: a.recipient.name, sender: a.senderBlock && a.senderBlock.text }));
  check('K1: a postcode match on the customer does not claim a saved address for the envelope', a.senderAddressId === null || a.senderAddressId === 7);
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
