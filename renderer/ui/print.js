// Printing from the app (v0.4.1): after envelopes are made, "Print…" picks a printer and sends the file.
// Actual size, one copy (docs/IPC.md, api.print). The main process logs every print with the stamps on it: printing
// any of them again comes back as `alreadyPrinted`, and this screen then asks "Print again?" (only after a jam or
// misfeed). Only on that yes does it call again with `reprint: true`, which main logs as a reprint (audit N36).
// printers() -> [{ name, displayName, isDefault }]; media(printer) -> { trays, types, suggestedType, saved };
// files(paths, { printer, tray?, type?, reprint? }) -> { sent, alreadyPrinted?, ... }.
// Without api.print the Print buttons are not shown.
import { $, S, esc, plural, toast, showSuccess, openModal, closeModal, card } from './core.js';
import { mountNextStep } from './moretools.js';

let backend = () => api.print || null;
/** test:ui watches the calls through this; null means no printing from the app. */
export const setPrintBackend = (b) => { backend = () => b; };
export const canPrint = () => { const b = backend(); return !!(b && typeof b.printers === 'function' && typeof b.files === 'function'); };

const label = (p) => p.displayName || p.name;
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

/** The printer to offer first: the one chosen in Settings if it is still there, else the system's default. */
export function pickDefault(printers, saved = S.settings.default_printer) {
  return printers.find(p => p.name === saved) || printers.find(p => p.isDefault) || printers[0] || null;
}

const doneToast = (plan, name) => toast(plan && plan.sent === false
  ? `Test run: nothing was sent to ${name}${plan.reprint ? ' (logged as a reprint)' : ''}.`
  : `${plan && plan.reprint ? 'Reprint sent' : 'Sent'} to ${name}. Check the first envelope: the stamp should measure 63.1 x 33.5 mm.`);

/**
 * "Print again?": shown when main says a stamp on this file was printed before. Resolves true only on an explicit
 * yes. No is the focused, safe answer.
 */
export function confirmReprint(already, count = 1) {
  const first = already[0] || {};
  return new Promise(resolve => {
    openModal(card('Print again?', `Already printed ${esc(when(first.printedAt))}${first.printer ? ` on ${esc(first.printer)}` : ''}`,
      `<p>${count > 1 ? 'These envelopes were' : 'This envelope was'} already sent to a printer. Each stamp may be used once.</p>
       <ul class="prfacts">
         <li><b>Print again only if the first print failed</b> (paper jam, misfeed, nothing came out).</li>
         <li>Destroy the spoiled envelope first, so the same stamp is never posted twice.</li>
         <li>The reprint is logged with the date and the printer.</li>
       </ul>`,
      '<span class="spacer"></span><button class="primary" id="rpNo" data-esc>Don’t print</button><button id="rpYes">Print again</button>'));
    $('#rpNo').onclick = () => { closeModal(); resolve(false); };
    $('#rpYes').onclick = () => { closeModal(); resolve(true); };
    setTimeout(() => $('#rpNo') && $('#rpNo').focus(), 0);
  });
}

/**
 * Tray and paper type for the chosen printer, from the printer's own lists (main: print:media). The last
 * choice on that printer comes back first; with none, the paper type is the printer's "Envelope" when it
 * has one. "Printer's setting" leaves it to the printer. Nothing shows for a printer without these options.
 */
export function mediaPicker(host) {
  let seq = 0;
  const pickList = (id, label, list, chosen) => (list.length ? `<label class="field"><span>${label}</span><select id="${id}">
      <option value="">Printer’s setting</option>${list.map(c => `<option value="${esc(c.value)}" ${c.value === chosen ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>` : '');
  return {
    async load(printer) {
      const mine = ++seq;
      host.innerHTML = '';
      const b = backend();
      if (!b || typeof b.media !== 'function' || !printer) return;
      let m;
      try { m = await b.media(printer); } catch { return; }
      if (mine !== seq || !m) return;
      const saved = m.saved || {};
      const has = (list, v) => v && list.some(c => c.value === v);
      const tray = has(m.trays, saved.tray) ? saved.tray : '';
      const type = saved.type != null && (saved.type === '' || has(m.types, saved.type)) ? saved.type : (m.suggestedType || '');
      host.innerHTML = `<div class="prmedia">${pickList('prTray', 'Tray', m.trays, tray)}${pickList('prType', 'Paper type', m.types, type)}</div>`;
    },
    value: () => ({ tray: ($('#prTray') && $('#prTray').value) || '', type: ($('#prType') && $('#prType').value) || '' }),
  };
}

/** "Print…": printer, then send; a second print asks first. Resolves true when the file was sent (or logged in a test run). */
export async function openPrint({ file, count = 1 }) {
  if (!file || !canPrint()) return false;
  let printers = [];
  try { printers = await backend().printers(); } catch (e) { toast(`Could not list printers: ${e.message}`, true); return false; }
  if (!printers.length) { toast('No printer found. Add one in your system settings, then try again.', true); return false; }
  const first = pickDefault(printers);
  const chosen = await new Promise(resolve => {
    openModal(card(count > 1 ? `Print ${plural(count, 'envelope')}` : 'Print the envelope', 'Actual size, one copy of each',
      `<label class="field"><span>Printer</span><select id="prPrinter">${printers.map(p =>
        `<option value="${esc(p.name)}" ${p === first ? 'selected' : ''}>${esc(label(p))}${p.isDefault ? ' (system default)' : ''}</option>`).join('')}</select></label>
       <label class="check hidden" id="prKeepRow"><input type="checkbox" id="prKeep"><span>Use this printer from now on</span></label>
       <div id="prMedia"></div>
       <ul class="prfacts">
         <li><b>Actual size.</b> Never fitted to the page: the stamp must print at its real size to be valid.</li>
         <li><b>One copy of each envelope.</b> Each stamp may be used once. If the printer jams, destroy the spoiled envelope; the app asks before printing it again.</li>
         <li>Put the envelopes in the tray you pick, the way your printer feeds them. The app remembers the tray and paper type for each printer.</li>
       </ul>
       <div id="prMsg"></div>`,
      '<span class="spacer"></span><button id="prCancel" data-esc>Cancel</button><button class="primary" id="prGo">Print</button>'));
    const sel = $('#prPrinter');
    const media = mediaPicker($('#prMedia'));
    media.load(sel.value);
    sel.onchange = () => {
      $('#prKeepRow').classList.toggle('hidden', sel.value === (S.settings.default_printer || (first && first.name)));
      media.load(sel.value);
    };
    $('#prCancel').onclick = () => { closeModal(); resolve(null); };
    $('#prGo').onclick = async () => {
      const go = $('#prGo');
      if (go.disabled) return;
      go.disabled = true; go.textContent = 'Sending…';
      try {
        const picked = media.value();      // read before the window closes: the reprint needs it too
        const plan = await backend().files([file], { printer: sel.value, ...picked });
        if ($('#prKeep').checked) S.settings = await api.setSettings({ default_printer: sel.value });
        closeModal();
        resolve({ plan, printer: sel.value, media: picked });
      } catch (e) {
        go.disabled = false; go.textContent = 'Print';
        $('#prMsg').innerHTML = `<div class="msg bad">${esc(e.message)}</div>`;
      }
    };
  });
  if (!chosen) return false;
  const name = label(printers.find(p => p.name === chosen.printer) || { name: chosen.printer });
  let plan = chosen.plan;
  if (plan && plan.alreadyPrinted && plan.alreadyPrinted.length) {
    if (!(await confirmReprint(plan.alreadyPrinted, count))) { toast('Not printed again.'); return false; }
    try { plan = await backend().files([file], { printer: chosen.printer, ...chosen.media, reprint: true }); }
    catch (e) { toast(`Could not print: ${e.message}`, true); return false; }
  }
  doneToast(plan, name);
  return true;
}

/** After envelopes are made: the success panel, with Print… when the app can print. Callers open or reveal the file. */
export function afterCreate({ title, sub, file, count = 1 }) {
  const actions = [];
  if (file && canPrint()) actions.push({ label: 'Print…', run: () => openPrint({ file, count }) });
  if (file) actions.push({ label: 'Show in folder', run: () => api.revealOutput(file) });
  showSuccess(title, sub, actions);
  mountNextStep(document.querySelector('#success .txt'));
}

/** A Print… button for a result message, or nothing when printing from the app is not available. */
export const printButtonHtml = (id) => (canPrint() ? ` <button type="button" class="small" id="${id}">Print…</button>` : '');

/** Settings: the default printer row's control, filled from the printer list. */
export async function fillDefaultPrinter(select) {
  if (!select) return;
  let printers = [];
  try { printers = canPrint() ? await backend().printers() : []; } catch { printers = []; }
  const saved = S.settings.default_printer || '';
  select.innerHTML = `<option value="" ${saved ? '' : 'selected'}>System default</option>${printers.map(p =>
    `<option value="${esc(p.name)}" ${p.name === saved ? 'selected' : ''}>${esc(label(p))}</option>`).join('')}${saved && !printers.some(p => p.name === saved)
    ? `<option value="${esc(saved)}" selected>${esc(saved)} (not found)</option>` : ''}`;
  select.onchange = async () => {
    S.settings = await api.setSettings({ default_printer: select.value });
    toast(select.value ? `Envelopes print on ${select.options[select.selectedIndex].text} unless you pick another.` : 'Envelopes print on the system’s default printer.');
  };
}
