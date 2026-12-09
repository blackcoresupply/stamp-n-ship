// Stamp’n’ship renderer: boot, wiring and the scripted UI run. Screens live in ui/*.js.
import { $, S, esc, toast, fatal, show, sleep, moveMarker, closeModal, openModal, card, currentView, money, showSuccess } from './ui/core.js';
import { xapi } from './ui/backend.js';
import { setToolOpener, mountNextStep } from './ui/moretools.js';
import { BCS_TOOLS } from './vendor/bcs-tools/bcs-tools-data.js';
import { checkCrops } from './ui/sheets.js';
import { wireBrand } from './ui/brand.js';
import { wireUpdates, refreshUpdates, askConsentIfNeeded, paint as paintUpdates, updatesApi } from './ui/updates.js';
import { setBcsOpener } from './ui/brand.js';
import { playIntro } from './ui/intro.js';
import { contrastScan, nameScan, focusScan, frameStats } from './ui/a11y-audit.js';
import { showResult } from './ui/oldenvelopes.js';
import { firstRunDue, runFirstRun } from './ui/firstrun.js';
import { wireChrome, refreshBanner, termsGate, openDoc } from './ui/chrome.js';
import { wireDashboard } from './ui/dashboard.js';
import { wireNewShipment, setMode, setWhich } from './ui/newshipment.js';
import { wireShipmentA, routeFiles, renderQueue, selectRow, generateReady, removeRow, blocking, rowWarnings, noteRefusal } from './ui/shipment-a.js';
import { wireShipmentB, fillDemo } from './ui/shipment-b.js';
import { wireBulk, bulkState } from './ui/bulk.js';
import { setPrintBackend, canPrint, printButtonHtml } from './ui/print.js';
import { renderDesign } from './ui/design.js';
import { wireInventory } from './ui/inventory.js';
import { wireShipments } from './ui/shipments.js';
import { wireAddresses, loadAddresses } from './ui/addresses.js';
import { wireReports } from './ui/reports.js';
import { wireSettings, scaleNoticeDue, scaleNotice } from './ui/settings.js';

window.addEventListener('error', e => fatal('Error', e.error || e.message));
window.addEventListener('unhandledrejection', e => fatal('Failed', e.reason));

let booted;
const ready = new Promise(r => { booted = r; });

/* ================================================================= scripted UI run */
// `npm run test:ui`: SS_AUTOTEST="<sheet.pdf>,...::<env.pdf>,...". Reports back to the main process,
// which exits 0/1 when SS_AUTOTEST_EXIT is set. Screenshots go to SS_AUTOTEST_SHOTS when set.
api.onAutotest(async (spec, opts = {}) => {
  const until = async (fn, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(100); }
    return null;
  };
  const result = { ok: false, steps: [] };
  const step = (name, pass, extra) => { result.steps.push({ name, pass: !!pass, extra }); console.log(`[autotest] ${pass ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`); };
  // Screenshots show end states: wait (up to 2 s) for running entrance animations, which a hidden window can slow down.
  // Loops: a screen that renders late starts new animations after the first wait (up to 3 s in all).
  const running = () => document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity);
  const settle = async () => {
    const t0 = Date.now();
    await sleep(150);
    while (running().length && Date.now() - t0 < 3000) {
      await Promise.race([Promise.all(running().map(a => a.finished.catch(() => {}))), sleep(500)]);
      await sleep(100);
    }
  };
  const shot = async (name) => { await settle(); return api.autotestShot(name); };
  try {
    // First launch: the terms screen comes before anything else.
    // Nothing is accepted here: autotestModeB checks a fresh install starts with no accepted version.
    await ready;
    const terms = await until(() => !$('#terms').classList.contains('hidden') && $('#terms'), 8000);
    step('first launch shows the terms screen', !!terms);
    if (terms) { await sleep(700); await shot('00-terms-1440'); $('#terms').classList.add('hidden'); }

    const [sheets, envs] = spec.split('::');
    const before = (await api.stampSummary()).reduce((n, r) => n + r.total, 0);
    const importing = routeFiles(await api.readMany(sheets.split(',')));
    let screens = 0;
    while (await until(() => $('#mYes'), screens ? 3000 : 15000)) {
      if (!screens) {
        await sleep(400); await shot('05-import-wizard-1440');
        // The same dialog at the 1100 x 700 minimum, then back.
        const cw = window.outerWidth - window.innerWidth, ch = window.outerHeight - window.innerHeight;
        const [ow, oh] = [window.outerWidth, window.outerHeight];
        window.resizeTo(1100 + cw, 700 + ch); await sleep(500); await shot('05-import-wizard-1100');
        window.resizeTo(ow, oh); await sleep(300);
      }
      $('#mYes').click();
      const imp = await until(() => $('#mImport'), 3000);
      if (!imp) throw new Error('confirm button did not appear');
      imp.click(); screens++;
      await sleep(200);
      if (screens > 12) break;
    }
    await importing;
    step('import wizard confirmed every group', screens >= 1, `${screens} group(s)`);
    const total = (await api.stampSummary()).reduce((n, r) => n + r.total, 0);
    step('stamps reached inventory', total > before, `${total - before} added`);

    // Stamps are usable only once their cut is checked (audit N1). Wait for that before queueing envelopes:
    // one run in four queued them first under Electron 45 and found every envelope blocked.
    const checked = await until(async () => (await api.stampSummary()).every(r => !r.unchecked), 30000);
    step('new stamps are checked before envelopes are queued', !!checked,
      (await api.stampSummary()).map(r => `${r.product_id}: ${r.unchecked || 0} unchecked`).join(', '));
    await routeFiles(await api.readMany(envs.split(',')));
    step('envelopes queued', S.queue.length === envs.split(',').length, `${S.queue.length}`);
    step('mode A is open', S.mode === 'a' && !$('#paneA').classList.contains('hidden'));
    const standIns = S.queue.filter(r => r.upgraded || r.combo);
    step('dearer stand-in stamps wait for an OK', standIns.length > 0 && standIns.every(r => blocking(r)), `${standIns.length} stand-in(s)`);
    for (const r of standIns) r.confirmed = true;          // what ticking the box does
    renderQueue();
    const readyRows = S.queue.filter(r => !blocking(r));
    const blocked = S.queue.filter(r => blocking(r));
    step('at least one envelope ready', readyRows.length > 0, `${readyRows.length} ready, ${blocked.length} blocked`);
    step('blocked envelopes say why', blocked.every(r => rowWarnings(r).length > 0),
      blocked.map(r => `${r.orderId}: ${rowWarnings(r)[0]}`).join(' | '));
    const held = new Set();
    step('no stamp is held by two envelopes', S.queue.every(r => r.stamps.every(st => !held.has(st.id) && held.add(st.id))));

    await selectRow(readyRows[0].uid);
    step('preview shows the stamp', !!(await until(() => $('#pvWrap .stampbox'), 5000)));
    await sleep(700); await shot('1-queue-preview');
    const up = standIns[0];
    if (up) { await selectRow(up.uid); await sleep(700); await shot('2-standin-preview'); }

    console.log('[autotest] generating');
    const gen = await generateReady();
    step('generation produced every ready envelope', gen && gen.made === readyRows.length && !gen.failed.length,
      gen ? `${gen.made} made, failed: ${gen.failed.join('; ') || 'none'}` : 'no result');
    const ships = await api.shipments({ limit: 50 });
    step('a shipment was logged per envelope', ships.length >= readyRows.length, `${ships.length}`);
    const used = (await api.stampSummary()).reduce((n, r) => n + (r.used || 0), 0);
    step('used stamps equal shipments', used === ships.length, `${used} used`);
    const codes = ships.flatMap(sh => (sh.tracking_number || '').split(' ').filter(Boolean));
    step('no tracking number repeats', new Set(codes).size === codes.length);
    const leftover = (await api.stampSummary()).reduce((n, r) => n + (r.reserved || 0), 0);
    step('blocked envelopes still hold their reservation, nothing else does',
      leftover === blocked.reduce((n, r) => n + r.stamps.length, 0), `${leftover} reserved`);
    step('backups were written', (await api.backups()).length >= 2);

    // A printed envelope dropped back in must never come back as postage.
    const printedOut = S.queue.find(r => r.status === 'done').output;
    const stockBefore = (await api.stampSummary()).reduce((n, r) => n + r.total, 0);
    await routeFiles(await api.readMany([printedOut]));
    await sleep(300);
    const back = S.queue[S.queue.length - 1];
    step('a re-dropped printed envelope is not offered for import', !$('#mYes') && $('#modal').classList.contains('hidden'));
    step('it is queued as already stamped and held for an OK', back.path === printedOut && back.alreadyStamped && blocking(back));
    step('inventory did not grow', (await api.stampSummary()).reduce((n, r) => n + r.total, 0) === stockBefore);
    await removeRow(back.uid);

    await autotestModeB(step);
    await shot('3-after-generate');

    // A synthetic return address, added only now so it cannot change how the fixtures were read.
    await xapi.addresses.save({ label: 'Shop', name: 'Sample Sender', line1: '1 Rue de l’Exemple Fictif', line2: '',
      postcode: '75011', city: 'Paris', country_code: 'FR', is_default: 1 });
    await loadAddresses();
    S.settings = await api.settings();
    step('a return address can be saved', S.addresses.some(a => a.name === 'Sample Sender'));
    await autotestBulk(step, shot);

    // Every screen at the two sizes the brief asks for (1280 x 800 and the 1100 x 700 minimum).
    const chromeH = window.outerHeight - window.innerHeight, chromeW = window.outerWidth - window.innerWidth;
    for (const [w, h] of [[1280, 800], [1100, 700]]) {
      window.resizeTo(w + chromeW, h + chromeH);
      await sleep(400);
      moveMarker();
      const tag = `${window.innerWidth}`;
      for (const v of ['dashboard', 'inventory', 'shipments', 'addresses', 'reports', 'updates', 'settings']) {
        show(v); $("#toast").className = ""; await sleep(900); await shot(`4-${v}-${tag}`);
      }
      S.mode = null; show('new'); await sleep(900); await shot(`4-new-choice-${tag}`);
      setMode('a'); await sleep(300);
      if (S.queue[0]) await selectRow(S.queue[0].uid);
      await sleep(900); await shot(`4-new-a-${tag}`);
      setMode('b'); await sleep(300); fillDemo(); await sleep(900); await shot(`4-new-b-${tag}`);
      for (const d of ['licences', 'terms', 'privacy']) {
        await openDoc(d); await sleep(500); await shot(`6-${d}-${tag}`);
        if (tag === '1280') step(`${d} shows its real text`, !/placeholder/i.test($('#modal').textContent) && $('#modal .doc h3') !== null);
        closeModal();
      }
      $('#terms').classList.remove('hidden'); await sleep(900); await shot(`0-terms-${tag}`); $('#terms').classList.add('hidden');
    }
    // More tools from Blackcore Supply: lists the other tools, never this one, and opens them through site.open.
    {
      const links = [...document.querySelectorAll('#moreTools a.bcs-tools__link')];
      const names = links.map(a => a.querySelector('.bcs-tools__name').firstChild.textContent.trim());
      const others = BCS_TOOLS.filter(t => t.id !== 'stamp-n-ship').length;
      step('more tools: lists the other tools, not this one', links.length === others && !names.some(n => /Stamp/.test(n)), names.join(', '));
      const opened = [];
      setToolOpener(async (p) => { opened.push(p); return true; });
      const btn = $('#moreTools .bcs-tools__toggle');
      window.resizeTo(1280, 800); show('dashboard'); await sleep(500);
      $('#main').scrollTop = $('#main').scrollHeight;
      btn.click(); await sleep(700); await shot('6-more-tools-1280');
      const inkdial = links.find(a => a.href.endsWith('#inkdial'));
      inkdial.click(); await sleep(100);
      step('more tools: a click opens the downloads page at that tool', opened[0] === '/downloads/#inkdial', opened.join(' '));
      step('more tools: not on the envelope preview', !document.querySelector('#previewPane .bcs-tools, #envStage .bcs-tools'));
      // The Cardscale line after an envelope is made (the owner's pick, 5 Dec): hidden while Cardscale is coming soon,
      // then one line in the success panel whose link opens /downloads/#cardscale; closed for good with ×.
      const box = document.createElement('div');
      const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
      const liveTools = BCS_TOOLS.map(t => (t.id === 'cardscale' ? { ...t, status: 'live' } : t));
      step('next step: hidden while Cardscale is coming soon', mountNextStep(box, { storage }) === null && !box.firstChild);
      showSuccess('Envelope ready to print', 'Logged in Shipments.');
      const hint = mountNextStep($('#success .txt'), { storage, tools: liveTools });
      await sleep(700); await shot('6-next-step-1280');
      hint.element.querySelector('a').click(); await sleep(100);
      step('next step: shows the chosen line and opens Cardscale on the downloads page',
        /Cardscale/.test(hint.element.querySelector('.bcs-next-step__text').textContent) && opened.at(-1) === '/downloads/#cardscale', opened.join(' '));
      hint.element.querySelector('button').click();
      step('next step: closed for good with ×', !$('#success .bcs-next-step') && mountNextStep(box, { storage, tools: liveTools }) === null);
      setToolOpener((p) => xapi.site.open(p));
    }
    // Reports: totals from main match the shipments log (cancelled left out), charts drawn, export asks first.
    {
      show('reports'); await sleep(900);
      const ships = (await api.shipments({ limit: 2000 })).filter(r => r.status !== 'cancelled');
      const sum = ships.reduce((n, r) => n + (r.postage_cents || 0), 0);
      step('reports: envelopes and postage match the shipments log',
        $('#repEnvelopes').textContent === String(ships.length) && $('#repPostage').textContent === money(sum), `${ships.length} / ${money(sum)}`);
      step('reports: month chart, postage and destination lists drawn',
        !!$('#repMonths svg .bar rect') && document.querySelectorAll('#repProducts li').length > 0 && document.querySelectorAll('#repDest li').length > 0);
      $('#repExport').click(); await sleep(300);
      step('reports: export asks about codes before saving', !!$('#csvCodes') && !$('#csvCodes').checked);
      await shot('6-export-1280');
      $('#csvCancel').click(); await sleep(200);
    }
    // Main's refusals land on the queue row with the next step (audit N11, K2).
    {
      const base = S.queue.find(r => r.status === 'done');
      const ours = { ...base, uid: ++S.uid, status: 'pending', stamps: [], refused: null, repeatAsk: null, confirmed: false, flash: false };
      noteRefusal(ours, 'This envelope already carries a stamp from your inventory.');
      step('refusal: an envelope already stamped by us is blocked with what to do next',
        blocking(ours) && /Remove it from the queue/.test(rowWarnings(ours).join(' ')));
      const again = { ...base, uid: ++S.uid, status: 'pending', refused: null, repeatAsk: null, confirmed: true, flash: false };
      noteRefusal(again, `Order ${base.orderId} was already stamped on 2026-12-02. Confirm to stamp it again with another stamp.`);
      const asked = blocking(again) && /Needs your OK/.test(rowWarnings(again).join(' '));
      again.confirmed = true;
      step('refusal: the same order twice waits for an OK, then is clear', asked && !rowWarnings(again).some(w => /Needs your OK/.test(w)));
      window.resizeTo(1280, 800); show('new'); setMode('a'); S.queue.push(ours); renderQueue(); await selectRow(ours.uid); await sleep(600);
      await shot('6-refused-row-1280');
      S.queue.splice(S.queue.indexOf(ours), 1); renderQueue();
    }
    // Check old envelopes (api.exposed): result screen with sample data, since the scan needs a folder picker.
    {
      const sample = { scanned: 14, withCodes: 2, exposed: ['9900035956460021X', '9900035956460022X', '9900035956460023X'], files: [
        { path: '/Old/1000000001-Lena_Vogel.pdf', name: '1000000001-Lena_Vogel.pdf', codes: [{ code: '9900035956460021X', status: 'available' }, { code: '9900035956460001X', status: 'used' }] },
        { path: '/Old/batch-2026-11-20.pdf', name: 'batch-2026-11-20.pdf', codes: [{ code: '9900035956460022X', status: 'available' }, { code: '9900035956460023X', status: 'reserved' }] },
        { path: '/Old/clean.pdf', name: 'clean.pdf', codes: [{ code: '9900035956460002X', status: 'used' }, { code: '9900035956460031X', status: 'void' }] }] };
      sample.lockable = ['9900035956460031X'];
      let voided = null, shown = null;
      showResult(sample, { void: async (codes) => { voided = codes; return { voided: codes.length, refused: [] }; }, show: (p) => { shown = p; } });
      await sleep(400); await shot('6-old-envelopes-1280');
      const text = $('#modal').textContent;
      step('old envelopes: a hand-voided stamp is shown and will be locked', /already voided/.test(text) && /locked too/.test(text) && /and lock 1/.test($('#oeVoid').textContent));
      step('old envelopes: says what is exposed and never deletes', /2 files still hold 3 stamps/.test(text) && /Anyone with the files could print them/.test(text) && /never deletes files/.test(text));
      step('old envelopes: no file names (customer names), order number or position instead, codes by last 4',
        !/Lena|Vogel|batch-2026/.test(text) && /Order 1000000001/.test(text) && /Envelope file 2/.test(text) && !/9900035956460021X/.test(text) && /…021X/.test(text));
      document.querySelector('[data-oeshow="1"]').click();
      $('#oeVoid').click(); await sleep(100);
      const asked = voided === null && /cannot be undone/.test($('#oeVoid').textContent);
      $('#oeVoid').click(); await sleep(200);
      step('old envelopes: Show file opens that file; Void asks once, then voids the exposed and locks the hand-voided',
        shown === '/Old/batch-2026-11-20.pdf' && asked && voided && voided.length === 4 && voided.includes('9900035956460031X'));
      showResult({ scanned: 2, exposed: [], lockable: ['9900035956460031X'], files: [{ path: '/Old/x.pdf', name: 'x.pdf', codes: [{ code: '9900035956460031X', status: 'void' }] }] });
      await sleep(200);
      step('old envelopes: only hand-voided stamps still offer to lock them', !!$('#oeVoid') && /^Lock 1 stamp/.test($('#oeVoid').textContent));
      closeModal();
      showResult({ scanned: 5, exposed: [], files: [] }); await sleep(200);
      step('old envelopes: a clean folder says so', /Nothing to do/.test($('#modal').textContent)); closeModal();
    }
    // A return address copied from v0.2 (name and postcode only) is completed inline the first time mode B uses it.
    // Main refuses to save an incomplete address, so the test blanks a real one on screen only, then restores it.
    {
      const real = (await xapi.addresses.list()).find(a => !a.is_default) || (await xapi.addresses.list())[0];
      window.resizeTo(1280, 800); show('new'); setMode('b'); await sleep(600);
      const i = S.addresses.findIndex(a => a.id === real.id);
      S.addresses[i] = { ...real, line1: '', line2: '', city: '' };
      $('#envFrom').value = String(real.id); $('#envFrom').dispatchEvent(new Event('change')); await sleep(300);
      step('return address: an incomplete one asks for street and city inline', !!$('#fxLine1') && /needs its street and city/.test($('#envFromFix').textContent));
      $('#envFromFix').scrollIntoView({ block: 'center' }); await sleep(300); await shot('6-return-address-fix-1280');
      $('#fxSave').click(); await sleep(200);
      const asks = /Add the street and the city/.test($('#fxMsg').textContent);
      $('#fxLine1').value = '5 Rue de l’Exemple Fictif'; $('#fxCity').value = 'Montpellier'; $('#fxSave').click(); await sleep(700);
      const saved = (await xapi.addresses.list()).find(a => a.id === real.id);
      step('return address: asks for both, saves once, the prompt goes', asks && saved.line1 === '5 Rue de l’Exemple Fictif' && saved.city === 'Montpellier' && !$('#fxLine1'));
      await xapi.addresses.save(real); await loadAddresses(); setMode('a');
    }
    // Ship & Stamp copy notices: a refused copy never shows the "came across" dialog with undefined counts (audit N8).
    {
      const refused = migrationNotice({ refused: true, copiedAt: '2026-11-30T10:00:00Z', message: 'Your Ship & Stamp data was already copied.' });
      const text = $('#modal').textContent;
      step('migration: a refused copy says so, with no undefined counts', refused === 'refused' && /not copied again/.test(text) && !/undefined|came across/.test(text));
      await shot('6-migration-refused-1280');
      closeModal();
      const copied = migrationNotice({ stamps: 12, shipments: 3 });
      step('migration: a copy shows its counts and warns about the old app', copied === 'copied' && /12 stamps, 3 shipments/.test($('#modal').textContent) && /Do not open the old/.test($('#modal').textContent));
      closeModal();
    }
    // Folders from another Mac (0.3.0 release fix): test:ui starts this run with settings naming
    // /Users/someone-else-sns-test/... (SS_AUTOTEST_FOREIGN_FOLDERS). That this script runs at all
    // means the window opened; start-up moved both folders into this run's own folder.
    {
      const moves = (S.info.startup && S.info.startup.folders) || [];
      const root = (await api.paths()).root, now = await api.settings();
      const inside = (d) => typeof d === 'string' && d.startsWith(root);
      step('folders from another Mac: the window opens and both move to this computer\'s defaults',
        moves.length === 2 && moves.every(m => m.from.startsWith('/Users/someone-else-sns-test/') && inside(m.to))
        && inside(now.output_dir) && inside(now.watch_dir) && !(S.info.startup.errors || []).length,
        moves.map(m => `${m.key} -> ${m.to ? m.to.slice(root.length) : 'none'}`).join(', '));
      let after = null;
      const shown = startupNotice(S.info.startup, () => { after = 'then'; });
      const text = $('#modal').textContent;
      step('folders from another Mac: the notice names each folder and where it is now',
        shown === 'folders' && /Output folder/.test(text) && /Watched folder/.test(text) && /not on this computer/.test(text) && text.includes(now.output_dir));
      $('#startupOk').click();
      step('folders from another Mac: Got it closes it, then the migration notice gets its turn', after === 'then' && $('#modal').classList.contains('hidden'));
      const none = startupNotice({ folders: [], errors: [] }, () => { after = 'none'; });
      step('folders: nothing to say shows nothing', none === 'none' && after === 'none' && $('#modal').classList.contains('hidden'));
    }
    // First run: return address saved to the address book, then the import step, skippable, shown once.
    {
      const before = (await xapi.addresses.list()).length;
      await api.setSettings({ first_run_done: '' }); S.settings = await api.settings();
      const done = runFirstRun(); await sleep(400);
      step('first run: opens on the return address step', !!$('#fr_name') && !$('#firstrun').classList.contains('hidden'));
      await shot('0-firstrun-address-1280');
      $('#frSave').click(); await sleep(200);
      step('first run: asks for a name and postcode first', /name and postcode/.test($('#frMsg').textContent));
      $('#fr_name').value = 'First Run Shop'; $('#fr_line1').value = '2 Rue Fictive du Test'; $('#fr_postcode').value = '34000'; $('#fr_city').value = 'Montpellier';
      $('#frSave').click(); await sleep(600);
      step('first run: the address lands in the address book', (await xapi.addresses.list()).length === before + 1 && !!$('#frImport'));
      await shot('0-firstrun-stamps-1280');
      $('#frLater').click(); await done; await sleep(300);
      step('first run: Later closes it and it is not shown again', $('#firstrun').classList.contains('hidden') && (await api.settings()).first_run_done === '1' && !(await firstRunDue()));
      S.addresses = await xapi.addresses.list();
    }
    // Accessibility: shortcuts dialog, Escape, focus back, and every control has a name.
    {
      show('dashboard'); await sleep(300);
      const before = $('#nav button[data-view="settings"]'); before.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); await sleep(300);
      step('a11y: ? opens the keyboard shortcuts', !!$('#keysClose'));
      await shot('6-shortcuts-1280');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200);
      step('a11y: Escape closes it and focus returns', !$('#keysClose') && document.activeElement === before);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '3', ctrlKey: true, bubbles: true })); await sleep(300);
      step('a11y: Ctrl+3 opens Stamp inventory', currentView() === 'inventory');
      const unnamed = [];
      for (const v of ['dashboard', 'new', 'inventory', 'shipments', 'addresses', 'reports', 'settings']) {
        show(v); await sleep(400);
        document.querySelectorAll('#main button, #main input, #main select, .rail button').forEach(el => {
          if (el.offsetParent === null) return;
          const name = el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent || el.title;
          if (!String(name || '').trim()) unnamed.push(`${v}: ${el.outerHTML.slice(0, 60)}`);
        });
      }
      step('a11y: every visible control has a name', !unnamed.length, unnamed.slice(0, 3).join(' | '));
    }
    // v0.4: launch intro, Blackcore Supply links, Updates tab, the daily-check question.
    {
      window.resizeTo(1280, 800); await sleep(300);
      const intro = playIntro({ force: true }); await sleep(820); await api.autotestShot('7-intro-1280'); await intro;
      step('v0.4: the launch intro plays and leaves', $('#intro').classList.contains('hidden'));
      const opened = [];
      setBcsOpener(async (t) => { opened.push(t); return true; });
      show('dashboard'); await sleep(900);
      document.querySelectorAll('#view-dashboard [data-bcs]').forEach(b => b.click());
      document.querySelectorAll('.bcslinks [data-bcs]').forEach(b => b.click());
      $('#railBcs').click(); await sleep(100);
      step('v0.4: Dashboard panel and side menu open the four Blackcore pages',
        opened.slice(0, 4).join() === 'home,supplies,tools,community' && opened.slice(4, 8).join() === 'home,supplies,tools,community' && opened[8] === 'home', opened.join(' '));
      setBcsOpener((t) => api.site.open(t));
      $('#main').scrollTop = 0; await sleep(200); await shot('7-dashboard-brand-1280');

      show('updates'); await sleep(700);
      step('v0.4: Updates shows this version', $('#updStatus').textContent.includes(S.info.version) && document.querySelectorAll('#updNotes .relnote').length >= 1);
      // Check now against the synthetic feed (SS_AUTOTEST_UPDATES_FEED, 0.5.0): available, badge, download, plain-text notes.
      $('#updCheck').click();
      await until(() => !$('#updCheck').disabled, 15000); await sleep(600);
      const real = await updatesApi().status();
      step('v0.4: Check now finds the newer version from the feed', real.available === true && !!real.latest, `latest ${real.latest}`);
      step('v0.4: a newer version shows the badge and the download button', !$('#updBadge').classList.contains('hidden') && !!$('#updDownload'));
      step('v0.4: feed notes are plain text, never HTML', !document.querySelector('#updNotes .plain *'));
      await shot('7-updates-available-1280');
      // The download button opens only what site.open('update') allows: the page from the check.
      const openedUpd = [];
      setBcsOpener(async (t) => { openedUpd.push(t); return true; });
      $('#updDownload').click(); await sleep(100);
      setBcsOpener((t) => api.site.open(t));
      step('v0.4: Download asks site.open for the update page only', openedUpd.join() === 'update', openedUpd.join());
      const opensTo = await api.site.open('update').catch(e => ({ error: e.message }));
      step('v0.4: site.open(update) gives the feed’s download page on blackcoresupply.com',
        opensTo && /^https:\/\/blackcoresupply\.com\//.test(opensTo.url || ''), opensTo && (opensTo.url || opensTo.error));
      // Up to date: how the tab reads when this is the newest version.
      paintUpdates({ ...real, latest: real.current, available: false, notes: '', date: null });
      await sleep(500); await shot('7-updates-uptodate-1280');
      step('v0.4: up to date reads plainly', /You have the latest version/.test($('#updStatus').textContent) && $('#updBadge').classList.contains('hidden'));
      paintUpdates(real); await sleep(200);
      const st = await updatesApi().status();
      const asked = askConsentIfNeeded({ ...st, consent: null }); await sleep(500);
      { const t = $('#modal').textContent, yes = $('#consentYes'), no = $('#consentNo');
        step('v0.4: the daily-check question says what is sent, to whom, how often, and how to switch it off',
          /IP address/.test(t) && /Blackcore Supply/.test(t) && /once a day/i.test(t) && /switch it off in Settings/.test(t));
        step('v0.4: Yes and No equally weighted, nothing preselected',
          yes.className === no.className && Math.abs(yes.offsetWidth - no.offsetWidth) < 2 && document.activeElement !== yes && document.activeElement !== no); }
      await shot('7-consent-1280');
      // Audit N28: open Privacy from the question, close it (Escape), the question is back, then answer No.
      $('#consentPrivacy').click(); await sleep(500);
      const privacyShown = /Privacy/.test($('#modal').textContent) && !!$('#docClose') && !$('#consentNo');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(300);
      step('v0.4: Privacy opens from the question and closing it brings the question back', privacyShown && !!$('#consentNo'));
      $('#consentPrivacy').click(); await sleep(400); $('#docClose').click(); await sleep(300);
      step('v0.4: closing Privacy with its button also returns to the question', !!$('#consentNo'));
      $('#consentNo').click();
      const resolved = await Promise.race([asked.then(() => true), sleep(3000).then(() => false)]);
      step('v0.4: the question always ends in an answer, so start-up can finish', resolved);
      // Audit N33: after that path, a backdrop click on another dialog must not bring the question back.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); await sleep(300);
      $('#modal').dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(300);
      step('v0.4: a later dialog’s backdrop never re-asks the update question', !$('#consentNo'));
      closeModal();
      { await openDoc('privacy'); await sleep(200);
        step('v0.4: Privacy names the file requested', /\/downloads\/stamp-n-ship\/updates\.json/.test($('#modal').textContent)); closeModal(); }
      // v0.4.1 Legal's French proofread: typography, real labels, dates, the question in French too.
      {
        const plainGap = / [:;?!%»]|« /;
        const flat = (x) => x.replace(/\s+/g, ' ');   // \s also takes the non-breaking spaces: for wording checks only
        const frText = () => [...document.querySelectorAll('#modal [lang="fr"]')].map(x => x.textContent.replace(/\/Users\/\S+/g, '')).join(' ');
        await openDoc('terms'); await sleep(300);
        const t = frText();
        step('fr: Terms in French use non-breaking spaces before : ; ? ! % and inside « »', t.length > 500 && !plainGap.test(t), (t.match(/.{12}(?: [:;?!%»]|« ).{6}/) || [''])[0]);
        step('fr: Terms date written in French', /Version du 1er décembre 2026/.test(t));
        step('fr: Terms name the real Settings label and the corrected lines', /dans Settings/.test(flat(t)) && !/Réglages/.test(t) && /Dans la limite permise par la loi/.test(flat(t)) && /peut la renvoyer/.test(flat(t)));
        document.querySelector('#modal section[lang="fr"]').scrollIntoView({ block: 'start' });
        await shot('10-terms-fr-1280');
        closeModal();
        await openDoc('privacy'); await sleep(300);
        const pv = frText();
        step('fr: Privacy in French has the typography too', pv.length > 500 && !plainGap.test(pv), (pv.match(/.{12}(?: [:;?!%»]|« ).{6}/) || [''])[0]);
        step('fr: Privacy has its own date (3 Dec) and the real button names', /Version du 3 décembre 2026/.test(flat(pv)) && /« Check now »/.test(flat(pv))
          && !/Vérifier maintenant|Réglages|l’interrupteur/.test(pv) && /La requête porte sur un seul fichier/.test(flat(pv)), flat(pv).slice(0, 80));
        closeModal();
        const asked = askConsentIfNeeded({ consent: null }); await sleep(400);
        const q = frText();
        step('fr: the daily-check question is in French too, with what is sent, to whom, how often and how to switch it off',
          /Vérifier les mises à jour une fois par jour/.test(flat(q)) && /adresse IP/.test(flat(q)) && /Blackcore Supply/.test(q) && /une fois par jour/.test(flat(q))
          && /désactiver cette vérification à tout moment dans Settings/.test(flat(q)) && !plainGap.test(q));
        step('fr: its buttons say Non and Oui in the same weight', /Non/.test($('#consentNo').textContent) && /Oui/.test($('#consentYes').textContent)
          && Math.abs($('#consentNo').offsetWidth - $('#consentYes').offsetWidth) < 2);
        $('#consentNo').click(); await asked;
      }
      step('v0.4: answering saves the choice', (await updatesApi().status()).consent === false);
      await shot('7-sidemenu-1280');
    }
    // v0.4.1 re-audit after the motion pass: contrast, names, focus rings on every screen and dialog; frame times.
    await autotestA11y(step, shot, opts);
    // Stamp size: another size asks first; "Use 100%" puts it back, "Use n%" saves it and the acknowledgement.
    {
      show('settings'); await sleep(600);
      const scale = () => document.querySelector('[data-set="stamp_scale_pct"]');
      const pick = async (v) => { scale().value = v; scale().dispatchEvent(new Event('change')); await sleep(300); };
      await pick('120');
      step('stamp size: another size opens the notice', !!$('#rsGo') && /postal service/.test($('#modal').textContent));
      await shot('6-scale-notice-1280');
      $('#rsKeep').click(); await sleep(300);
      step('stamp size: "Use 100%" keeps 100%', (await api.settings()).stamp_scale_pct === '100' && !$('#rsGo'));
      await pick('120'); $('#rsGo').click(); await sleep(300);
      const st = await api.settings();
      step('stamp size: going ahead saves the size and the acknowledgement', st.stamp_scale_pct === '120' && st.scale_notice_ack_pct === '120');
      await pick('100');
      step('stamp size: back to 100% without a notice', (await api.settings()).stamp_scale_pct === '100' && !$('#rsGo'));
      S.settings = await api.settings();
    }
    // The Terms screen's own button: shown again, pressed, gone, and the status says accepted.
    $('#terms').classList.remove('hidden');
    $('#termsAccept').click();
    await until(() => $('#terms').classList.contains('hidden'), 3000);
    step('terms: the Accept button closes the screen and stores it', $('#terms').classList.contains('hidden') && (await xapi.terms.status()).accepted !== false);
    step('mode B draws a preview with the stamp', !!$('#envStage svg .stampg') || !!$('#envStage canvas'));
    step('every view renders', !$('#toast').classList.contains('bad'), $('#toast').textContent);
    await autotestOldEnvelopes(step);
    result.ok = result.steps.every(x => x.pass);
  } catch (e) {
    console.error('[autotest] FAILED', e && e.stack || e);
    result.error = String(e && e.message || e);
  }
  api.autotestDone(result);
});


/* ================================================================= envelope design (logo and fonts) */
// Through the real api.design and api.envelope. A scripted run adds the repo's test logo and font without a picker.
async function autotestDesign(step, shot) {
  const host = $('#settingsDesign');
  await renderDesign(); await sleep(200);
  step('design: Settings shows Envelope design, no image, Helvetica for both addresses', !!host && /Add image/.test(host.textContent)
    && $('[data-design="font_sender"]').value === 'Helvetica' && $('[data-design="font_recipient"]').value === 'Helvetica');
  const recipient = { name: 'Zofia Łukasiewicz', line1: 'ul. Przykładowa 7', postcode: '00-001', city: 'Łódź', countryCode: 'PL' };
  const before = await api.envelope.preview({ size: 'C6', recipient });
  step('design: without a font that has Ł, the preview says letters print simplified', before.changedText === true);
  const logo = await api.design.addImage('fixture');
  const font = await api.design.addFont('fixture');
  step('design: the image and the font are added', !!(logo && logo.info.images.length === 1) && font && font.info.fonts.length === 1);
  await renderDesign(); await sleep(200);
  const pick = $('[data-design="font_recipient"]');
  pick.value = `file:${font.id}`; pick.dispatchEvent(new Event('change')); await sleep(300);
  S.settings = await api.settings();
  step('design: the recipient font is saved', S.settings.font_recipient === `file:${font.id}`);
  step('design: Settings shows the image, its size, its place and the font', !!host.querySelector('img.designlogo')
    && !!host.querySelector('[data-imgkey="size"]') && !!host.querySelector('[data-imgkey="place"]')
    && [...pick.options].some(o => o.textContent === 'LiberationSans-Regular'));
  {
    const c = contrastScan(host), n = nameScan(host), f = focusScan(host);
    step('design: contrast, names and focus rings pass', !c.failures.length && !n.missing.length && !f.weak.length,
      JSON.stringify({ c: c.failures.slice(0, 2), n: n.missing.slice(0, 2), f: f.weak.slice(0, 2) }));
  }
  host.scrollIntoView({ block: 'start' }); await sleep(300);
  await shot('12-design-settings-1280');
  const after = await api.envelope.preview({ size: 'C6', recipient });
  const text = (b) => new TextDecoder('latin1').decode(b);
  step('design: the envelope carries the logo and the font, and prints Ł as typed', after.bytes && after.changedText === false
    && /\/Subtype \/Image/.test(text(after.bytes)) && /LiberationSans/.test(text(after.bytes))
    && !(after.problems || []).some(p => /logo|font/i.test(p)), JSON.stringify(after.problems));
  // What it looks like: mode B's preview is drawn from the same PDF.
  show('new'); setMode('b'); setWhich('one'); await sleep(400);
  Object.entries({ rcName: recipient.name, rcLine1: recipient.line1, rcLine2: '', rcPostcode: recipient.postcode, rcCity: recipient.city })
    .forEach(([id, v]) => { $('#' + id).value = v; });
  $('#rcCountry').value = 'PL'; $('#rcCountry').dispatchEvent(new Event('change')); await sleep(1500);
  step('design: mode B draws the envelope with the logo', !!$('#envStage canvas') && $('#envStage').offsetParent !== null);
  step('design: the envelope form lists the saved image, ticked', !!$(`#envImages [data-envimg="${logo.id}"]:checked`));
  // Without a stamp: no postage is picked, the order number is printed, nothing is logged.
  const shipsBefore = (await api.shipments({})).length;
  $('#envOrder').value = 'UI-1042'; $('#envNoStamp').checked = true; $('#envNoStamp').dispatchEvent(new Event('change', { bubbles: true }));
  $('#envForm').dispatchEvent(new Event('input', { bubbles: true })); await sleep(1500);
  step('no stamp: the postage picker is off and the button says Create envelope', $('#envProduct').disabled && /Create envelope/.test($('#envCreate').textContent)
    && !$('#envCreate').disabled);
  const bare = await api.envelope.create({ size: 'C6', recipient, noStamp: true, orderId: 'UI-1042' });
  step('no stamp: the envelope is made and not logged in Shipments', !!bare.noStamp && !bare.stamp
    && (await api.shipments({})).length === shipsBefore, bare.outputPath);
  $('#envNoStamp').checked = false; $('#envNoStamp').dispatchEvent(new Event('change', { bubbles: true }));
  $('#envStage').scrollIntoView({ block: 'center' }); await sleep(300);
  await shot('12-design-envelope-1280');
  $('#envReset').click(); setWhich('many'); show('settings'); await sleep(500);     // back where the print steps left it
  // Back to plain: the font removed puts the recipient back on Helvetica.
  await api.design.removeFont(font.id);
  const plain = await api.design.removeImage(logo.id);
  step('design: removing the font and image puts the envelope back as it was', !plain.images.length && !plain.fonts.length
    && (await api.settings()).font_recipient === 'Helvetica');
}

/* ================================================================= many envelopes from a list (v0.4.1) */
// Through the real api.bulk and api.print. Invented names and addresses only; the scripted run's printer is a
// pretend one that never sends a job. Each envelope must use its own stamp.
async function autotestBulk(step, shot) {
  window.resizeTo(1280, 800); await sleep(300);
  show('new'); setMode('b'); await sleep(300);
  setWhich('many'); await sleep(500);
  step('bulk: "Many from a list" opens in mode B', !$('#bMany').classList.contains('hidden') && $('#bOne').classList.contains('hidden'));
  const summary = await api.stampSummary();
  const best = (scope) => summary.filter(r => r.available > 0 && S.products.find(p => p.id === r.product_id && p.scope === scope && p.printable !== false))
    .sort((x, y) => y.available - x.available)[0];
  const dom = best('domestic'), intl = best('international');
  const pick = (id, prod) => { if (prod) { $(id).value = prod.product_id; } };
  pick('#bulkDom', dom); pick('#bulkIntl', intl);
  $('#bulkText').value = [
    'Name\tAddress\tPostcode\tCity\tCountry\tOrder',
    'Camille Exemple\t17 Rue Fictive des Essais\t69003\tLyon\tFrance\t',
    'Alex Test\t5 Rue Imaginaire\t75011\t\tFrance\t',
    'Sam Example\t1 Test Road\tSW1A 1AA\tLondon\tUnited Kingdom\t',
    'Łukasz Proefmann\tTeststraße 9\t10115\tBerlin\tAllemagne\t',
    'Иван Петров\t3 Rue Fictive\t75003\tParis\tFrance\t',
    'Rae Repeat\t8 Rue Fictive\t75004\tParis\tFrance\tMODEB-1',
  ].join('\n');
  $('#bulkRead').click();
  const K = bulkState();
  const quiet = async (ms = 8000) => { const t0 = Date.now(); await sleep(150); while (Date.now() - t0 < ms && K.rows.some(x => x.status === 'checking')) await sleep(100); await sleep(150); };
  await quiet();
  step('bulk: one row per line, read by the main process', K.rows.length === 6, K.rows.map(r => `${r.index}:${r.status}`).join(' '));
  const [rA, rB, rC, rD, rE, rF] = K.rows;
  // Audit N37: letters the envelope cannot print block the row; simplified ones (Ł to L) only say how they print.
  step('bulk: Cyrillic letters block the row, which says to retype them', rE.status === 'fix' && /cannot be printed as typed/.test(rE.problems.join(' '))
    && /Retype/.test(document.querySelector(`tr.bk-row[data-row="${rE.id}"]`).textContent)
    && !!document.querySelector(`tr.bk-edit[data-for="${rE.id}"] .bk-printsas.bad`), rE.problems.join(' '));
  step('bulk: a letter that loses its stroke (Ł) does not block and says how it prints', rD.status === 'ready' && (rD.changedLines || []).some(l => /Lukasz/.test(l.to)),
    JSON.stringify(rD.changedLines));
  document.querySelector(`tr.bk-edit[data-for="${rE.id}"]`).scrollIntoView({ block: 'center' });
  document.querySelector('#success [data-succ="x"]')?.click();
  await shot('11-bulk-unprintable-1280');
  const nameE = document.querySelector(`[data-edit="${rE.id}"][data-key="name"]`);
  nameE.value = 'Ivan Petrov'; nameE.dispatchEvent(new Event('change', { bubbles: true }));
  await quiet();
  step('bulk: retyping the name in Latin letters makes the row ready', rE.status === 'ready', `${rE.status} ${rE.problems.join(' ')}`);
  // Audit N39: an order already stamped is confirmed on its own row.
  step('bulk: an order already stamped waits, with its own button', rF.status === 'fix' && /already stamped/.test(rF.problems.join(' '))
    && !!document.querySelector(`[data-repeat="${rF.id}"]`), rF.problems.join(' '));
  document.querySelector(`[data-repeat="${rF.id}"]`).click(); await quiet();
  step('bulk: confirming that one order makes its row ready and is sent as that order only', rF.status === 'ready' && bulkState().repeatOrders.has('MODEB-1') && bulkState().repeatOrders.size === 1,
    `${rF.status} ${rF.problems.join(' ')}`);
  step('bulk: a row with a missing city says so and opens for fixing', rB.status === 'fix' && rB.problems.some(p => /city/i.test(p))
    && !!document.querySelector(`tr.bk-edit[data-for="${rB.id}"]`), rB.problems.join(' '));
  step('bulk: outside the EU waits for the counter', rC.status === 'fix' && /counter/i.test(rC.problems.join(' ')) && /Counter/.test(document.querySelector(`tr.bk-row[data-row="${rC.id}"]`).textContent),
    rC.problems.join(' '));
  step('bulk: a country written in French is understood', rD.data.countryCode === 'DE', `${rD.data.country} -> ${rD.data.countryCode}`);
  // Fix B in place: type the city.
  const city = document.querySelector(`[data-edit="${rB.id}"][data-key="city"]`);
  city.value = 'Paris'; city.dispatchEvent(new Event('change', { bubbles: true }));
  await quiet();
  step('bulk: fixing the city in place makes the row ready', rB.status === 'ready', `${rB.status} ${rB.problems.join(' ')}`);
  step('bulk: once read, the paste box folds into one line', getComputedStyle($('#bMany .bk-paste')).display === 'none' && !!$('#bulkReadNote').textContent);
  document.querySelector(`[data-close="${rB.id}"]`)?.click(); await quiet();
  document.querySelector(`tr.bk-row[data-row="${rA.id}"] td:nth-child(2)`).click();
  const pvA = () => document.querySelector(`.bk-pv[data-pv="${rA.id}"] canvas`);
  for (let i = 0; i < 40 && !pvA(); i++) await sleep(100);
  step('bulk: opening a row shows its envelope next to its fields', !!pvA());
  step('bulk: stock is counted across the list', /needed, \d+ in stock/.test($('#bulkSummary').textContent), $('#bulkSummary .bk-stock')?.textContent);
  document.querySelector('#success [data-succ="x"]')?.click();
  $('#bWhich').scrollIntoView({ block: 'start' });
  await shot('8-bulk-list-1280');
  {
    const c = contrastScan($('#bMany')), n = nameScan($('#bMany')), f = focusScan($('#bMany'));
    step('bulk: contrast, names and focus rings pass on the list screen', !c.failures.length && !n.missing.length && !f.weak.length,
      JSON.stringify({ c: c.failures.slice(0, 2), n: n.missing.slice(0, 2), f: f.weak.slice(0, 2) }));
  }
  const ready = K.rows.filter(r => r.status === 'ready');
  step('bulk: Create counts the ready rows and the postage', ready.length >= 2 && $('#bulkCreate').textContent.includes(`Create ${ready.length} envelopes`) && !$('#bulkCreate').disabled,
    $('#bulkCreate').textContent);

  // Printing goes through the real api.print, watched on the way.
  const printCalls = [];
  setPrintBackend({
    printers: () => api.print.printers(),
    media: (p) => api.print.media(p),
    files: async (paths, o) => { const plan = await api.print.files(paths, o); printCalls.push({ paths, o, plan }); return plan; },
  });
  // Create: asks once, then the batch.
  const usedBefore = (await api.stampSummary()).reduce((n, r) => n + (r.used || 0), 0);
  const shipsBefore = (await api.shipments()).length;
  $('#bulkCreate').click(); await sleep(300);
  step('bulk: Create asks first, naming the stamps it uses', /Uses \d+ stamps?/.test($('#modal').textContent) && !!$('#bkYes'));
  $('#bkYes').click();
  let progressShot = false;
  for (let i = 0; i < 600; i++) {
    if (!progressShot && K.busy && K.rows.some(r => r.status === 'done')) { await api.autotestShot('8-bulk-progress-1280'); progressShot = true; }
    if (!K.busy && i > 5) break;
    await sleep(25);
  }
  await quiet();
  $('#success').dispatchEvent(new MouseEvent('mouseenter'));
  const done = K.rows.filter(r => r.status === 'done' || r.status === 'kept');
  const used = (await api.stampSummary()).reduce((n, r) => n + (r.used || 0), 0);
  const ships = await api.shipments();
  step('bulk: every ready row was made', done.length === ready.length, `${done.length} of ${ready.length}`);
  step('bulk: one stamp and one shipment per envelope', used - usedBefore === done.length && ships.length - shipsBefore === done.length,
    `${used - usedBefore} stamps, ${ships.length - shipsBefore} shipments`);
  const listed = ships.filter(x => done.some(r => r.output && x.output_pdf === r.output));
  const made = await Promise.all(listed.map(x => api.shipment(x.id)));
  const stampIds = made.flatMap(x => (x.stamps || []).map(st => st.id));
  step('bulk: no stamp on two envelopes', stampIds.length === done.length && new Set(stampIds).size === stampIds.length, `${stampIds.length} stamps on ${listed.length} shipments`);
  step('bulk: the counter row was left alone', rC.status === 'fix');
  step('bulk: a made row cannot be sent again', done.every(r => !document.querySelector(`[data-open="${r.id}"]`))
    && !$('#bulkCreate').textContent.includes(`Create ${done.length} `));
  step('bulk: the success panel says they are ready to print', /ready to print/.test($('#success').textContent));
  $('#bWhich').scrollIntoView({ block: 'start' });
  await shot('8-bulk-done-1280');

  // Print: the success panel's Print…, a printer, actual size, one copy of each. Earlier prints in this run
  // remembered "Printer's setting"; cleared so the first-time choice (Envelope) shows.
  await api.setSettings({ printer_media: '{}' });
  const panelPrint = [...document.querySelectorAll('#success [data-succ]')].find(b => b.textContent === 'Print…');
  step('print: the success panel offers Print…', !!panelPrint);
  panelPrint.click(); await sleep(500);
  const printers = await api.print.printers();
  step('print: the dialog lists the printers, the default chosen', document.querySelectorAll('#prPrinter option').length === printers.length
    && $('#prPrinter').value === (printers.find(x => x.isDefault) || printers[0]).name);
  step('print: actual size and one copy of each, no copies count, no scaling choice',
    /Actual size/.test($('#modal').textContent) && /One copy of each envelope/.test($('#modal').textContent)
    && !$('#modal').querySelector('input[type="number"], [name*="cop" i], [id*="cop" i], [id*="scale" i]'));
  {
    const c = contrastScan($('#modal')), n = nameScan($('#modal')), f = focusScan($('#modal'));
    step('print: contrast, names and focus rings pass in the dialog', !c.failures.length && !n.missing.length && !f.weak.length,
      JSON.stringify({ c: c.failures.slice(0, 2), n: n.missing.slice(0, 2), f: f.weak.slice(0, 2) }));
  }
  // Tray and paper type: the printer's own lists, "Printer's setting" first, Envelope offered as the paper type.
  step('print: tray and paper type come from the printer, Envelope chosen first',
    !!$('#prTray') && $('#prTray').options[0].value === '' && [...$('#prTray').options].some(o => o.textContent === 'Rear Paper Feeder')
    && !!$('#prType') && $('#prType').value === 'Envelope', JSON.stringify({ tray: $('#prTray') && $('#prTray').value, type: $('#prType') && $('#prType').value }));
  $('#prTray').value = 'Rear';
  await shot('9-print-1280');
  $('#prGo').click(); await sleep(800);
  const call = printCalls[0];
  step('print: one call with the merged file, the printer, tray and paper type, no copies, nothing sent in a test run', printCalls.length === 1
    && call.paths.length === 1 && /batch-.*\.pdf$/.test(call.paths[0]) && Object.keys(call.o).join() === 'printer,tray,type'
    && call.o.tray === 'Rear' && call.o.type === 'Envelope'
    && call.plan.copies === 1 && call.plan.sent === false && /Test run/.test($('#toast').textContent),
    JSON.stringify({ paths: call && call.paths.map(x => x.split(/[\\/]/).pop()), o: call && call.o, copies: call && call.plan.copies, method: call && call.plan.method }));
  if (call && call.plan.method === 'cups') {
    const a = call.plan.lpArgs.join(' ');
    step('print: lp is told the tray, the paper type and the envelope size, before the file, still at actual size',
      /-o print-scaling=none -o fit-to-page=false -o InputSlot=Rear -o MediaType=Envelope -o PageSize=EnvC6 \S*batch-/.test(a), a);
  }
  // Audit N36: a second print asks "Print again?"; No sends nothing, Yes sends it as a logged reprint.
  $('#bulkPrint').click(); await sleep(500);
  step('print: the tray and paper type used last on this printer come back', $('#prTray').value === 'Rear' && $('#prType').value === 'Envelope');
  $('#prGo').click(); await sleep(800);
  step('print: printing it again asks first, saying when it was printed', !!$('#rpNo') && /Print again\?/.test($('#modal').textContent)
    && /Already printed/.test($('#modal').textContent) && printCalls.length === 2 && printCalls[1].plan.alreadyPrinted && printCalls[1].plan.alreadyPrinted.length > 0
    && document.activeElement === $('#rpNo'), JSON.stringify(printCalls[1] && printCalls[1].plan.alreadyPrinted));
  await shot('9-reprint-1280');
  $('#rpNo').click(); await sleep(300);
  step('print: "Don’t print" sends nothing more', printCalls.length === 2 && /Not printed again/.test($('#toast').textContent));
  $('#bulkPrint').click(); await sleep(500); $('#prGo').click(); await sleep(800);
  $('#rpYes').click(); await sleep(800);
  const re = printCalls[3];
  step('print: the reprint keeps the tray and paper type', re && re.o.tray === 'Rear' && re.o.type === 'Envelope');
  step('print: "Print again" sends it once more as a reprint, logged', printCalls.length === 4 && re && re.o.reprint === true && re.plan.reprint === true
    && !re.plan.alreadyPrinted && /reprint/.test($('#toast').textContent), JSON.stringify(re && { o: re.o, reprint: re.plan.reprint }));
  // Settings: the default printer.
  show('settings'); await sleep(800);
  const setP = $('#setPrinter');
  step('print: Settings lists the printers after "System default"', !!setP && setP.options[0].value === '' && setP.options.length === printers.length + 1);
  setP.value = printers[0].name; setP.dispatchEvent(new Event('change')); await sleep(300);
  step('print: the default printer is saved', (await api.settings()).default_printer === printers[0].name);
  setP.closest('.setrow').scrollIntoView({ block: 'center' });
  await shot('9-settings-printer-1280');
  setP.value = ''; setP.dispatchEvent(new Event('change')); await sleep(300);
  step('print: back to the system default', (await api.settings()).default_printer === '');
  await autotestDesign(step, shot);
  S.settings = await api.settings();
  setPrintBackend(null);
  step('print: without printing in the main process, no Print buttons', !canPrint() && printButtonHtml('x') === '');
  setPrintBackend(api.print);
  show('new');
  $('#bulkClear').click(); setWhich('one');
}

/* ================================================================= accessibility and speed (v0.4.1) */
// Each screen and dialog: text contrast (4.5:1, large 3:1), every control named, no positive tabindex, a focus
// ring of 3:1 on every reachable control. Then frame times of the entrances and launch-to-interactive.
async function autotestA11y(step, shot, opts = {}) {
  const report = { screens: {}, frames: {}, launch: {} };
  const audit = (name, root = document.body) => {
    const c = contrastScan(root), n = nameScan(root), f = focusScan(root);
    report.screens[name] = { texts: c.checked, minContrast: c.min, minAt: c.minAt, controls: n.checked, rings: f.checked };
    if (c.failures.length || n.missing.length || n.positive.length || f.weak.length)
      console.log(`[autotest] [a11y] ${name} ` + JSON.stringify({ contrast: c.failures, unnamed: n.missing, positive: n.positive, weakRing: f.weak }));
    return { c, n, f };
  };
  const all = [];
  const screens = [['dashboard'], ['new', 'a'], ['new', 'b'], ['inventory'], ['shipments'], ['addresses'], ['reports'], ['updates'], ['settings']];
  for (const [v, mode] of screens) {
    show(v); await sleep(500);
    if (mode) { setMode(mode); await sleep(400); }
    all.push([mode ? `${v}-${mode}` : v, audit(mode ? `${v} (${mode.toUpperCase()})` : v, $('#main'))]);
  }
  all.push(['rail', audit('side menu', document.querySelector('.rail'))]);
  // Envelope size is a radio group: one Tab stop, arrows move the choice.
  show('new'); setMode('b'); await sleep(400);
  const tabStops = () => [...document.querySelectorAll('#envSizes .size')].filter(b => b.tabIndex === 0).map(b => b.dataset.size);
  const before = tabStops();
  $('#envSizes').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await sleep(400);
  const after = tabStops();
  step('a11y: envelope size is one Tab stop and the arrows move it', before.length === 1 && after.length === 1 && before[0] !== after[0]
    && document.activeElement.dataset.size === after[0], `${before} -> ${after}`);
  $('#envSizes').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await sleep(300);
  // Dialogs: shortcuts, a legal document, the daily-check question, the success panel, the intro.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); await sleep(400);
  all.push(['shortcuts', audit('shortcuts dialog', $('#modal'))]); closeModal();
  await openDoc('privacy'); await sleep(300);
  all.push(['privacy', audit('privacy dialog', $('#modal'))]); closeModal();
  const asked = askConsentIfNeeded({ consent: null }); await sleep(400);
  const consentFocusOnCard = document.activeElement && document.activeElement.classList.contains('sheetcard');
  all.push(['consent', audit('daily-check question', $('#modal'))]);
  $('#consentNo').click(); await asked;
  step('a11y: the daily-check question opens with focus on the dialog, neither answer chosen', consentFocusOnCard);
  showSuccess('Envelope ready to print', 'Logged in Shipments.', [{ label: 'Show in folder', run: () => {} }]); await sleep(600);
  all.push(['success', audit('success panel', $('#success'))]);
  const intro = playIntro({ force: true }); await sleep(500);
  all.push(['intro', { c: contrastScan($('#intro')), n: { missing: [], positive: [] }, f: { weak: [] } }]);
  await intro;

  const bad = (k) => all.flatMap(([name, r]) => r[k.split('.')[0]][k.split('.')[1]].map(x => `${name}: ${typeof x === 'string' ? x : `${x.at} ${x.ratio}:1`}`));
  step('a11y: text contrast meets 4.5:1 (large 3:1) on every screen and dialog', !bad('c.failures').length, bad('c.failures').slice(0, 4).join(' | '));
  step('a11y: every control on every screen and dialog has a name', !bad('n.missing').length, bad('n.missing').slice(0, 4).join(' | '));
  step('a11y: no positive tabindex anywhere', !bad('n.positive').length, bad('n.positive').join(' | '));
  step('a11y: every reachable control shows a focus ring of 3:1 or more', !bad('f.weak').length, bad('f.weak').slice(0, 4).join(' | '));

  // Reduced motion: one rule switches off every animation and transition, pseudo-elements included.
  const rules = [...document.styleSheets].flatMap(sh => { try { return [...sh.cssRules]; } catch { return []; } });
  const rm = rules.filter(r => r.media && /prefers-reduced-motion:\s*reduce/.test(r.media.mediaText)).flatMap(r => [...r.cssRules]);
  const important = (r, p, v) => r.style && r.style.getPropertyValue(p) === v && r.style.getPropertyPriority(p) === 'important';
  step('a11y: reduced motion turns off every animation and transition', rm.some(r => /^\*/.test(r.selectorText) && /::before/.test(r.selectorText)
    && important(r, 'animation-name', 'none') && important(r, 'transition-property', 'none')));
  step('a11y: reduced motion skips the intro', rm.some(r => r.selectorText === '.intro-overlay' && /display: none/.test(r.cssText)));

  // Frames: the entrances people see most. In a hidden window Chromium may pace frames itself; see DIRECTION.md.
  report.frames.screen = await frameStats(async () => { show('inventory'); await sleep(20); show('dashboard'); });
  report.frames.modes = await frameStats(async () => { S.mode = null; show('new'); });
  report.frames.success = await frameStats(async () => showSuccess('Envelope ready to print', 'Logged in Shipments.'));
  report.frames.intro = await frameStats(() => playIntro({ force: true }), 300);
  report.launch = { interactiveMs: Math.round(window.__interactiveMs || 0), interactiveEpoch: window.__interactiveEpoch || 0 };
  console.log('[autotest] [a11y-report] ' + JSON.stringify(report));
  step('speed: launch to interactive under 1.5 s (renderer, without the intro)', report.launch.interactiveMs > 0 && report.launch.interactiveMs < 1500, `${report.launch.interactiveMs} ms`);
  const frameLine = Object.entries(report.frames).map(([k, f]) => `${k} p95 ${f.p95} ms, ${f.fps} fps`).join('; ');
  // CI (headless, no GPU) reports the frame numbers only; a real machine keeps the 25 ms check.
  if (opts.framesReportOnly) console.log(`[autotest] INFO speed: entrance frames (report only on CI)  ${frameLine}`);
  else step('speed: no long frames in the entrances (p95 under 25 ms)', Object.values(report.frames).every(f => f.p95 < 25), frameLine);
}
// v0.3.0 APIs through the real preload and main process: terms, the site link, the address
// book and creating an envelope in the app (mode B). Invented addresses only.
/**
 * What the Ship & Stamp copy at launch did. Copied: say so and warn about the old app (audit H2).
 * Refused because it was copied once before (audit C3/N8): show main's message, with the way to Backups.
 * Returns which notice it showed, for test:ui.
 */
function migrationNotice(m) {
  if (!m) return 'none';
  if (m.error) { fatal('Could not copy your Ship & Stamp data', m.error); return 'error'; }
  if (m.refused) {
    openModal(card('Ship & Stamp data not copied again', m.copiedAt ? `Already copied on ${esc(new Date(m.copiedAt).toLocaleDateString())}` : '',
      `<p>${esc(m.message || 'Your Ship & Stamp data was already copied once, so it is not copied again.')}</p>`,
      '<button class="quiet" id="migLater" data-esc>Later</button><span class="spacer"></span><button class="primary" id="migBackups">Open Backups</button>'));
    $('#migLater').onclick = closeModal;
    $('#migBackups').onclick = () => { closeModal(); show('settings'); setTimeout(() => $('#settingsBackup')?.scrollIntoView({ block: 'start' }), 300); };
    return 'refused';
  }
  if (!Number.isFinite(m.stamps)) return 'none';
  // Audit H2 (interim): the old app still holds the same stamps. Say so where it cannot be missed.
  openModal(card('Your Ship & Stamp data came across', `${m.stamps} stamps, ${m.shipments} shipments`,
    `<p>Stamp’n’ship now keeps your stamps and shipments.</p>
     <p style="margin-top:8px"><b>Do not open the old Ship & Stamp app again.</b> It still lists the same stamps, so using it could print a stamp a second time.</p>`,
    '<span class="spacer"></span><button class="primary" id="migOk" data-esc>Got it</button>'));
  $('#migOk').onclick = closeModal;
  return 'copied';
}

/**
 * What start-up changed (0.3.0 release fix): output or watched folders from another Mac moved to
 * this computer's defaults, and steps that failed. Shown once; then the migration notice, if any.
 * Returns which notice it showed, for test:ui.
 */
function startupNotice(st, then = () => {}) {
  const moves = (st && st.folders) || [], errors = (st && st.errors) || [];
  if (!moves.length && !errors.length) { then(); return 'none'; }
  const moveRows = moves.map(m => m.to
    ? `<li><b>${esc(m.label)}</b>: <span class="mono">${esc(m.from)}</span> is not on this computer. Now using <span class="mono">${esc(m.to)}</span>.</li>`
    : `<li><b>${esc(m.label)}</b>: <span class="mono">${esc(m.from)}</span> cannot be used on this computer. Choose another one in Settings.</li>`).join('');
  const errorRows = errors.map(e => `<li><b>${esc(e.step)}</b>: ${esc(e.message)}</li>`).join('');
  openModal(card(moves.length ? 'Folders changed for this computer' : 'Something did not start', '',
    `${moves.length ? `<p>These folders came from another computer.</p><ul>${moveRows}</ul>
       <p style="margin-top:8px">Envelopes made before keep their old place; one that is not on this computer says so when you open it.</p>` : ''}
     ${errors.length ? `<p${moves.length ? ' style="margin-top:8px"' : ''}>Start-up could not finish these steps. The app is open; check Settings, then restart it.</p><ul>${errorRows}</ul>` : ''}`,
    '<span class="spacer"></span><button class="primary" id="startupOk" data-esc>Got it</button>'));
  $('#startupOk').onclick = () => { closeModal(); then(); };
  return moves.length ? 'folders' : 'errors';
}

/** Check old envelopes end to end. Runs last: it voids the old output's unused stamps. */
async function autotestOldEnvelopes(step) {
  // Through the screen: main scans SS_AUTOTEST_EXPOSED_DIR (one v0.2-style output).
  {
    const until = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(100); } return null; };
    const shot = (name) => api.autotestShot(name);
    window.resizeTo(1280, 800);
    const voidBefore = (await api.stamps({ status: 'void' })).length;
    show('inventory'); await sleep(600);
    step('old envelopes: the button is there', !$('#btnOldEnvelopes').classList.contains('hidden'));
    $('#btnOldEnvelopes').click(); await sleep(200);
    $('#oeScan').click();
    const found = await until(() => $('#oeVoid'), 15000);
    const n = found ? Number(($('#oeVoid').textContent.match(/\d+/) || [0])[0]) : 0;
    step('old envelopes: the old output shows its unused stamps, no file name', !!found && n > 0 && !/\.pdf/i.test($('#modal').textContent), `${n} stamp(s)`);
    await shot('6-old-envelopes-real-1280');
    $('#oeVoid').click(); await sleep(100); $('#oeVoid').click();
    await until(() => $('#modal').classList.contains('hidden'), 10000);
    const voidAfter = (await api.stamps({ status: 'void' })).length;
    step('old envelopes: Void voids exactly those stamps', voidAfter - voidBefore === n, `${voidAfter - voidBefore} voided`);
    const again = await api.exposed.check();
    step('old envelopes: a second check finds nothing left to void (locked)', again && again.exposed.length === 0);
    const notChecked = await api.exposed.voidCodes(['99000000000000X']).catch(e => e.message);
    step('old envelopes: a code not found by the check cannot be voided', /Check the folder again/.test(String(notChecked)));
  }
}

async function autotestModeB(step) {
  const t0 = await api.terms.status();
  step('terms: not accepted on a fresh install', !t0.acceptedVersion && !!t0.currentVersion);
  const t1 = await api.terms.accept(t0.currentVersion);
  step('terms: accepting stores version and time', t1.acceptedVersion === t0.currentVersion && !!t1.acceptedAt);

  const site = await api.site.open('home');
  step('site: opens blackcoresupply.com (not launched in a test run)', site.url === 'https://blackcoresupply.com/' && !site.opened);
  const named = await Promise.all(['supplies', 'tools', 'community'].map(t => api.site.open(t)));
  step('site: the named Blackcore targets open their pages', named.map(r => r.url).join(' ') ===
    'https://blackcoresupply.com/#shop https://blackcoresupply.com/downloads/ https://www.reddit.com/r/blackcoresupply/');
  let pathRefused = false;
  try { await api.site.open('/legal/terms.html'); } catch { pathRefused = true; }
  step('site: a free-form path is refused (v0.4)', pathRefused);
  let refused = false;
  try { await api.site.open('https://example.com/?utm_source=x'); } catch { refused = true; }
  step('site: any other address is refused', refused);

  // v0.4.1 bulk envelopes through the real preload and main process: parse and check only.
  {
    const parsed = await api.bulk.parse('Nom;Adresse;Code postal;Ville;Pays\nClient Fictif;1 Rue Fictive;75001;Paris;France\nFar Away;2 Rue Fictive;12345;Nowhere;Atlantis\n');
    step('bulk: a pasted list is parsed, with each row\'s problems', parsed.rows.length === 2 && parsed.header && !parsed.rows[0].problems.length
      && parsed.rows[1].problems.some(x => /Unknown country/.test(x)));
    const reservedBefore = (await api.stamps({ status: 'reserved' })).length;
    const pv = await api.bulk.preview(parsed.rows, { size: 'C6' });
    step('bulk: the preview checks each row and reserves nothing', pv.rows.length === 2 && !pv.rows[1].ready
      && (await api.stamps({ status: 'reserved' })).length === reservedBefore, `${pv.ready} ready`);
  }

  // v0.4 update checks through the real preload and main process; the feed is a local synthetic
  // file (SS_AUTOTEST_UPDATES_FEED), never the network.
  {
    const u0 = await api.updates.status();
    step('updates: a new install has not been asked and has not checked', u0.consent === null && !u0.lastChecked && u0.current && !u0.available);
    let pushed = null;
    api.onUpdates((st) => { pushed = st; });
    const u1 = await api.updates.check();
    step('updates: a manual check works without the daily yes and finds 0.5.0', u1.available && u1.latest === '0.5.0'
      && u1.page === 'https://blackcoresupply.com/downloads/#stamp-n-ship' && u1.files.length === 2 && !!u1.lastChecked, `${u1.current} -> ${u1.latest}`);
    await sleep(100);
    step('updates: the window is told after a check', pushed && pushed.latest === '0.5.0');
    const upd = await api.site.open('update');
    step('updates: the update button opens the feed\'s download page', upd.url === 'https://blackcoresupply.com/downloads/#stamp-n-ship' && !upd.opened);
    await api.setSettings({ update_consent: '1' });
    step('updates: the settings call cannot give consent', (await api.updates.status()).consent === null);
    const u2 = await api.updates.setConsent(false);
    step('updates: no is remembered', u2.consent === false && (await api.updates.status()).consent === false);
    let bad = false;
    try { await api.updates.setConsent('yes'); } catch { bad = true; }
    step('updates: consent must be yes or no', bad);
  }

  const home = await api.addresses.save({ label: 'Test home', name: 'Alex Martin', line1: "12 Rue de l'Exemple Fictif",
                                          postcode: '75001', city: 'Paris' });
  const shop = await api.addresses.save({ label: 'Test shop', name: 'Example Cards SARL', line1: '4 Rue Fictive du Test',
                                          postcode: '13001', city: 'Marseille' });
  await api.addresses.setDefault(shop.id);
  const book = await api.addresses.list();
  step('addresses: saved, listed, default moved', book.length >= 2 && book[0].id === shop.id);
  step('addresses: the parser sees them in settings', ((await api.settings()).return_addresses || []).length === book.length);

  const sizes = await api.envelope.sizes();
  step('envelope: three presets', sizes.presets.map(s => s.id).join() === 'C6,DL,C5');

  // Use whatever printable postage mode A left in stock.
  const stock = (await api.stampSummary()).filter(r => r.available > 0 && S.products.find(p => p.id === r.product_id)?.printable);
  const pick = stock[0];
  step('envelope: postage left to use', !!pick, pick ? `${pick.available} x ${pick.product_id}` : 'none');
  if (!pick) return;
  const recipient = pick.scope === 'domestic'
    ? { name: 'Camille Exemple', line1: '17 Rue Fictive des Essais', postcode: '69003', city: 'Lyon', countryCode: 'FR' }
    : { name: 'Jan Proefmann', line1: 'Teststraße 9', postcode: '10115', city: 'Berlin', countryCode: 'DE' };
  const spec = { size: 'DL', recipient, returnAddressId: home.id, productId: pick.product_id, orderId: 'MODEB-1' };
  const reservedBefore = (await api.stampSummary()).reduce((n, r) => n + (r.reserved || 0), 0);
  const pv = await api.envelope.preview(spec);
  step('envelope: preview ready', pv.ready && pv.bytes && pv.bytes.length > 500, pv.problems.join(' | '));
  step('envelope: preview reserves nothing',
    (await api.stampSummary()).reduce((n, r) => n + (r.reserved || 0), 0) === reservedBefore);

  const usedBefore = (await api.stampSummary()).reduce((n, r) => n + (r.used || 0), 0);
  const made = await api.envelope.create(spec);
  const ship = await api.shipment(made.shipmentId);
  step('envelope: created and logged', ship && ship.output_pdf === made.outputPath && ship.envelope_size === 'DL'
    && ship.return_address_id === home.id && ship.stamps.length === 1, made.outputPath);
  step('envelope: exactly one more stamp used',
    (await api.stampSummary()).reduce((n, r) => n + (r.used || 0), 0) === usedBefore + 1);
  // The window cannot record a shipment itself any more (db:commitShipment is gone); the reuse check is a main-side test.
  step('envelope: the window has no way to record a shipment itself', typeof api.commitShipment !== 'function');
  // v0.4.1 printing: scripted runs see one fake printer and never send a job.
  {
    const printers = await api.print.printers();
    step('print: a scripted run lists only its fake printer', printers.length === 1 && printers[0].isDefault, printers.map(p => p.name).join());
    let two = false;
    try { await api.print.files([made.outputPath], { copies: 2 }); } catch (e) { two = /One copy/.test(e.message); }
    step('print: two copies are refused (audit N36)', two);
    // Two requests at the same moment (audit N41): main runs them one at a time, so only one goes through.
    const both = await Promise.all([api.print.files([made.outputPath], {}), api.print.files([made.outputPath], {})]);
    const plan = both.find(r => !r.alreadyPrinted) || both[0];
    step('print: two requests at once: one goes through, the other is told it was already printed',
      both.filter(r => !r.alreadyPrinted).length === 1 && both.filter(r => r.alreadyPrinted).length === 1);
    step('print: a made envelope is accepted, one copy, at actual size, and nothing is sent', !plan.sent && plan.copies === 1 && plan.files === 1
      && !plan.alreadyPrinted && (plan.method !== 'cups' || (plan.lpArgs.includes('print-scaling=none') && plan.lpArgs.includes('fit-to-page=false'))), plan.method);
    const second = await api.print.files([made.outputPath], {});
    step('print: printing it again needs a reprint: nothing happens, and when it was printed is said',
      second.alreadyPrinted && second.alreadyPrinted.length === 1 && !!second.alreadyPrinted[0].printedAt && second.lpArgs === undefined);
    const re = await api.print.files([made.outputPath], { reprint: true });
    step('print: a confirmed reprint goes through', re.reprint === true && !re.alreadyPrinted);
    const outBefore = (await api.settings()).output_dir;
    await api.setSettings({ output_dir: '/', watch_dir: '/' });
    const after = await api.settings();
    step('print: the window cannot move the output or watched folder through the settings call (audit N35)',
      after.output_dir === outBefore && after.watch_dir !== '/');
    let outside = false;
    try { await api.print.files(['/etc/hosts.pdf'], {}); } catch { outside = true; }
    step('print: a file outside the output folder is refused', outside);
    // The Windows path (Chromium, pages drawn at 600 dpi) printed into a PDF: same page size, nothing scaled.
    const g = await api.autotestPrintGeometry(made.outputPath);
    const same = g.printed.length === g.source.length && g.printed.every((p, i) => Math.abs(p.width - g.source[i].width) < 1 && Math.abs(p.height - g.source[i].height) < 1);
    const dpi = g.drawnPx[0] && Math.round(g.drawnPx[0][0] / (g.source[0].width / 72));
    step('print: the Windows path keeps the exact page size and draws at 600 dpi', same && dpi === 600,
      `${g.source.map(p => `${p.width.toFixed(1)}x${p.height.toFixed(1)}`).join()} -> ${g.printed.map(p => `${p.width.toFixed(1)}x${p.height.toFixed(1)}`).join()} @${dpi}dpi`);
  }
  if (pick.available > 1) {
    const second = await api.envelope.create({ ...spec, size: 'C6', orderId: 'MODEB-2' });
    step('envelope: a second envelope gets a different stamp', second.stamp.id !== made.stamp.id && second.stamp.code !== made.stamp.code);
  }

  // A created envelope dropped back in is treated like any printed one: held, never imported.
  const stockBefore = (await api.stampSummary()).reduce((n, r) => n + r.total, 0);
  await routeFiles(await api.readMany([made.outputPath]));
  await new Promise(r => setTimeout(r, 300));
  const back = S.queue[S.queue.length - 1];
  step('envelope: a re-dropped created envelope is held as already stamped',
    back.path === made.outputPath && back.alreadyStamped && blocking(back) && $('#modal').classList.contains('hidden'));
  step('envelope: inventory did not grow', (await api.stampSummary()).reduce((n, r) => n + r.total, 0) === stockBefore);
  await removeRow(back.uid);
}

/* ================================================================= boot */
(async function boot() {
  wireChrome();
  wireDashboard(); wireNewShipment(); wireShipmentA(); wireShipmentB(); wireBulk();
  wireInventory(); wireShipments(); wireAddresses(); wireReports(); wireSettings(); wireBrand(); wireUpdates();
  try {
    S.settings = await api.settings();
    S.products = await api.products();
    const c = await api.countries();
    S.countries = c.countries; S.eu = new Set(c.eu);
    S.info = await api.info();
    $('#footVer').textContent = `v${S.info.version}`;
    // The launch intro, once per launch (skippable, not in scripted runs or with reduced motion).
    if (!S.info.autotest) await playIntro();
    await termsGate({ wait: !S.info.autotest });
    // An install upgraded with another stamp size saved sees the size notice once (docs/IPC.md).
    if (!S.info.autotest && scaleNoticeDue()) await scaleNotice(S.settings.stamp_scale_pct);
    await loadAddresses();
    if (!S.info.autotest && await firstRunDue()) await runFirstRun();
    // Updates: ask once, plainly, whether to check daily (the owner: "daily, but ask first"); the badge either way.
    const upd = await refreshUpdates().catch(() => null);
    if (!S.info.autotest) await askConsentIfNeeded(upd);
    if (S.settings.watch_dir) {
      const name = S.settings.watch_dir.split(/[\\/]/).filter(Boolean).pop();
      $('#watchHint').innerHTML = `Or put them in the <b>${esc(name)}</b> folder and they are picked up on their own.`;
    }
    await checkCrops().catch(e => toast(`Could not check stamps: ${e.message}`, true));
    renderQueue();
    show('dashboard');
    setTimeout(() => document.body.classList.remove('intro'), 1200);
    await refreshBanner();
    // A scripted run checks these notices with its own data (autotest steps), not on top of its clicks.
    if (S.info.autotest) migrationNotice(S.info.migration);
    else startupNotice(S.info.startup, () => migrationNotice(S.info.migration));
  } catch (e) {
    fatal('Could not start', e);
  }
  window.__interactiveMs = performance.now(); window.__interactiveEpoch = Date.now();
  booted();
})();
