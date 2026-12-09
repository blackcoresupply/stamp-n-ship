// New shipment, mode B, "Many from a list": paste a list or import a CSV, fix the rows that need it, check them,
// then make them all in one go (docs/IPC.md, api.bulk).
// The main process reads the list (bulk.parse), checks every row again and counts stock across the batch
// (bulk.preview, reserves nothing), then makes each envelope through the same path as a single one, its own
// stamp each, and one merged print file (bulk.create). A made row can never be sent again; the Create button
// is off while a batch runs. Postage is one choice for France and one for abroad, as the batch takes it.
import { loadPdf, renderPage } from '../lib/pdfx.js';
import { $, S, esc, money, plural, toast, sleep, isCounterOnly, countryOptions, countryName, defaultProduct, debounce, openModal, closeModal, card, reduceMotion } from './core.js';
import { envelopeSizes } from './backend.js';
import { refreshBanner } from './chrome.js';
import { loadAddresses } from './addresses.js';
import { afterCreate, openPrint, printButtonHtml } from './print.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;   // bulk.parse refuses more (docs/IPC.md)
const REVEAL_MS = 70;                      // results land row by row after a batch

const K = { rows: [], size: 'C6', sizes: [], busy: false, seq: 0, stock: {}, editing: false, acceptUpgrade: false, repeatOrders: new Set() };
let nextId = 1;
const printable = (p) => p.printable === undefined || !!p.printable;
const madeRow = (r) => r.status === 'done' || r.status === 'kept';
const pending = () => K.rows.filter(r => !madeRow(r));
const counterRow = (r) => !!(r.data.countryCode && isCounterOnly(r.data.countryCode));
const repeatRow = (r) => r.problems.some(p => /was already stamped on/i.test(p));
const shortRow = (r) => r.problems.some(p => /^Not enough /.test(p));
/** Letters the envelope font cannot print at all (audit N37): blocking, the user retypes them. */
const unprintableRow = (r) => r.problems.some(p => /cannot be printed as typed/i.test(p));

/* ---------- what is sent to the main process ---------- */
/** A row as bulk.preview / bulk.create take it. Main checks every field again. */
const wire = (r) => ({ index: r.index, name: r.data.name, line1: r.data.line1, line2: r.data.line2, postcode: r.data.postcode,
  city: r.data.city, country: r.data.country, orderId: r.data.orderId });

function opts() {
  return {
    size: K.size,
    returnAddressId: Number($('#bulkFrom').value) || undefined,
    domesticProductId: $('#bulkDom').value || undefined,
    internationalProductId: $('#bulkIntl').value || undefined,
    acceptUpgrade: K.acceptUpgrade,
    ...($('#bulkNoStamp').checked ? { noStamp: true } : {}),
    // Audit N39: each order already stamped is confirmed on its own row; any other is skipped by main.
    confirmRepeatOrders: [...K.repeatOrders],
    marketplace: 'list',
  };
}

/** One row as a mode B spec, for its own preview drawing (the batch's postage for its country). */
function specFor(r) {
  const o = opts();
  return { size: o.size, returnAddressId: o.returnAddressId, acceptUpgrade: o.acceptUpgrade,
    ...(o.noStamp ? { noStamp: true } : {}), orderId: r.data.orderId || undefined,
    productId: (r.data.countryCode === 'FR' ? o.domesticProductId : o.internationalProductId) || undefined,
    recipient: { name: r.data.name, line1: r.data.line1, line2: r.data.line2, postcode: r.data.postcode, city: r.data.city, countryCode: r.data.countryCode } };
}

const newRow = (p) => ({ id: nextId++, index: p.index, problems: [...(p.problems || [])], status: 'checking', open: false,
  data: { name: p.name || '', line1: p.line1 || '', line2: p.line2 || '', postcode: p.postcode || '', city: p.city || '',
    country: p.country || '', countryCode: p.countryCode || null, orderId: p.orderId || '' } });

/* ---------- checking ---------- */
async function check() {
  if (K.busy) return;
  const seq = ++K.seq;
  const todo = pending();
  if (!todo.length) { render(); return; }
  todo.forEach(r => { r.status = 'checking'; });
  summary();
  let pv;
  try { pv = await api.bulk.preview(todo.map(wire), opts()); } catch (e) { if (seq === K.seq) { toast(`Could not check the list: ${e.message}`, true); todo.forEach(r => { r.status = 'fix'; }); render(); } return; }
  if (seq !== K.seq) return;
  const byIndex = new Map(pv.rows.map(x => [x.index, x]));
  todo.forEach(r => {
    let x = byIndex.get(r.index) || { ready: false, problems: ['Could not check this envelope.'] };
    // bulk.preview always reports an order already stamped; create honours confirmRepeatOrders. A row whose
    // only problem is an order the user confirmed on this row is therefore ready (audit N39).
    const confirmed = !!r.data.orderId && K.repeatOrders.has(r.data.orderId);
    r.problems = [...new Set(x.problems || [])].filter(p => !(confirmed && /was already stamped on/i.test(p)));
    if (confirmed && !r.problems.length) x = { ...x, ready: true };
    r.product = x.product || null; r.upgraded = !!x.upgraded;
    r.changedLines = Array.isArray(x.changedLines) ? x.changedLines : [];
    const was = r.status;
    r.status = x.ready ? 'ready' : 'fix';
    if (r.status === 'fix' && !r.seenFix) { r.open = true; r.seenFix = true; }
    if (was !== r.status) r.flash = false;
  });
  K.stock = pv.stock || {};
  render();
}
const recheck = debounce(check, 400);

/* ---------- drawing ---------- */
function chip(r) {
  if (r.status === 'fix' && counterRow(r)) return '<span class="tag warn">Counter</span>';
  if (r.status === 'fix' && unprintableRow(r)) return '<span class="tag bad">Retype</span>';
  return { checking: '<span class="tag dim">Checking</span>', ready: '<span class="tag ok">Ready</span>', fix: '<span class="tag bad">Fix</span>',
    making: '<span class="tag blue">Making</span>', done: '<span class="tag ok">✓ Made</span>', kept: '<span class="tag warn">Made, not moved yet</span>',
    failed: '<span class="tag bad">Not made</span>' }[r.status];
}

function postage(r) {
  if (!r.data.countryCode || counterRow(r)) return '<span class="muted">–</span>';
  const p = r.product;
  return p ? `<span class="small">${esc(p.label)}${r.upgraded ? ' <span class="muted">(dearer stand-in)</span>' : ''}</span>` : '<span class="muted">–</span>';
}

function editor(r) {
  const f = (key, label) => `<label class="field"><span>${label}</span><input data-edit="${r.id}" data-key="${key}" value="${esc(r.data[key] || '')}"></label>`;
  const nopv = r.status !== 'ready';
  return `<tr class="bk-edit" data-for="${r.id}"><td></td><td colspan="4"><div class="bk-detail ${nopv ? 'nopv' : ''}"><div>
    <div class="bk-fields">
      ${f('name', 'Name')}${f('line1', 'Street and number')}${f('line2', 'Building (optional)')}
      <div class="row2">${f('postcode', 'Postcode')}${f('city', 'City')}</div>
      <label class="field"><span>Country</span><select data-edit="${r.id}" data-key="countryCode">${r.data.countryCode ? '' : '<option value="" selected>Pick a country</option>'}${countryOptions(r.data.countryCode)}</select></label>
      ${f('orderId', 'Order (optional)')}
    </div>
    ${r.problems.length ? `<ul class="bk-probs">${r.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${printsAs(r)}
    ${repeatControl(r)}
    <div class="bk-editfoot"><button type="button" class="small" data-close="${r.id}">Done</button>
      <button type="button" class="small quiet" data-drop="${r.id}">Remove this row</button></div></div>
    ${nopv ? '' : `<div class="bk-pv" data-pv="${r.id}" aria-label="Preview of this envelope"><p class="muted small">Drawing the envelope…</p></div>`}
  </div></td></tr>`;
}

/** Each line as typed and as the envelope will print it (audit N37). Blocking when letters would come out as "?". */
function printsAs(r) {
  if (!r.changedLines || !r.changedLines.length) return '';
  const bad = unprintableRow(r);
  return `<div class="bk-printsas ${bad ? 'bad' : ''}"><div class="label">${bad ? 'Retype these in Latin letters' : 'Will print as'}</div>
    <ul>${r.changedLines.map(l => `<li><span class="from">${esc(l.from)}</span><span class="arr" aria-hidden="true">→</span><span class="to">${esc(l.to)}</span><span class="sr"> prints as ${esc(l.to)}</span></li>`).join('')}</ul></div>`;
}

/** An order already stamped: confirm this one order to stamp it again, or undo (audit N39). */
function repeatControl(r) {
  const id = r.data.orderId;
  if (!id) return '';
  if (K.repeatOrders.has(id)) return `<div class="bk-repeat"><span>Order <b>${esc(id)}</b> will be stamped again, as you confirmed.</span>
    <button type="button" class="small quiet" data-unrepeat="${r.id}">Undo</button></div>`;
  return repeatRow(r) ? `<div class="bk-repeat"><button type="button" class="small" data-repeat="${r.id}">Stamp order ${esc(id)} again</button>
    <span class="muted small">Only if the first envelope for it was not sent.</span></div>` : '';
}

function rowHtml(r, i) {
  const d = r.data;
  const addr = [d.line1, d.line2, [d.postcode, (d.city || '').toUpperCase()].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const why = (r.status === 'fix' || r.status === 'failed') && !r.open && r.problems.length ? `<div class="why">${esc(r.problems[0])}</div>`
    : r.status === 'ready' && r.changedLines && r.changedLines.length ? `<div class="why soft">Some letters print simplified: ${esc(r.changedLines[0].to)}</div>` : '';
  const out = r.output ? `<div class="mono muted">${esc(String(r.output).split(/[\\/]/).pop())}</div>` : '';
  const locked = madeRow(r) || K.busy;
  const country = d.countryCode ? esc(d.countryCode === 'FR' ? 'France' : countryName(d.countryCode)) : `<span class="muted">${esc(d.country || '?')}</span>`;
  return `<tr data-row="${r.id}" class="bk-row st-${r.status} ${r.open && !K.busy ? 'sel' : ''} ${r.flash ? 'flash' : ''} ${r.enter ? 'enter' : ''}" style="--i:${Math.min(i, 12)}">
      <td class="mono muted">${r.index}</td>
      <td><b>${esc(d.name || 'No name')}</b>${d.orderId ? ` <span class="muted mono">${esc(d.orderId)}</span>` : ''}
        <div class="muted">${esc(addr || 'No address')}</div>${why}${out}</td>
      <td class="nowrap">${country}</td>
      <td>${postage(r)}</td>
      <td class="nowrap bk-status">${chip(r)}
        ${locked ? '' : `<button type="button" class="tiny ghost" data-open="${r.id}" aria-expanded="${r.open}" aria-label="${r.open ? 'Close' : 'Edit'} line ${r.index}">${r.open ? 'Close' : r.status === 'fix' ? 'Fix' : 'Edit'}</button>`}</td>
    </tr>${r.open && !locked ? editor(r) : ''}`;
}

function summary() {
  const left = pending();
  const ready = left.filter(r => r.status === 'ready');
  const fix = left.filter(r => r.status === 'fix' || r.status === 'failed');
  const made = K.rows.filter(madeRow);
  const cents = ready.reduce((n, r) => n + ((r.product || {}).price_cents || 0), 0);
  const btn = $('#bulkCreate');
  if (!K.busy) {
    btn.disabled = !ready.length || left.some(r => r.status === 'checking');
    $('.txt', btn).textContent = ready.length ? `Create ${plural(ready.length, 'envelope')} · ${money(cents)}` : 'Create envelopes';
  }
  const stock = Object.values(K.stock || {}).filter(s => s.needed);
  const shortRows = left.filter(shortRow).length, repeats = left.filter(repeatRow).length;
  $('#bulkSummary').innerHTML = K.rows.length ? `<div class="bk-sum">
      <div><div class="label">Ready</div><div class="n">${ready.length}</div></div>
      <div><div class="label">To fix</div><div class="n ${fix.length ? 'warnn' : ''}">${fix.length}</div></div>
      <div><div class="label">Made</div><div class="n">${made.length}</div></div>
      <div><div class="label">Postage</div><div class="n">${money(cents)}</div></div></div>
    ${stock.length ? `<ul class="bk-stock">${stock.map(s => `<li><span>${esc(s.label)}</span><span class="mono">${s.needed} needed, ${s.available} in stock</span></li>`).join('')}</ul>` : ''}
    ${shortRows || K.acceptUpgrade ? `<label class="check bk-opt"><input type="checkbox" id="bulkUpgrade" ${K.acceptUpgrade ? 'checked' : ''}>
      <span>When a postage runs out, use the next dearer stamp of the same kind</span></label>` : ''}
    ${repeats ? `<p class="muted small">${plural(repeats, 'order')} already stamped: open the row to stamp it again, one order at a time.</p>` : ''}
    ${fix.length && ready.length ? '<p class="muted small">Rows to fix are left out. Fix them first, or create the ready ones now.</p>' : ''}` : '';
  if ($('#bulkUpgrade')) $('#bulkUpgrade').onchange = (e) => { K.acceptUpgrade = e.target.checked; check(); };
}

function render() {
  const wrap = $('#bulkTableWrap');
  $('#bMany .bulk').classList.toggle('read', K.rows.length > 0 && !K.editing);
  if (!K.rows.length) { wrap.innerHTML = ''; summary(); return; }
  wrap.innerHTML = `<table class="grid bk-table" id="bulkTable"><caption class="sr">Envelopes from the list</caption>
    <thead><tr><th>Line</th><th>Recipient</th><th>Country</th><th>Postage</th><th>Status</th></tr></thead>
    <tbody>${K.rows.map(rowHtml).join('')}</tbody></table>`;
  K.rows.forEach(r => { r.flash = false; r.enter = false; });
  summary();
  K.rows.filter(r => r.open && r.status === 'ready').forEach(r => showPreview(r));
}

/** The real mode B preview of one row (dashed STAMP box), drawn beside its fields; kept between redraws. */
async function showPreview(r) {
  const box = () => document.querySelector(`.bk-pv[data-pv="${r.id}"]`);
  const key = JSON.stringify(specFor(r));
  if (r.canvas && r.canvasKey === key) { if (box()) box().replaceChildren(r.canvas); return; }
  let pv;
  try { pv = await api.envelope.preview(specFor(r)); } catch (e) { if (box()) box().innerHTML = `<p class="muted small">${esc(e.message)}</p>`; return; }
  if (!pv.bytes) { if (box()) box().innerHTML = '<p class="muted small">No preview for this envelope.</p>'; return; }
  const c = document.createElement('canvas');
  await renderPage(await loadPdf(pv.bytes), 0, c, 300);
  r.canvas = c; r.canvasKey = key;
  if (box()) box().replaceChildren(c);
}

/* ---------- reading the list ---------- */
async function readList(input) {
  const res = await api.bulk.parse(input);
  const msg = (res.problems || []).map(p => `<div class="msg bad">${esc(p)}</div>`).join('');
  if (!res.rows.length) { $('#bulkMsg').innerHTML = msg || '<div class="msg bad">No envelopes found in that list.</div>'; return; }
  K.rows = [...K.rows.filter(madeRow), ...res.rows.map(newRow)];
  K.editing = false; K.repeatOrders = new Set();
  K.rows.forEach(r => { r.enter = !madeRow(r); });
  $('#bulkReadNote').textContent = `${plural(res.rows.length, 'envelope')} from your list${res.header ? ', header line used' : ''}.`;
  $('#bulkMsg').innerHTML = msg;
  render();
  await check();
}

/* ---------- creating ---------- */
function confirmCreate(ready) {
  const cents = ready.reduce((n, r) => n + ((r.product || {}).price_cents || 0), 0);
  return new Promise(resolve => {
    const bare = $('#bulkNoStamp').checked;
    openModal(card(`Create ${plural(ready.length, 'envelope')}?`, bare ? 'Without stamps' : `Uses ${plural(ready.length, 'stamp')}, ${money(cents)} of postage`,
      bare ? '<p>Each envelope is saved in your output folder with no stamp. Add postage before posting. Rows still to fix are left out.</p>'
        : '<p>Each envelope gets its own stamp from your inventory and is logged in Shipments. Rows still to fix are left out.</p>',
      '<span class="spacer"></span><button id="bkNo" data-esc>Cancel</button><button class="primary" id="bkYes">Create</button>'));
    $('#bkNo').onclick = () => { closeModal(); resolve(false); };
    $('#bkYes').onclick = () => { closeModal(); resolve(true); };
  });
}

async function createAll() {
  if (K.busy) return;
  const ready = pending().filter(r => r.status === 'ready');
  if (!ready.length || !(await confirmCreate(ready))) return;
  K.busy = true;
  const btn = $('#bulkCreate');
  btn.disabled = true; btn.classList.add('working'); btn.style.setProperty('--p', 0.08);
  $('.txt', btn).textContent = `Making ${plural(ready.length, 'envelope')}…`;
  ready.forEach(r => { r.status = 'making'; r.open = false; });
  render();
  let res;
  try {
    res = await api.bulk.create(ready.map(wire), opts());
  } catch (e) {
    ready.forEach(r => { r.status = 'ready'; });
    K.busy = false; btn.classList.remove('working'); btn.style.setProperty('--p', 0);
    $('#bulkMsg').innerHTML = `<div class="msg bad">${esc(e.message)}</div>`;
    render();
    return;
  }
  // The batch is done; its outcomes land row by row with the button filling.
  const byIndex = new Map(ready.map(r => [r.index, r]));
  for (const [i, x] of res.results.entries()) {
    const r = byIndex.get(x.index);
    if (!r) continue;
    if (x.ok) { r.status = x.kept ? 'kept' : 'done'; r.output = x.outputPath; }
    else if (x.skipped) { r.status = 'fix'; r.problems = [x.error]; }
    else { r.status = 'failed'; r.problems = [x.error]; }
    r.flash = true;
    btn.style.setProperty('--p', (i + 1) / res.results.length);
    $('.txt', btn).textContent = `Made ${res.results.slice(0, i + 1).filter(y => y.ok).length} of ${ready.length}`;
    render();
    if (!reduceMotion()) await sleep(REVEAL_MS);
  }
  try {
    if (res.made) { try { await api.backupNow('batch'); } catch (e) { console.error('backup after list failed', e); } }
    await finish(res);
  } finally {
    K.busy = false; btn.classList.remove('working'); btn.style.setProperty('--p', 0);
    refreshBanner(); await check();
  }
}

async function finish(res) {
  const openAfter = S.settings.open_pdf_after_generate === '1';
  const file = res.mergedPath || null;
  if (file) await (openAfter ? api.openOutput(file) : api.revealOutput(file)).catch(() => {});
  const kept = res.results.filter(x => x.ok && x.kept).length;
  const parts = [];
  if (res.made) parts.push(`<b>${plural(res.made, 'envelope')} made</b> and logged in Shipments.${file ? ` One file holds ${res.made === 1 ? 'it' : 'them all'}, ready to print.` : ''}`);
  if (kept) parts.push(`${plural(kept, 'envelope')} could not be moved to the output folder yet and will move at the next launch.`);
  if (res.skipped) parts.push(`${plural(res.skipped, 'row')} left out: ${esc(res.results.find(x => x.skipped).error)}`);
  if (res.stopped) parts.push(`The batch stopped: ${esc(res.stopped)} The rows after it were not made; their stamps are still in stock.`);
  if (res.mergeError) parts.push(`The single print file could not be made (${esc(res.mergeError)}); each envelope is in the output folder.`);
  $('#bulkMsg').innerHTML = `<div class="msg ${res.made ? 'ok' : 'bad'}">${parts.join(' ')}${file ? printButtonHtml('bulkPrint') : ''}</div>`;
  if ($('#bulkPrint')) $('#bulkPrint').onclick = () => openPrint({ file, count: res.made });
  if (res.made) afterCreate({ title: `${plural(res.made, 'envelope')} ready to print`, sub: $('#bulkNoStamp').checked ? 'Saved in your output folder.' : 'Logged in Shipments.', file, count: res.made });
}

/* ---------- wiring ---------- */
const productOptions = (scope, selected) => S.products.filter(p => p.scope === scope && printable(p))
  .map(p => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.label)} · ${money(p.price_cents)}</option>`).join('');

export async function renderBulk() {
  if (!K.sizes.length) K.sizes = (await envelopeSizes()).presets;
  const sz = $('#bulkSize');
  if (!sz.options.length) sz.innerHTML = K.sizes.map(s => `<option value="${esc(s.id)}" ${s.id === K.size ? 'selected' : ''}>${esc(s.label)}, ${s.widthMm} x ${s.heightMm} mm</option>`).join('');
  if (!$('#bulkDom').options.length) {
    $('#bulkDom').innerHTML = productOptions('domestic', defaultProduct('domestic'));
    $('#bulkIntl').innerHTML = productOptions('international', defaultProduct('international'));
  }
  await loadAddresses();
  const from = $('#bulkFrom'), keep = from.value;
  from.innerHTML = S.addresses.length
    ? S.addresses.map(a => `<option value="${a.id}" ${String(a.id) === keep || (!keep && a.is_default) ? 'selected' : ''}>${esc(a.label || a.name)}${a.is_default ? ' (default)' : ''}${!a.line1 || !a.city ? ', incomplete' : ''}</option>`).join('')
    : '<option value="">No return address yet</option>';
  render();
}

function onTable(e) {
  const t = e.target.closest('[data-open],[data-close],[data-drop],[data-repeat],[data-unrepeat]');
  if (t) {
    const id = Number(t.dataset.open || t.dataset.close || t.dataset.drop || t.dataset.repeat || t.dataset.unrepeat);
    const r = K.rows.find(x => x.id === id);
    if (!r) return;
    if (t.dataset.repeat || t.dataset.unrepeat) {
      if (t.dataset.repeat) K.repeatOrders.add(r.data.orderId); else K.repeatOrders.delete(r.data.orderId);
      check();
      return;
    }
    if (t.dataset.drop) { K.rows = K.rows.filter(x => x !== r); render(); check(); return; }
    r.open = t.dataset.open ? !r.open : false;
    render();
    if (t.dataset.close) check();
    const back = document.querySelector(`[data-open="${id}"]`);
    if (back && !r.open) back.focus();
    else if (r.open) document.querySelector(`[data-edit="${id}"]`)?.focus();
    return;
  }
  const tr = e.target.closest('tr.bk-row');
  if (tr && !e.target.closest('select, button, input')) {
    const r = K.rows.find(x => x.id === Number(tr.dataset.row));
    if (!r || K.busy || madeRow(r)) return;
    r.open = !r.open;
    render();
  }
}

function onEdit(e) {
  const el = e.target;
  if (!el.dataset.edit) return;
  const r = K.rows.find(x => x.id === Number(el.dataset.edit));
  const v = el.value.trim();
  if (el.dataset.key === 'orderId' && r.data.orderId !== v) K.repeatOrders.delete(r.data.orderId);
  r.data = el.dataset.key === 'countryCode' ? { ...r.data, countryCode: v || null, country: v } : { ...r.data, [el.dataset.key]: v };
  if (e.type === 'change') check(); else recheck();
}

async function importFile(f) {
  if (f.size > MAX_FILE_BYTES) return toast('That file is over 2 MB. Split the list and import it in parts.', true);
  // Bytes, not text: the main process reads UTF-8 and Windows-1252 (Excel's French CSV) alike.
  await readList(new Uint8Array(await f.arrayBuffer()));
}

export function wireBulk() {
  $('#bulkRead').onclick = () => {
    const text = $('#bulkText').value;
    if (!text.trim()) return toast('Paste a list or import a CSV file first.', true);
    readList(text).catch(e => toast(e.message, true));
  };
  $('#bulkText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('#bulkRead').click(); } });
  $('#bulkImport').onclick = () => $('#bulkFile').click();
  $('#bulkImport2').onclick = () => $('#bulkFile').click();
  $('#bulkFile').onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) importFile(f).catch(err => toast(err.message, true));
  };
  $('#bulkTableWrap').addEventListener('click', onTable);
  $('#bulkTableWrap').addEventListener('input', onEdit);
  $('#bulkTableWrap').addEventListener('change', onEdit);
  $('#bulkSize').onchange = (e) => { K.size = e.target.value; check(); };
  ['#bulkFrom', '#bulkDom', '#bulkIntl'].forEach(id => { $(id).onchange = () => check(); });
  $('#bulkNoStamp').onchange = () => {
    const off = $('#bulkNoStamp').checked;
    $('#bulkDom').disabled = off; $('#bulkIntl').disabled = off;
    check();
  };
  $('#bulkCreate').onclick = () => createAll().catch(e => toast(e.message, true));
  $('#bulkClear').onclick = () => {
    if (K.busy) return;
    K.rows = []; K.stock = {}; K.acceptUpgrade = false; K.repeatOrders = new Set();
    $('#bulkText').value = ''; $('#bulkMsg').innerHTML = '';
    K.editing = false; render();
  };
  $('#bulkChange').onclick = () => { K.editing = true; render(); $('#bulkText').focus(); };
}

/** For the scripted UI run. */
export const bulkState = () => K;
