// New shipment, mode A: Cardmarket envelope PDFs in, one stamp from inventory on each, printed and logged.
// The rules here are the v0.2 rules unchanged: a stamp is reserved per envelope, anything unusual needs
// an explicit OK, and the output goes stage -> commit shipment -> finalise.
import { loadPdf, pageText, renderPage, renderRegion, MM } from '../lib/pdfx.js';
import { analyseEnvelope, parseFilename } from '../lib/envelope.js';
import { detectStamps, hasStamp, looksLikeStampSheet } from '../lib/stampsheet.js';
import { afterCreate } from './print.js';
import { mergePdfs, collides, outsidePage, layoutStamps, overlapEachOther } from '../lib/compose.js';
import { bestCombination, postageProblems, postageValue } from '../lib/combine.js';
import { $, $$, S, esc, money, toast, fatal, show, placement, padMm, countryCode, isCounterOnly, countryOptions,
  defaultProduct, sheetBytes, modalOpen, currentView, plural } from './core.js';
import { refreshBanner, updateQueueCount } from './chrome.js';
import { fromStaleSheet } from './sheets.js';
import { importStampFiles } from './inventory.js';
import { setMode } from './newshipment.js';

// A queue row is one envelope page:
//   { uid, name, path, bytes, doc, page, orderId, analysis, recipient, countryCode, scope,
//     productId, productChosen, stamps:[stamp rows from the DB], offset:{dx,dy}|null,
//     combo, upgraded, confirmed, alreadyStamped, status:'pending'|'done', output }
const ids = (r) => r.stamps.map(s => s.id);
const target = (r) => S.products.find(p => p.id === r.productId) || null;
const stampsLeft = () => Math.max(1, Number(S.settings.max_stamps || 3));

/* ---------- routing: what is each dropped PDF? ---------- */
export async function routeFiles(files) {
  const stampFiles = [], envelopes = [];
  for (const f of files) {
    try {
      const doc = await loadPdf(f.bytes);
      const { width, height } = await pageText(doc, 0);
      const det = await detectStamps(doc);
      (looksLikeStampSheet(det, width, height) ? stampFiles : envelopes).push(f);
    } catch { envelopes.push(f); }
  }
  // Queue envelopes first without stealing focus: when stamps came too, importing them is the next step.
  if (envelopes.length) await addEnvelopes(envelopes, { silent: stampFiles.length > 0 });
  if (stampFiles.length) {
    show('inventory');
    await importStampFiles(stampFiles);
    if (envelopes.length) toast(`${plural(envelopes.length, 'envelope')} waiting in New shipment. They get stamps as soon as these are imported.`);
  } else if (envelopes.length) {
    setMode('a'); show('new');
  }
}

export async function addEnvelopes(files, opts = {}) {
  if (!files || !files.length) return;
  for (const f of files) {
    let doc;
    try { doc = await loadPdf(f.bytes); } catch { toast(`${f.name}: not a readable PDF`, true); continue; }
    const meta = parseFilename(f.name);
    for (let p = 0; p < doc.numPages; p++) {
      if (S.queue.some(r => r.path && f.path && r.path === f.path && r.page === p && r.status !== 'done')) continue;
      const a = await analyseEnvelope(doc, p, S.settings);
      const stamped = await hasStamp(doc, p);
      const code = countryCode(a.recipient.country);
      S.queue.push({
        uid: ++S.uid, name: f.name, path: f.path, bytes: f.bytes, doc, page: p,
        orderId: meta.orderId, analysis: a, recipient: a.recipient,
        countryCode: code, scope: code === 'FR' ? 'domestic' : 'international',
        productId: null, productChosen: false, stamps: [], offset: null,
        combo: false, confirmed: false, alreadyStamped: stamped, status: 'pending', output: null, fresh: true,
      });
    }
  }
  await assignAll(false);
  renderQueue();
  if (!opts.silent) {
    setMode('a'); show('new');
    if (S.queue.length && !S.selected) selectRow(S.queue[0].uid);
  }
}

/* ---------- stamp assignment ---------- */
async function releaseRow(r) {
  if (r.stamps.length) await api.releaseStamps(ids(r));
  r.stamps = []; r.combo = false; r.upgraded = false; r.confirmed = false;
}

/** One stamp of the wanted postage; else a dearer tier (needs an OK); else, if allowed, a combination. */
async function assignRow(r) {
  if (r.status === 'done' || !r.countryCode || isCounterOnly(r.countryCode)) return;
  if (!r.productChosen) r.productId = defaultProduct(r.scope);
  const st = await api.reserveStamp(r.productId);
  if (st) { r.stamps = [st]; return; }
  const t = target(r);
  if (!t) return;
  const stock = await api.stampSummary();
  const up = stock.filter(p => p.scope === t.scope && p.tracked === t.tracked && p.weight_g > t.weight_g && p.available > 0)
                  .sort((a, b) => a.price_cents - b.price_cents);
  for (const p of up) {
    const s2 = await api.reserveStamp(p.product_id);
    if (s2) { r.stamps = [s2]; r.upgraded = true; r.confirmed = false; return; }
  }
  if (S.settings.allow_combinations !== '1') return;
  const combo = bestCombination(t, stock, stampsLeft());
  if (!combo) return;
  const got = [];
  for (const pid of combo) {
    const s = await api.reserveStamp(pid);
    if (!s) { if (got.length) await api.releaseStamps(got.map(x => x.id)); return; }
    got.push(s);
  }
  r.stamps = got; r.combo = true; r.confirmed = false;
}

export async function assignAll(reassign) {
  for (const r of S.queue) {
    if (r.status === 'done') continue;
    if (reassign || ((r.combo || r.upgraded) && !r.confirmed)) await releaseRow(r);
    if (r.stamps.length) continue;
    await assignRow(r);
  }
  refreshBanner();
}

/* ---------- checks ---------- */
function placementCheck(r) {
  if (!r.stamps.length) return { rects: [], bad: false };
  const a = r.analysis;
  const rects = layoutStamps(a.pageWidth, a.pageHeight, r.stamps, placement(), r.offset);
  const bad = rects.some(rc => collides(rc, a.safeRects, padMm()) || outsidePage(rc, a.pageWidth, a.pageHeight)) || overlapEachOther(rects);
  return { rects, bad };
}

function confirmReasons(r) {
  const out = [];
  if (r.alreadyStamped) out.push('This envelope already carries a stamp or graphic. Printing it again would put a second stamp on it.');
  if (r.upgraded && r.stamps[0]) {
    const t = target(r), u = r.stamps[0];
    out.push(`${t ? t.label : 'The wanted postage'} is out of stock, so a ${u.product_label} stamp is used instead`
      + (t ? ` (${money(u.price_cents - t.price_cents)} more).` : '.'));
  }
  if (r.repeatAsk) out.push(r.repeatAsk);
  if (r.combo) out.push(`${target(r) ? target(r).label : 'The wanted postage'} is out of stock, so it is made up from ${r.stamps.length} stamps. Check your postal service accepts this combination.`);
  return out;
}

function rowProblems(r) {
  const hard = [], soft = [];
  if (r.refused) {
    hard.push(`${r.refused} It was printed before, so it is not stamped again. Remove it from the queue; to send this order again, download a fresh envelope from Cardmarket.`);
    return { hard, soft };
  }
  if (r.lastError) soft.push(`Last try: ${r.lastError} Fix it and print again.`);
  if (!r.recipient.name) soft.push('No recipient name found');
  if (!r.countryCode) hard.push(`Unrecognised country "${r.recipient.country || '?'}". Pick it in the preview.`);
  else if (isCounterOnly(r.countryCode)) hard.push(`${r.countryCode} is outside the EU. Take this one to the counter.`);
  if (!r.stamps.length && r.countryCode && !isCounterOnly(r.countryCode)) {
    const p = target(r);
    hard.push(`No available stamp for ${p ? p.label : r.productId}`);
  }
  hard.push(...postageProblems(target(r), r.stamps, r.scope));
  if (placementCheck(r).bad) hard.push('Stamp overlaps printed content, another stamp, or runs off the page');
  if (fromStaleSheet(r.stamps)) soft.push('This stamp comes from a sheet bought over 6 months ago. Online stamps usually last 6 months: check its date before posting.');
  const conf = confirmReasons(r);
  if (conf.length && !r.confirmed) hard.push(...conf.map(c => 'Needs your OK: ' + c));
  else soft.push(...conf);
  return { hard, soft };
}
export const rowWarnings = (r) => { const p = rowProblems(r); return [...p.hard, ...p.soft]; };
export const blocking = (r) => rowProblems(r).hard.length > 0;

/* ---------- queue table ---------- */
const EMPTY_ENV = `<svg viewBox="0 0 240 150" aria-hidden="true" class="art"><rect class="paper" x="20" y="34" width="176" height="104" rx="6"/>
  <path class="flap" d="M20 40l88 56 88-56"/><g class="drop"><rect class="gap" x="145" y="7" width="62" height="62" rx="3"/><g transform="translate(85 -3) scale(.25)"><rect class="st" width="512" height="512" mask="url(#mkStamp)"/></g></g></svg>`;

export function renderQueue() {
  const t = $('#queueTable');
  if (!S.queue.length) {
    t.innerHTML = `<tbody><tr><td><div class="empty"><h3>Nothing queued</h3>
      <p class="muted">Drop Cardmarket envelope PDFs anywhere in this window. Each one is matched to a stamp from your inventory.</p></div></td></tr></tbody>`;
    refreshGenerate();
    return;
  }
  t.innerHTML = `<thead><tr><th class="c-ord">Order</th><th>Recipient</th><th>Postage</th><th>Status</th><th></th></tr></thead><tbody>${
    S.queue.map((r, idx) => {
      const { hard, soft } = r.status === 'done' ? { hard: [], soft: [] } : rowProblems(r);
      const p = target(r);
      const tag = r.status === 'done' ? '<span class="tag ok">printed</span>'
        : hard.length ? '<span class="tag bad">blocked</span>'
        : soft.length ? '<span class="tag warn">check</span>' : '<span class="tag blue">ready</span>';
      const why = [...hard, ...soft];
      return `<tr data-uid="${r.uid}" class="${S.selected === r.uid ? 'sel' : ''}${r.flash ? ' flash' : ''}${r.fresh ? ' arrive' : ''}" style="--i:${Math.min(idx, 12)}">
        <td class="mono c-ord">${esc(r.orderId || '–')}</td>
        <td>${esc(r.recipient.name || '–')}<div class="muted mono ord">${esc(r.orderId || '')}</div><div class="muted">${esc(r.recipient.postcode)} ${esc(r.recipient.city)} · ${esc(r.countryCode || '?')}</div></td>
        <td>${esc(p ? p.label : '–')}<div class="muted">${money(p && p.price_cents)}${r.stamps.length > 1 ? ` · ${r.stamps.length} stamps` : ''}</div></td>
        <td>${tag}${why.length ? `<div class="why">${why.map(esc).join('<br>')}</div>` : ''}</td>
        <td>${r.status === 'done' ? '' : `<button class="tiny ghost" data-rm="${r.uid}" title="Remove from queue" aria-label="Remove">✕</button>`}</td></tr>`;
    }).join('')}</tbody>`;
  S.queue.forEach(r => { r.flash = false; r.fresh = false; });
  $$('#queueTable tbody tr').forEach(tr => { tr.onclick = e => {
    if (e.target.dataset.rm) return removeRow(Number(e.target.dataset.rm));
    selectRow(Number(tr.dataset.uid));
  }; });
  refreshGenerate();
}

function refreshGenerate() {
  updateQueueCount();
  $('#dropzone').classList.toggle('compact', S.queue.length > 0);
  const ready = S.queue.filter(r => r.status !== 'done' && !blocking(r)).length;
  const btn = $('#btnGenerate');
  if (!btn.classList.contains('working')) {
    $('.txt', btn).textContent = ready ? `Generate & print (${ready})` : 'Generate & print';
    btn.disabled = !ready;
  }
}

export async function removeRow(uid) {
  const i = S.queue.findIndex(r => r.uid === uid);
  if (i < 0) return;
  if (S.queue[i].status !== 'done') await releaseRow(S.queue[i]);
  S.queue.splice(i, 1);
  if (S.selected === uid) { S.selected = null; clearPreview(); }
  renderQueue(); refreshBanner();
}

export async function selectRow(uid) {
  S.selected = uid; renderQueue();
  const r = S.queue.find(x => x.uid === uid);
  if (r) await previewWithStates(r);
}
/** The preview with a loading bar while it draws and a plain error with Try again if it cannot. */
async function previewWithStates(r) {
  const pane = $('#previewPane');
  const t = setTimeout(() => pane.classList.add('busy'), 120);
  try { await renderPreview(r); }
  catch (e) {
    console.error('preview failed', e);
    pane.innerHTML = `<div class="pv-head"><h2>Preview</h2></div><div class="view-error" role="alert"><div><b>This envelope could not be drawn.</b>
      <div class="muted">${esc(e.message || e)}</div></div><span class="spacer"></span><button class="small" id="pvRetry">Try again</button></div>`;
    $('#pvRetry').onclick = () => previewWithStates(r);
  } finally { clearTimeout(t); pane.classList.remove('busy'); }
}
export const reselect = () => { const r = S.queue.find(x => x.uid === S.selected); if (r) previewWithStates(r); };
export function clearPreview() {
  $('#previewPane').innerHTML = `<div class="pv-head"><h2>Preview</h2></div><div class="empty-pv">${EMPTY_ENV}
    <p>Select an envelope to see where its stamp lands.</p></div>`;
}

/* ---------- preview with draggable stamps ---------- */
let DRAG = null;
window.addEventListener('mousemove', e => { if (DRAG) DRAG.move(e); });
window.addEventListener('mouseup', () => { if (DRAG) { const d = DRAG; DRAG = null; d.end(); } });
const previewWidth = () => Math.max(280, Math.min(560, $('#previewPane').clientWidth - 48));
let previewSeq = 0;

async function renderPreview(r) {
  const seq = ++previewSeq;
  const pane = $('#previewPane');
  const p = target(r);
  const editable = r.status !== 'done' && !r.refused;
  const W = previewWidth();
  pane.innerHTML = `
    <div class="pv-head"><h2>${esc(r.recipient.name || 'Envelope')}</h2><span class="spacer"></span>
      <span class="mono muted">${esc(r.orderId || '')}</span></div>
    ${r.refused ? `<div class="msg bad pv-refused" role="alert"><b>Not stamped again.</b> ${esc(r.refused)}
      It was printed before. To send this order again, download a fresh envelope from Cardmarket.
      <div style="margin-top:8px"><button class="small" id="pvRemove">Remove from queue</button></div></div>` : ''}
    <div class="pv-tools">
      <select id="pvProduct" ${editable ? '' : 'disabled'} aria-label="Postage this envelope needs">${S.products.map(x =>
        `<option value="${x.id}" ${x.id === r.productId ? 'selected' : ''}>${esc(x.label)}, ${money(x.price_cents)}</option>`).join('')}</select>
      <select id="pvCountry" ${editable ? '' : 'disabled'} aria-label="Destination country">
        ${r.countryCode ? '' : '<option value="">Country?</option>'}${countryOptions(r.countryCode)}</select>
      <button id="pvReset" ${editable ? '' : 'disabled'}>Reset placement</button>
      <div class="wide muted small" id="pvPos" aria-live="polite"></div>
    </div>
    <div class="envwrap" id="pvWrap"></div>
    <div id="pvStamps" class="stamplist"></div>
    <div id="pvConfirm"></div>
    <div id="pvWarn"></div>
    <div class="addr">${esc(r.recipient.name)}<br>${r.recipient.street.map(esc).join('<br>')}<br>
      ${esc(r.recipient.postcode)} ${esc(r.recipient.city)}<br>${esc(r.recipient.country)}
      ${editable ? '<div class="muted small" style="margin-top:8px">Drag the stamp to move it. Red dashed areas are printed content it must not cover.</div>' : ''}</div>`;

  const refresh = () => { renderQueue(); renderPreview(r); };
  $('#pvProduct').onchange = async e => {
    await releaseRow(r);
    r.productId = e.target.value; r.productChosen = true;
    const st = await api.reserveStamp(r.productId);
    if (st) r.stamps = [st]; else toast('No available stamp of that type.', true);
    refreshBanner(); refresh();
  };
  $('#pvCountry').onchange = async e => {
    r.countryCode = e.target.value || null;
    const scope = r.countryCode === 'FR' ? 'domestic' : 'international';
    if (scope !== r.scope || !r.stamps.length) {
      r.scope = scope; r.productChosen = false;
      await releaseRow(r); await assignRow(r); refreshBanner();
    }
    refresh();
  };
  $('#pvReset').onclick = () => { r.offset = null; refresh(); };
  if ($('#pvRemove')) $('#pvRemove').onclick = () => removeRow(r.uid);

  const value = postageValue(r.stamps);
  const inStock = new Map((editable ? await api.stampSummary() : []).map(x => [x.product_id, x.available || 0]));
  if (seq !== previewSeq) return;
  const addable = S.products.filter(x => x.scope === r.scope && x.price_cents > 0 && inStock.get(x.id) > 0);
  $('#pvStamps').innerHTML = r.stamps.length || editable ? `
    <table class="grid compact"><tbody>
      ${r.stamps.map(s => `<tr><td class="mono">${esc(s.code || '#' + s.id)}</td>
        <td>${esc(s.product_label || s.product_id)}${s.tracked ? ' · tracked' : ''}</td>
        <td class="num">${money(s.price_cents)}</td>
        <td class="num">${editable && r.stamps.length > 1 ? `<button class="tiny ghost" data-unstamp="${s.id}">Remove</button>` : ''}</td></tr>`).join('')}
      <tr class="total"><td colspan="2">On the envelope${p ? `, needs ${money(p.price_cents)}` : ''}</td>
        <td class="num"><b>${money(value)}</b></td><td></td></tr>
    </tbody></table>
    ${editable && r.stamps.length && addable.length && r.stamps.length < stampsLeft() ? `<div class="toolbar" style="margin:8px 0 0">
      <select id="pvAddPid" aria-label="Stamp to add">${addable.map(x => `<option value="${x.id}">${esc(x.label)}, ${money(x.price_cents)} (${inStock.get(x.id)} left)</option>`).join('')}</select>
      <button id="pvAdd" class="small">Add another stamp</button></div>` : ''}` : '';
  $$('[data-unstamp]').forEach(b => { b.onclick = async () => {
    const id = Number(b.dataset.unstamp);
    await api.releaseStamps([id]);
    r.stamps = r.stamps.filter(s => s.id !== id); r.confirmed = false;
    refreshBanner(); refresh();
  }; });
  if ($('#pvAdd')) $('#pvAdd').onclick = async () => {
    const st = await api.reserveStamp($('#pvAddPid').value);
    if (!st) return toast('No available stamp of that type.', true);
    r.stamps.push(st); r.confirmed = false;
    refreshBanner(); refresh();
  };

  const reasons = editable ? confirmReasons(r) : [];
  $('#pvConfirm').innerHTML = reasons.length ? `<div class="caution ${r.confirmed ? '' : 'hard'}">
      ${reasons.map(esc).join('<br>')}
      <div style="margin-top:8px"><label class="check"><input type="checkbox" id="pvOk" ${r.confirmed ? 'checked' : ''}>
        <span>I have checked this. It can be printed.</span></label></div></div>` : '';
  if ($('#pvOk')) $('#pvOk').onchange = e => { r.confirmed = e.target.checked; refresh(); };

  const wrap = $('#pvWrap');
  const canvas = document.createElement('canvas');
  wrap.appendChild(canvas);
  const { pdfWidth, pdfHeight } = await renderPage(r.doc, r.page, canvas, W);
  if (seq !== previewSeq) return;
  const k = W / pdfWidth;
  wrap.style.width = W + 'px';
  for (const rect of r.analysis.safeRects) {
    const d = document.createElement('div');
    d.className = 'keepout';
    Object.assign(d.style, { left: rect.x * k + 'px', top: (pdfHeight - (rect.y + rect.h)) * k + 'px', width: rect.w * k + 'px', height: rect.h * k + 'px' });
    wrap.appendChild(d);
  }
  if (!r.stamps.length) { $('#pvWarn').innerHTML = warnHtml(rowWarnings(r)); return; }

  const boxes = r.stamps.map(st => {
    const box = document.createElement('div');
    box.className = 'stampbox' + (editable ? '' : ' locked');
    const sc = document.createElement('canvas');
    box.appendChild(sc); wrap.appendChild(box);
    return { box, sc, st };
  });
  const pl = placement();
  const draw = (offset) => {
    const rects = layoutStamps(pdfWidth, pdfHeight, r.stamps, pl, offset);
    const overlap = overlapEachOther(rects);
    rects.forEach((rc, i) => {
      const { box } = boxes[i];
      Object.assign(box.style, { left: rc.x * k + 'px', top: (pdfHeight - (rc.y + rc.h)) * k + 'px', width: rc.w * k + 'px', height: rc.h * k + 'px' });
      box.classList.toggle('bad', overlap || collides(rc, r.analysis.safeRects, padMm()) || outsidePage(rc, pdfWidth, pdfHeight));
    });
    const rc = rects[0];
    $('#pvPos').textContent = `Stamp ${(rc.w / MM).toFixed(1)} x ${(rc.h / MM).toFixed(1)} mm, ${(rc.x / MM).toFixed(1)} mm from the left, ${((pdfHeight - rc.y - rc.h) / MM).toFixed(1)} mm from the top`;
    return rects;
  };
  draw(r.offset);
  $('#pvWarn').innerHTML = warnHtml(rowWarnings(r));

  for (const { box, sc, st } of boxes) {
    try {
      await renderRegion(await stampDoc(st), st.page_index, { x: st.x, y: st.y, w: st.w, h: st.h }, sc, Math.round(st.w * pl.scalePct / 100 * k));
    } catch (e) { box.classList.add('bad'); box.title = e.message; }
    if (seq !== previewSeq) return;
    if (!editable) continue;
    box.onmousedown = e => {
      e.preventDefault();
      box.style.animation = 'none';
      const start = { x: e.clientX, y: e.clientY, dx: r.offset ? r.offset.dx : 0, dy: r.offset ? r.offset.dy : 0 };
      let cur = { dx: start.dx, dy: start.dy };
      DRAG = {
        move: (ev) => { cur = { dx: start.dx + (ev.clientX - start.x) / k, dy: start.dy - (ev.clientY - start.y) / k }; draw(cur); },
        end: () => { r.offset = cur; renderQueue(); $('#pvWarn').innerHTML = warnHtml(rowWarnings(r)); },
      };
    };
    // Keyboard: arrows move the stamp 1 mm, Shift+arrow 5 mm.
    box.tabIndex = 0;
    box.setAttribute('role', 'button');
    box.setAttribute('aria-label', 'Stamp position. Arrow keys move it 1 mm, Shift and an arrow 5 mm.');
    box.onkeydown = e => {
      const step = (e.shiftKey ? 5 : 1) * MM;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      box.style.animation = 'none';
      const o = r.offset || { dx: 0, dy: 0 };
      r.offset = { dx: o.dx + d[0], dy: o.dy + d[1] };
      draw(r.offset); renderQueue(); $('#pvWarn').innerHTML = warnHtml(rowWarnings(r));
    };
  }
}
const warnHtml = (w) => w.length ? `<ul class="warnlist">${w.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';

const stampDocCache = new Map();
async function stampDoc(st) {
  if (!stampDocCache.has(st.stored_path)) stampDocCache.set(st.stored_path, await loadPdf(await sheetBytes(st.stored_path)));
  return stampDocCache.get(st.stored_path);
}

/* ---------- generate ---------- */
let generating = false;
export const isGenerating = () => generating;

/** Main's refusals that need the user, kept on the row so the queue says what to do next. */
const REPEAT = /was already stamped on/i;
const ALREADY_OURS = /already carries a stamp from your inventory/i;
export function noteRefusal(r, message) {
  r.lastError = null;
  if (ALREADY_OURS.test(message)) { r.refused = message; return; }
  if (REPEAT.test(message)) { r.repeatAsk = message; r.confirmed = false; return; }
  r.lastError = message;
}

/** What one envelope sends to main: everything main needs to compose, check and record it (audit H5). */
function stampASpec(r) {
  return {
    envelopeBytes: r.bytes, pageIndex: r.page, stampIds: ids(r), offset: r.offset || null,
    ...(r.repeatAsk && r.confirmed ? { confirmRepeat: true } : {}),
    keepOut: r.analysis.safeRects,
    filename: `${r.orderId || 'order'}-${(r.recipient.name || 'recipient').replace(/[^\w]+/g, '_')}.pdf`,
    shipment: {
      order_id: r.orderId, marketplace: 'cardmarket', recipient_name: r.recipient.name,
      recipient_address: [...r.recipient.street, `${r.recipient.postcode} ${r.recipient.city}`].join('\n'),
      dest_country: r.recipient.country, dest_country_code: r.countryCode, scope: r.scope, product_id: r.productId,
      source_pdf: r.path, source_page: r.page,
      notes: r.combo ? `made up from ${r.stamps.length} stamps`
        : r.upgraded ? `${target(r) ? target(r).label : r.productId} out of stock, used ${r.stamps[0].product_label}` : null,
    },
  };
}

/**
 * Print every ready envelope. Each is one main-process call (api.envelope.stampA): main composes from its own
 * sheet records, checks placement, postage and the SD numbers in the finished PDF, then stages, records and
 * finalises. A refusal records and writes nothing and leaves the stamps reserved on the row.
 */
export async function generateReady() {
  if (generating) return;
  const todo = S.queue.filter(r => r.status !== 'done' && !blocking(r));
  if (!todo.length) return toast('Nothing ready to generate.', true);
  generating = true;
  const btn = $('#btnGenerate');
  btn.classList.add('working'); btn.disabled = true;
  const progress = (i) => { btn.style.setProperty('--p', i / todo.length); $('.txt', btn).textContent = `Printing ${Math.min(i + 1, todo.length)} of ${todo.length}`; };
  const made = [], failed = [], kept = [];
  try {
    for (const [i, r] of todo.entries()) {
      progress(i);
      try {
        const res = await api.envelope.stampA(stampASpec(r));
        r.status = 'done'; r.output = res.outputPath; r.flash = true;
        if (res.kept) kept.push(`${r.orderId || r.name}: ${res.outputPath}`);
        else made.push(res.outputPath);
        if (r.path) { try { await api.markDone(r.path, 'envelopes'); } catch {} }
      } catch (e) {
        noteRefusal(r, e.message);
        failed.push(`${r.orderId || r.name}: ${e.message}`);
      }
    }
    progress(todo.length);
    if (made.length) { try { await api.backupNow('batch'); } catch (e) { console.error('backup after batch failed', e); } }
    const openAfter = S.settings.open_pdf_after_generate === '1';
    if (made.length > 1 && $('#chkMerge').checked) {
      const merged = await mergePdfs((await api.readMany(made)).map(f => f.bytes));
      const mp = await api.writeOutput(`batch-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.pdf`, merged, openAfter);
      if (!openAfter) await api.revealOutput(mp);
      afterCreate({ title: `${plural(made.length, 'envelope')} ready to print`, sub: `Logged in Shipments. Merged print file ${openAfter ? 'opened' : 'shown in its folder'}.`, file: mp, count: made.length });
    } else if (made.length) {
      if (openAfter) await api.openOutput(made[0]);
      afterCreate({ title: `${plural(made.length, 'envelope')} ready to print`, sub: 'Logged in Shipments.', file: made.length === 1 ? made[0] : null, count: made.length });
    }
    if (failed.length) toast(`${failed.length} failed: ${failed[0]}`, true);
    if (kept.length) toast(`Printed and logged. ${plural(kept.length, 'file')} could not be moved to the output folder yet and will move at the next launch: ${kept.join('; ')}. Do not print these again.`, true);
    return { made: made.length + kept.length, failed };
  } finally {
    generating = false;
    btn.classList.remove('working'); btn.style.setProperty('--p', 0);
    renderQueue(); refreshBanner(); reselect();
  }
}

/* ---------- wiring ---------- */
export function wireShipmentA() {
  $('#btnAddEnvelopes').onclick = async (e) => { e.stopPropagation(); routeFiles(await api.pickEnvelopes()); };
  $('#dropzone').onclick = () => $('#btnAddEnvelopes').click();
  $('#btnClearQueue').onclick = async () => {
    const all = S.queue.flatMap(r => (r.status === 'done' ? [] : ids(r)));
    if (all.length) await api.releaseStamps(all);
    S.queue = []; S.selected = null; renderQueue(); clearPreview(); refreshBanner();
  };
  $('#btnAutoAssign').onclick = async () => { await assignAll(true); renderQueue(); reselect(); };
  $('#btnGenerate').onclick = () => generateReady();

  // Drop anywhere: stamp sheets go to inventory, envelopes to the queue, whatever screen is open.
  const dz = $('#dropzone');
  let depth = 0;
  document.addEventListener('dragenter', e => { e.preventDefault(); if (++depth === 1) dz.classList.add('hot'); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('dragleave', e => { e.preventDefault(); if (--depth <= 0) { depth = 0; dz.classList.remove('hot'); } });
  document.addEventListener('drop', async e => {
    e.preventDefault(); depth = 0; dz.classList.remove('hot');
    const paths = [...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(p => p && /\.pdf$/i.test(p));
    if (!paths.length) return toast('Drop PDF files.', true);
    await routeFiles(await api.readMany(paths));
  });
  api.onWatched(async (paths) => {
    try {
      const files = await api.readMany(paths);
      toast(`${plural(files.length, 'file')} picked up from your watched folder.`);
      await routeFiles(files);
    } catch (e) { fatal('Watched folder', e); }
  });

  // Keyboard: up/down move through the queue, Delete removes, Cmd/Ctrl+Enter generates.
  document.addEventListener('keydown', e => {
    if (currentView() !== 'new' || S.mode !== 'a' || modalOpen()) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName)) return;
    if (document.activeElement && document.activeElement.classList.contains('stampbox')) return;
    const i = S.queue.findIndex(r => r.uid === S.selected);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!S.queue.length) return;
      e.preventDefault();
      const n = i < 0 ? 0 : Math.min(S.queue.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
      selectRow(S.queue[n].uid);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && i >= 0) {
      e.preventDefault(); removeRow(S.selected);
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault(); generateReady();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    // While a batch prints, a stamp may be between commit and file (audit C2): keep the window open and release nothing.
    if (generating) { e.preventDefault(); e.returnValue = ''; return; }
    const held = S.queue.flatMap(r => (r.status === 'done' ? [] : r.stamps.map(st => st.id)));
    if (held.length) api.releaseStamps(held);
  });
  document.addEventListener('sns:resize', debounceReselect);
  clearPreview();
}
let resizeT;
const debounceReselect = () => { clearTimeout(resizeT); resizeT = setTimeout(reselect, 150); };
