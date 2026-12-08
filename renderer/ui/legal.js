// Terms, Privacy and Licences. The wording follows checked legal facts about the app (1 Dec 2026).
// Terms and Privacy come in English and French: the users are French sellers.
import { esc, toast } from './core.js';

export const HOLDER = 'Blackcore Supply';
export const CONTACT = 'hello@blackcoresupply.com';
const YEAR = '2026';

/** Privacy changed on 3 Dec 2026 (the update check); Terms keep their own version (electron/site.js). Legal S3. */
export const PRIVACY_VERSION = '2026-12-03';

const NB = '\u00A0';   // espace insécable: before : and %, inside « »
const NNB = '\u202F';  // espace fine insécable: before ; ? !
/** French typography on a string (Legal T1). */
export const frType = (t) => String(t)
  .replace(/ ([:%])/g, `${NB}$1`).replace(/ ([;?!])/g, `${NNB}$1`)
  .replace(/« /g, `«${NB}`).replace(/ »/g, `${NB}»`);
/** Tagged template: typography on the fixed French text only, never on what is put in (paths, addresses). */
export const fr = (strings, ...vals) => strings.reduce((out, str, i) => out + frType(str) + (i < vals.length ? vals[i] : ''), '');

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** '2026-12-01' -> '1er décembre 2026'. Anything else is shown as it came. */
export function frDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = Number(m[3]);
  return `${d === 1 ? '1er' : d} ${MOIS[Number(m[2]) - 1]} ${m[1]}`;
}

const lang = (code, label, html) => `<section class="lang" lang="${code}"><div class="label">${label}</div>${html}</section>`;

/** The line every user agrees to: their postage, used once, checked by them. */
export const USAGE = {
  en: 'You buy the postage yourself, for your own letters. Each stamp is used once. You check that the postage matches each letter’s weight and destination. Keep your stamps on one computer. Don’t import the same sheet on another computer: the app can’t see what another computer printed.',
  fr: frType('Vous achetez vous-même l’affranchissement, pour vos propres envois. Chaque timbre ne sert qu’une fois. Vous vérifiez que l’affranchissement correspond au poids et à la destination de chaque lettre. Gardez vos timbres sur un seul ordinateur. N’importez pas la même planche sur un autre ordinateur : l’application ne peut pas savoir ce qu’un autre ordinateur a imprimé.'),
};

export function termsHtml(version) {
  const v = version ? `<p class="muted">Version ${esc(version)}</p>` : '';
  const vf = version ? `<p class="muted">Version du ${esc(frDate(version))}</p>` : '';
  return `<div class="doc">${lang('en', 'English', `${v}
    <h3>Who makes it</h3>
    <p>Stamp’n’ship is made by ${HOLDER}, EI, SIRET 948 393 400 00023, Montpellier, France. Contact: ${CONTACT}.
       The full legal notice is on blackcoresupply.com.</p>
    <h3>Free, under the MIT licence</h3>
    <p>The app is free, with no account and no payment. You may use, copy, change and share it under the MIT licence
       (see <button class="link" data-doc="licences">Licences</button>).</p>
    <h3>Your postage</h3>
    <ul>
      <li>You buy the postage yourself, from your postal service, for your own letters.</li>
      <li>Each stamp is used once. The app will not place a stamp it has already used. Once a sheet’s stamps are all used, delete the sheet file.</li>
      <li>Keep your stamps on one computer. Don’t import the same sheet on another computer: the app can’t see what another computer printed.</li>
      <li>You check that the postage matches each letter: weight, size and destination. If a letter is short of postage, your postal service may return it or charge the difference and a fee, to you or to the recipient.</li>
      <li>By default a stamp prints at its original size on the sheet (100%). If you choose another size in Settings, check your postal service’s terms and the law where you post first.</li>
      <li>Check each envelope before you post it, and keep a backup of your data folder.</li>
    </ul>
    <h3>La Poste and Cardmarket</h3>
    <p>Stamp’n’ship and ${HOLDER} are not affiliated with, endorsed by or connected to La Poste or Cardmarket.
       Their names appear only to say what the app works with.</p>
    <h3>Liability</h3>
    <p>The app is offered as it is, with no promise that it suits a particular use. ${HOLDER} is not liable for indirect
       loss, for postage you lose, or for use of the app against these terms, except where the law does not allow this limit.</p>
    <h3>Law</h3>
    <p>French law applies. If you live in another EU country, you keep the protection its law gives you as a consumer,
       and you can bring a claim in the courts where you live.</p>
    <h3>Changes</h3>
    <p>If these terms change in a way that matters, the app shows them again before you carry on.</p>`)}
  ${lang('fr', 'Français', fr`${vf}
    <h3>Éditeur</h3>
    <p>Stamp’n’ship est édité par ${HOLDER}, EI, SIRET 948 393 400 00023, Montpellier, France. Contact : ${CONTACT}.
       Les mentions légales complètes figurent sur blackcoresupply.com.</p>
    <h3>Gratuite, sous licence MIT</h3>
    <p>L’application est gratuite, sans compte ni paiement. Vous pouvez l’utiliser, la copier, la modifier et la partager
       selon les termes de la licence MIT (voir <button class="link" data-doc="licences">Licences</button>).</p>
    <h3>Votre affranchissement</h3>
    <ul>
      <li>Vous achetez vous-même l’affranchissement auprès de votre service postal, pour vos propres envois.</li>
      <li>Chaque timbre ne sert qu’une fois. L’application ne réutilise jamais un timbre déjà placé. Une fois tous les timbres d’une planche utilisés, supprimez le fichier de la planche.</li>
      <li>Gardez vos timbres sur un seul ordinateur. N’importez pas la même planche sur un autre ordinateur : l’application ne peut pas savoir ce qu’un autre ordinateur a imprimé.</li>
      <li>Vous vérifiez que l’affranchissement correspond à chaque lettre : poids, format et destination. Si une lettre est insuffisamment affranchie, votre service postal peut la renvoyer ou réclamer la différence et des frais, à vous ou au destinataire.</li>
      <li>Par défaut, un timbre s’imprime à sa taille d’origine sur la planche (100 %). Si vous choisissez une autre taille dans Settings, vérifiez d’abord les conditions de votre service postal et la loi du lieu d’envoi.</li>
      <li>Vérifiez chaque enveloppe avant de l’envoyer et conservez une sauvegarde de votre dossier de données.</li>
    </ul>
    <h3>La Poste et Cardmarket</h3>
    <p>Stamp’n’ship et ${HOLDER} n’ont aucun lien avec La Poste ni avec Cardmarket, qui ne les approuvent ni ne les parrainent.
       Ces noms ne sont cités que pour indiquer avec quels services l’application fonctionne.</p>
    <h3>Responsabilité</h3>
    <p>L’application est fournie telle quelle, sans garantie d’adéquation à un usage particulier. Dans la limite permise par
       la loi, ${HOLDER} n’est pas responsable des préjudices indirects, de l’affranchissement perdu, ni des conséquences
       d’une utilisation contraire à ces conditions.</p>
    <h3>Droit applicable</h3>
    <p>Le droit français s’applique. Si vous résidez dans un autre pays de l’Union européenne, vous conservez la protection
       que vous accorde, en tant que consommateur, la loi de ce pays, et vous pouvez saisir les tribunaux de votre lieu de résidence.</p>
    <h3>Modifications</h3>
    <p>Si ces conditions changent sur un point important, l’application vous les présente à nouveau avant que vous puissiez continuer.</p>`)}</div>`;
}

export function privacyHtml(version, dataDir) {
  const where = dataDir ? `<span class="mono">${esc(dataDir)}</span>` : 'the app’s data folder';
  const ou = dataDir ? `<span class="mono">${esc(dataDir)}</span>` : 'le dossier de données de l’application';
  const v = version ? `<p class="muted">Version ${esc(version)}</p>` : '';
  const vf = version ? `<p class="muted">Version du ${esc(frDate(version))}</p>` : '';
  return `<div class="doc">${lang('en', 'English', `${v}
    <h3>Your stamps, addresses and shipments stay on this computer</h3>
    <p>Stamp’n’ship does not send your stamps, stamp sheets, addresses, shipments or settings anywhere. No account,
       no analytics, no tracking, no ads.</p>
    <h3>What it stores, and where</h3>
    <p>Your stamp sheets and stamp inventory, return addresses, the names and addresses read from envelopes, shipments
       and tracking numbers, settings and automatic backups. All of it is in ${where}. Delete that folder and it is gone.</p>
    <h3>Your buyers’ addresses</h3>
    <p>Under data protection law you are responsible for your buyers’ data. The app keeps it on this computer only.</p>
    <h3>The update check</h3>
    <p>If you switch it on, once a day the app asks blackcoresupply.com whether a newer version exists. “Check now” asks
       only when you click it. The request asks for one file, /downloads/stamp-n-ship/updates.json on blackcoresupply.com, and
       carries the app version, the time and, like any internet request, your computer’s IP address. Nothing else is sent. The answer only says whether there is a newer version.</p>
    <p>Who: ${HOLDER}, through its website host Cloudflare. Why: to tell you about new versions. Legal basis: your consent
       for the daily check, your request for “Check now”. ${HOLDER} keeps no logs of these requests itself; Cloudflare
       keeps request data for its own retention period. Cloudflare, Inc. is a US company under the EU-US Data Privacy
       Framework. Switch the daily check off in Settings at any time.</p>
    <h3>Links</h3>
    <p>The Blackcore Supply buttons open pages in your browser. The app sends nothing when you click one beyond opening
       the address. blackcoresupply.com’s privacy policy applies there, and Reddit’s for Reddit.</p>
    <h3>Your rights</h3>
    <p>For the update check you can ask for access or erasure, object, and withdraw your consent (the Settings switch).
       Write to ${CONTACT}. ${HOLDER} cannot link a request to a person, so access and erasure are limited in practice.
       You can complain to the CNIL (cnil.fr). The full text is in blackcoresupply.com’s privacy policy.</p>
    <h3>Contact</h3>
    <p>${HOLDER}, ${CONTACT}.</p>`)}
  ${lang('fr', 'Français', fr`${vf}
    <h3>Vos timbres, adresses et envois restent sur cet ordinateur</h3>
    <p>Stamp’n’ship n’envoie nulle part vos timbres, planches, adresses, envois ou réglages. Pas de compte, pas de
       mesure d’audience, pas de pistage, pas de publicité.</p>
    <h3>Ce qui est enregistré, et où</h3>
    <p>L’application enregistre vos planches et votre stock de timbres, vos adresses d’expéditeur, les noms et adresses lus
       sur les enveloppes, les envois et numéros de suivi, les réglages et les sauvegardes automatiques. Tout se trouve dans ${ou}.
       Si vous supprimez ce dossier, tout disparaît.</p>
    <h3>Les adresses de vos acheteurs</h3>
    <p>Au regard du RGPD, vous êtes responsable du traitement des données de vos acheteurs. L’application les conserve
       uniquement sur cet ordinateur.</p>
    <h3>La vérification des mises à jour</h3>
    <p>Si vous l’activez, l’application demande une fois par jour à blackcoresupply.com si une nouvelle version existe.
       Le bouton « Check now » ne fait cette demande que lorsque vous cliquez dessus. La requête porte sur un seul fichier,
       /downloads/stamp-n-ship/updates.json sur blackcoresupply.com, et transmet la version de l’application, l’heure et,
       comme toute requête sur internet, l’adresse IP de votre ordinateur. Rien d’autre n’est envoyé.
       La réponse indique seulement s’il existe une version plus récente.</p>
    <p>Responsable : ${HOLDER}, via son hébergeur Cloudflare. Finalité : vous signaler les nouvelles versions. Base légale :
       votre consentement pour la vérification quotidienne, votre demande pour « Check now ». ${HOLDER} ne conserve aucun
       journal de ces requêtes ; Cloudflare conserve les données de requête selon ses propres durées de conservation.
       Cloudflare, Inc. est une société américaine certifiée au titre du cadre de protection des données UE-États-Unis.
       Vous pouvez désactiver la vérification quotidienne à tout moment dans Settings.</p>
    <h3>Liens</h3>
    <p>Les boutons Blackcore Supply ouvrent des pages dans votre navigateur. En dehors de l’ouverture de l’adresse,
       l’application n’envoie rien. La politique de confidentialité de blackcoresupply.com s’applique sur ce site, et celle
       de Reddit sur Reddit.</p>
    <h3>Vos droits</h3>
    <p>Pour la vérification des mises à jour, vous pouvez demander l’accès à vos données ou leur effacement, vous opposer au
       traitement et retirer votre consentement (option « Check for updates once a day » dans Settings). Écrivez à ${CONTACT}.
       ${HOLDER} ne peut pas relier une requête à une personne : l’accès et l’effacement sont donc limités en pratique.
       Vous pouvez introduire une réclamation auprès de la CNIL (cnil.fr). Le texte complet figure dans la politique de
       confidentialité de blackcoresupply.com.</p>
    <h3>Contact</h3>
    <p>${HOLDER}, ${CONTACT}.</p>`)}</div>`;
}

const MIT = `MIT License

Copyright (c) ${YEAR} ${HOLDER}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const noticeRow = (title, version, licence, attrs, inner) => `<details class="notice" ${attrs}><summary><span>${esc(title)}</span>
    <span class="mono">${esc(version)}</span><span class="lic">${esc(licence)}</span></summary>${inner}</details>`;

/**
 * The "Built with" list is main's api.licenses.list() and nothing else (audit N27): electron/licenses.js
 * lists exactly what is packaged, each notice copied into Resources/licenses (test:site checks both).
 */
export async function licencesHtml() {
  const main = await (api.licenses ? api.licenses.list() : Promise.resolve([])).catch(() => []);
  const mainRows = main.filter(n => n.id !== 'stampnship').map(n => n.html
    ? `<div class="notice openrow"><span>${esc(n.title)}</span><span class="lic">${esc(n.license)}</span>
        <button class="small" data-licopen="${esc(n.id)}" ${n.available ? '' : 'disabled'}>Open</button></div>`
    : noticeRow(n.title, '', n.license, `data-lic="${esc(n.id)}"`, '<pre class="muted">Loading…</pre>')).join('');
  const rows = mainRows || '<p class="muted">The licence list could not be read. The notices are in the app\'s licenses folder.</p>';
  return `<div class="doc">
    <h3>Stamp’n’ship</h3>
    <p>Copyright ${YEAR} ${HOLDER}. MIT licence. The Stamp’n’ship and Blackcore Supply names and logos are not covered by it.</p>
    <pre class="licence">${esc(MIT)}</pre>
    <h3>Not affiliated</h3>
    <p>Stamp’n’ship and Blackcore Supply are not affiliated with Cardmarket or La Poste.</p>
    <p class="muted" lang="fr">${fr`Stamp’n’ship et Blackcore Supply n’ont aucun lien avec Cardmarket ni avec La Poste.`}</p>
    <h3>Security</h3>
    <p>Found a security problem? Write to ${CONTACT}.</p>
    <p class="muted" lang="fr">${fr`Un problème de sécurité ? Écrivez à ${CONTACT}.`}</p>
    <h3>Built with</h3>
    <p>Every component shipped inside the app, with its licence. Open a row for the full text. SQLite, inside better-sqlite3, is in the public domain.</p>
    <p class="muted" lang="fr">${fr`Chaque composant inclus dans l’application, avec sa licence. Ouvrez une ligne pour lire le texte complet. SQLite, inclus dans better-sqlite3, est dans le domaine public.`}</p>
    <div class="notices">${rows}</div>
  </div>`;
}

/** Load a main notice's text the first time its row opens; Chromium's HTML notice opens in the system viewer. */
export function wireLicences(root) {
  root.querySelectorAll('details[data-lic]').forEach(d => d.addEventListener('toggle', async () => {
    if (!d.open || d.dataset.loaded) return;
    d.dataset.loaded = '1';
    const pre = d.querySelector('pre');
    try { pre.textContent = await api.licenses.read(d.dataset.lic); pre.classList.remove('muted'); }
    catch (e) { pre.textContent = `Could not read this notice: ${e.message}`; }
  }));
  root.querySelectorAll('[data-licopen]').forEach(b => { b.onclick = () => api.licenses.open(b.dataset.licopen).catch(e => toast(e.message, true)); });
}
