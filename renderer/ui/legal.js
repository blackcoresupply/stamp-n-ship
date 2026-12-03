// Terms, Privacy and Licences. The wording follows checked legal facts about the app (1 Dec 2026).
// Terms and Privacy come in English and French: the users are French sellers.
import { esc, toast } from './core.js';

export const HOLDER = 'Blackcore Supply';
export const CONTACT = 'hello@blackcoresupply.com';
const YEAR = '2026';

const lang = (code, label, html) => `<section class="lang" lang="${code}"><div class="label">${label}</div>${html}</section>`;

/** The line every user agrees to: their postage, used once, checked by them. */
export const USAGE = {
  en: 'You buy the postage yourself, for your own letters. Each stamp is used once. You check that the postage matches each letter’s weight and destination. Keep your stamps on one computer. Don’t import the same sheet on another computer: the app can’t see what another computer printed.',
  fr: 'Vous achetez vous-même l’affranchissement, pour vos propres envois. Chaque timbre ne sert qu’une fois. Vous vérifiez que l’affranchissement correspond au poids et à la destination de chaque lettre. Gardez vos timbres sur un seul ordinateur. N’importez pas la même planche sur un autre ordinateur : l’application ne voit pas ce qu’un autre ordinateur a imprimé.',
};

export function termsHtml(version) {
  const v = version ? `<p class="muted">Version ${esc(version)}</p>` : '';
  const vf = version ? `<p class="muted">Version du ${esc(version)}</p>` : '';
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
      <li>You check that the postage matches each letter: weight, size and destination. If a letter is short of postage, your postal service charges you the difference and a fee.</li>
      <li>By default a stamp prints at the size it has on your sheet (100%). If you change the scale in Settings, that is your choice.</li>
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
  ${lang('fr', 'Français', `${vf}
    <h3>Qui édite l’application</h3>
    <p>Stamp’n’ship est édité par ${HOLDER}, EI, SIRET 948 393 400 00023, Montpellier, France. Contact : ${CONTACT}.
       Les mentions légales complètes sont sur blackcoresupply.com.</p>
    <h3>Gratuite, sous licence MIT</h3>
    <p>L’application est gratuite, sans compte ni paiement. Vous pouvez l’utiliser, la copier, la modifier et la partager
       selon la licence MIT (voir <button class="link" data-doc="licences">Licences</button>).</p>
    <h3>Votre affranchissement</h3>
    <ul>
      <li>Vous achetez vous-même l’affranchissement auprès de votre service postal, pour vos propres envois.</li>
      <li>Chaque timbre ne sert qu’une fois. L’application ne place pas un timbre qu’elle a déjà utilisé. Une fois tous les timbres d’une planche utilisés, supprimez le fichier de la planche.</li>
      <li>Gardez vos timbres sur un seul ordinateur. N’importez pas la même planche sur un autre ordinateur : l’application ne voit pas ce qu’un autre ordinateur a imprimé.</li>
      <li>Vous vérifiez que l’affranchissement correspond à chaque lettre : poids, format et destination. Si une lettre est insuffisamment affranchie, votre service postal vous facture la différence et des frais.</li>
      <li>Par défaut, un timbre s’imprime à la taille qu’il a sur votre planche (100 %). Si vous changez l’échelle dans les Réglages, c’est votre choix.</li>
      <li>Vérifiez chaque enveloppe avant de la poster et gardez une sauvegarde de votre dossier de données.</li>
    </ul>
    <h3>La Poste et Cardmarket</h3>
    <p>Stamp’n’ship et ${HOLDER} n’ont aucun lien avec La Poste ni avec Cardmarket, qui ne les approuvent ni ne les soutiennent.
       Leurs noms servent seulement à dire avec quoi l’application fonctionne.</p>
    <h3>Responsabilité</h3>
    <p>L’application est fournie telle quelle, sans garantie qu’elle convienne à un usage particulier. ${HOLDER} n’est pas
       responsable des pertes indirectes, de l’affranchissement que vous perdez, ni d’une utilisation contraire à ces
       conditions, sauf lorsque la loi ne permet pas cette limite.</p>
    <h3>Droit applicable</h3>
    <p>Le droit français s’applique. Si vous résidez dans un autre pays de l’UE, vous gardez la protection que sa loi
       vous accorde en tant que consommateur et vous pouvez saisir les tribunaux de votre lieu de résidence.</p>
    <h3>Modifications</h3>
    <p>Si ces conditions changent sur un point important, l’application les affiche de nouveau avant que vous continuiez.</p>`)}</div>`;
}

export function privacyHtml(version, dataDir) {
  const where = dataDir ? `<span class="mono">${esc(dataDir)}</span>` : 'the app’s data folder';
  const ou = dataDir ? `<span class="mono">${esc(dataDir)}</span>` : 'le dossier de données de l’application';
  const v = version ? `<p class="muted">Version ${esc(version)}</p>` : '';
  const vf = version ? `<p class="muted">Version du ${esc(version)}</p>` : '';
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
       only when you click it. It requests one file, /downloads/stamp-n-ship/updates.json on blackcoresupply.com, and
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
  ${lang('fr', 'Français', `${vf}
    <h3>Vos timbres, adresses et envois restent sur cet ordinateur</h3>
    <p>Stamp’n’ship n’envoie nulle part vos timbres, planches, adresses, envois ou réglages. Pas de compte, pas de
       statistiques, pas de pistage, pas de publicité.</p>
    <h3>Ce qui est enregistré, et où</h3>
    <p>Vos planches et votre stock de timbres, vos adresses d’expéditeur, les noms et adresses lus sur les enveloppes,
       les envois et numéros de suivi, les réglages et les sauvegardes automatiques. Tout se trouve dans ${ou}.
       Supprimez ce dossier et tout disparaît.</p>
    <h3>Les adresses de vos acheteurs</h3>
    <p>Au regard de la protection des données, vous êtes responsable des données de vos acheteurs. L’application les garde
       uniquement sur cet ordinateur.</p>
    <h3>La vérification des mises à jour</h3>
    <p>Si vous l’activez, une fois par jour l’application demande à blackcoresupply.com si une nouvelle version existe.
       « Vérifier maintenant » ne le fait que lorsque vous cliquez. Elle demande un seul fichier,
       /downloads/stamp-n-ship/updates.json sur blackcoresupply.com, et contient la version de l’application,
       l’heure et, comme toute requête sur internet, l’adresse IP de votre ordinateur. Rien d’autre n’est envoyé.
       La réponse indique seulement s’il existe une version plus récente.</p>
    <p>Qui : ${HOLDER}, via son hébergeur Cloudflare. Pourquoi : vous signaler les nouvelles versions. Base légale : votre
       consentement pour la vérification quotidienne, votre demande pour « Vérifier maintenant ». ${HOLDER} ne conserve
       aucun journal de ces requêtes ; Cloudflare conserve les données de requête selon sa propre durée. Cloudflare, Inc.
       est une société américaine relevant du cadre de protection des données UE-États-Unis. Désactivez la vérification
       quotidienne dans les Réglages à tout moment.</p>
    <h3>Liens</h3>
    <p>Les boutons Blackcore Supply ouvrent des pages dans votre navigateur. L’application n’envoie rien d’autre que
       l’ouverture de l’adresse. La politique de confidentialité de blackcoresupply.com s’y applique, et celle de Reddit
       pour Reddit.</p>
    <h3>Vos droits</h3>
    <p>Pour la vérification des mises à jour, vous pouvez demander l’accès ou l’effacement, vous opposer et retirer votre
       consentement (l’interrupteur des Réglages). Écrivez à ${CONTACT}. ${HOLDER} ne peut relier une requête à une
       personne : l’accès et l’effacement sont donc limités en pratique. Vous pouvez saisir la CNIL (cnil.fr). Le texte
       complet figure dans la politique de confidentialité de blackcoresupply.com.</p>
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
    <h3>Security</h3>
    <p>Found a security problem? Write to ${CONTACT}.</p>
    <h3>Built with</h3>
    <p>Every component shipped inside the app, with its licence. Open a row for the full text. SQLite, inside better-sqlite3, is in the public domain.</p>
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
