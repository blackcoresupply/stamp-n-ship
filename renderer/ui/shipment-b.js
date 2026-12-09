// New shipment, mode B: create an envelope inside the app (docs/IPC.md, api.envelope).
// The screen draws a to-scale sketch at once (stamp placed by layoutStamps(), the function the output
// uses), then swaps in the real PDF from envelope.preview(), which reserves nothing. Create is enabled
// only when the preview says the spec is ready; envelope.create() reserves, builds, records, finalises.
import { loadPdf, renderPage, MM } from '../lib/pdfx.js';
import { layoutStamps } from '../lib/compose.js';
import { CELL_W, CELL_H } from '../lib/stampsheet.js';
import { $, $$, S, esc, money, toast, show, placement, isCounterOnly, countryOptions, countryName, defaultProduct, debounce } from './core.js';
import { xapi, envelopeSizes } from './backend.js';
import { refreshBanner } from './chrome.js';
import { loadAddresses, addressLines } from './addresses.js';
import { afterCreate, openPrint, printButtonHtml } from './print.js';

const B = { size: 'C6', sizes: [], custom: null, productChosen: false, busy: false, acceptUpgrade: false, pv: null, tried: false,
  lib: [], images: null, known: [], orderPrefSet: false };
const val = (id) => $('#' + id).value.trim();
const num = (id) => Number(val(id).replace(',', '.'));
const scopeOf = (code) => (code === 'FR' ? 'domestic' : 'international');
const printable = (p) => p.printable === undefined || !!p.printable;

function dims() {
  if (B.size === 'custom') return { w: num('envW'), h: num('envH') };
  const s = B.sizes.find(x => x.id === B.size) || B.sizes[0];
  return { w: s.widthMm, h: s.heightMm };
}

export async function renderEnvelopeForm() {
  if (!B.sizes.length) ({ presets: B.sizes, custom: B.custom } = await envelopeSizes());
  const maxW = Math.max(...B.sizes.map(s => s.widthMm), 229);
  const k = 56 / maxW;
  $('#envSizes').innerHTML = [...B.sizes, { id: 'custom', label: 'Custom', widthMm: 190, heightMm: 120 }].map(s => `
    <button type="button" class="size" role="radio" data-size="${esc(s.id)}" aria-checked="${s.id === B.size}">
      <span class="glyph" style="width:${Math.round(s.widthMm * k)}px;height:${Math.round(s.heightMm * k)}px${s.id === 'custom' ? ';border-style:dashed' : ''}"></span>
      <span class="nm">${esc(s.label)}</span><span class="mm">${s.id === 'custom' ? 'your size' : `${s.widthMm} x ${s.heightMm}`}</span></button>`).join('');
  // One stop in the Tab order, arrows move the choice (radio group pattern).
  $$('#envSizes .size').forEach(b => {
    b.tabIndex = b.dataset.size === B.size ? 0 : -1;
    b.onclick = () => { B.size = b.dataset.size; renderEnvelopeForm(); };
  });
  $('#envCustom').classList.toggle('hidden', B.size !== 'custom');
  if (B.custom) {
    $('#envW').placeholder = `${B.custom.minWidthMm} to ${B.custom.maxWidthMm}`;
    $('#envH').placeholder = `${B.custom.minHeightMm} to ${B.custom.maxHeightMm}`;
  }

  if (!$('#rcCountry').options.length) $('#rcCountry').innerHTML = countryOptions('FR');
  await loadAddresses();
  const from = $('#envFrom'), keep = from.value;
  from.innerHTML = S.addresses.length
    ? S.addresses.map(a => `<option value="${a.id}" ${String(a.id) === keep || (!keep && a.is_default) ? 'selected' : ''}>${esc(a.label || a.name)}${a.is_default ? ' (default)' : ''}${!a.line1 || !a.city ? ', incomplete' : ''}</option>`).join('')
    : '<option value="">No return address yet</option>';
  renderFromFix();
  await fillProducts();
  if (!B.orderPrefSet) { $('#envPrintOrder').checked = S.settings.print_order_number !== '0'; B.orderPrefSet = true; }
  await fillImages();
  syncNoStamp();
  update();
}

/** The saved images (Settings, Envelope design) as one tick box each; those set to "every envelope" start ticked. */
async function fillImages() {
  try { B.lib = window.api && api.design ? (await api.design.info()).images : []; } catch { B.lib = []; }
  // First time: the images set to go on every envelope. Later: keep the user's picks, and tick
  // any image added since (Settings) that is set to go on every envelope.
  const fresh = B.lib.filter(im => !B.known.includes(im.id));
  if (B.images === null) B.images = [];
  B.images = [...B.images.filter(id => B.lib.some(im => im.id === id)), ...fresh.filter(im => im.auto).map(im => im.id)];
  B.known = B.lib.map(im => im.id);
  $('#envImages').innerHTML = B.lib.length
    ? B.lib.map(im => `<label class="check"><input type="checkbox" data-envimg="${esc(im.id)}" ${B.images.includes(im.id) ? 'checked' : ''}>
        <img src="${im.dataUrl}" alt=""><span>${esc(im.name)}</span></label>`).join('')
    : '<span class="muted small">None yet. Add logos or QR codes in Settings, Envelope design.</span>';
  $$('#envImages [data-envimg]').forEach(cb => { cb.onchange = () => {
    const id = cb.dataset.envimg;
    B.images = cb.checked ? [...B.images.filter(x => x !== id), id] : B.images.filter(x => x !== id);
    update();
  }; });
}

const noStamp = () => $('#envNoStamp').checked;
function syncNoStamp() {
  $('#envProduct').disabled = noStamp();
  $('#envCreate').textContent = noStamp() ? 'Create envelope' : 'Create & print';
}

/**
 * Addresses copied from the old app have only a name and postcode (v0.2 kept no street or city). The first
 * time one is used here, ask for the missing lines inline and save them to the address book.
 */
function renderFromFix() {
  const box = $('#envFromFix');
  const a = S.addresses.find(x => String(x.id) === $('#envFrom').value);
  if (!a || (a.line1 && a.city)) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="msg fromfix"><b>This return address needs its street and city.</b>
      ${esc(a.name || a.label || '')}${a.postcode ? `, ${esc(a.postcode)}` : ''} has no street or city yet; the old version didn’t keep them.
      Add them once and they are saved for every envelope.
      <label class="field"><span>Street and number</span><input id="fxLine1" value="${esc(a.line1 || '')}" autocomplete="address-line1"></label>
      <div class="row2"><label class="field"><span>Building (optional)</span><input id="fxLine2" value="${esc(a.line2 || '')}"></label>
        <label class="field"><span>City</span><input id="fxCity" value="${esc(a.city || '')}" autocomplete="address-level2"></label></div>
      <div id="fxMsg"></div>
      <button type="button" class="small primary" id="fxSave">Save address</button></div>`;
  const save = async () => {
    const line1 = $('#fxLine1').value.trim(), city = $('#fxCity').value.trim();
    if (!line1 || !city) { $('#fxMsg').innerHTML = '<div class="msg bad">Add the street and the city.</div>'; return; }
    try {
      await xapi.addresses.save({ ...a, line1, line2: $('#fxLine2').value.trim(), city });
      await loadAddresses(); S.settings = await api.settings();
      const keep = String(a.id);
      $('#envFrom').innerHTML = S.addresses.map(x => `<option value="${x.id}" ${String(x.id) === keep ? 'selected' : ''}>${esc(x.label || x.name)}${x.is_default ? ' (default)' : ''}${!x.line1 || !x.city ? ', incomplete' : ''}</option>`).join('');
      renderFromFix(); update(); toast('Return address saved.');
    } catch (e) { $('#fxMsg').innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; }
  };
  $('#fxSave').onclick = save;
  box.querySelectorAll('input').forEach(i => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }));
}

async function fillProducts() {
  const scope = scopeOf($('#rcCountry').value);
  const stock = new Map((await api.stampSummary()).map(x => [x.product_id, x.available || 0]));
  const sel = $('#envProduct');
  const keep = B.productChosen ? sel.value : defaultProduct(scope);
  sel.innerHTML = S.products.filter(p => p.scope === scope && printable(p))
    .map(p => `<option value="${p.id}" ${p.id === keep ? 'selected' : ''}>${esc(p.label)}, ${money(p.price_cents)} (${stock.get(p.id) || 0} left)</option>`).join('');
  B.stock = stock;
}

/* ---------- spec ---------- */
function buildSpec() {
  const { w, h } = dims();
  return {
    size: B.size,
    ...(B.size === 'custom' ? { widthMm: w, heightMm: h } : {}),
    recipient: { name: val('rcName'), line1: val('rcLine1'), line2: val('rcLine2'),
      postcode: val('rcPostcode'), city: val('rcCity'), countryCode: $('#rcCountry').value },
    returnAddressId: Number($('#envFrom').value) || undefined,
    productId: noStamp() ? undefined : ($('#envProduct').value || undefined),
    acceptUpgrade: B.acceptUpgrade,
    ...(noStamp() ? { noStamp: true } : {}),
    orderId: val('envOrder') || undefined,
    printOrder: $('#envPrintOrder').checked,
    images: B.lib.filter(im => B.images && B.images.includes(im.id)).map(im => im.id),
    ...(B.confirmRepeat ? { confirmRepeat: true } : {}),
  };
}

/** What the screen can tell without the backend; the backend's own problems come from preview(). */
function localProblems() {
  const out = [];
  const code = $('#rcCountry').value;
  if (isCounterOnly(code) && !noStamp()) out.push(`${code} is outside the EU. Take this one to the counter.`);
  if (!S.addresses.length) out.push('Add a return address first (Return addresses screen).');
  const from = S.addresses.find(a => String(a.id) === $('#envFrom').value);
  if (from && (!from.line1 || !from.city)) out.push('Add the return address’s street and city first.');
  return out;
}

/* ---------- sketch preview ---------- */
const mmRect = (rc, hPt) => ({ x: rc.x / MM, y: (hPt - rc.y - rc.h) / MM, w: rc.w / MM, h: rc.h / MM });

function stampSvg(r, label) {
  const holes = [];
  for (let i = 0; i < 9; i++) { const x = r.x + r.w * (i + .5) / 9; holes.push([x, r.y], [x, r.y + r.h]); }
  for (let i = 0; i < 5; i++) { const y = r.y + r.h * (i + .5) / 5; holes.push([r.x, y], [r.x + r.w, y]); }
  const rr = Math.min(r.w, r.h) * 0.035;
  return `<g class="stampg"><rect class="st" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="0.6"/>
    ${holes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${rr}" fill="#F7F7F4"/>`).join('')}
    <rect class="st-band" x="${r.x}" y="${r.y + r.h * 0.4}" width="${r.w}" height="${r.h * 0.2}" opacity=".25"/>
    <text x="${r.x + r.w * 0.06}" y="${r.y + r.h * 0.3}" fill="#fff" font-size="${r.h * 0.16}" font-weight="700" font-family="Archivo, sans-serif">${esc(label)}</text>
    <text x="${r.x + r.w * 0.06}" y="${r.y + r.h * 0.86}" fill="#fff" font-size="${r.h * 0.12}" font-family="ui-monospace, monospace">SD ··· ··· ···</text></g>`;
}
const textLines = (lines, x, y, size, cls) =>
  lines.map((l, i) => `<text class="txt ${cls || ''}" x="${x}" y="${y + i * size * 1.3}" font-size="${size}">${esc(l)}</text>`).join('');

function recipientLines() {
  const code = $('#rcCountry').value;
  const r = [val('rcName'), val('rcLine1'), val('rcLine2'), [val('rcPostcode'), val('rcCity').toUpperCase()].filter(Boolean).join(' ')];
  if (code && code !== 'FR') r.push(countryName(code).toUpperCase());
  return r.filter(Boolean);
}

function drawSketch() {
  const { w, h } = dims();
  $('#envDims').textContent = w > 0 && h > 0 ? `${w} x ${h} mm` : '';
  if (!(w > 0 && h > 0)) { $('#envStage').innerHTML = '<p class="muted">Enter a width and height.</p>'; return; }
  const wPt = w * MM, hPt = h * MM;
  const prod = S.products.find(p => p.id === $('#envProduct').value);
  const st = mmRect(layoutStamps(wPt, hPt, [{ w: CELL_W, h: CELL_H }], placement())[0], hPt);
  const from = S.addresses.find(a => String(a.id) === $('#envFrom').value);
  const rec = recipientLines();
  const fs = Math.max(3.2, Math.min(4.6, h / 28));
  const pad = 14;
  $('#envStage').innerHTML = `<svg viewBox="${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}" width="${Math.min(520, (w + pad * 2) * 2.2)}" role="img" aria-label="Envelope preview, ${w} by ${h} mm">
    <rect class="paper" x="0" y="0" width="${w}" height="${h}" rx="1"/>
    ${textLines(from ? addressLines(from) : ['Return address'], 8, 10, fs * 0.72, from ? '' : 'ghost')}
    ${textLines(rec.length ? rec : ['Recipient name', 'Street and number', 'Postcode CITY'], w * 0.42, h * 0.56, fs, rec.length ? '' : 'ghost')}
    ${noStamp() ? '' : stampSvg(st, prod ? prod.label : 'Stamp')}
    <path class="dim" d="M0 ${h + 7}H${w}M0 ${h + 4.5}v5M${w} ${h + 4.5}v5"/>
    <text class="dimt" x="${w / 2}" y="${h + 12.5}" text-anchor="middle" font-size="4">${w} mm</text>
    <path class="dim" d="M${w + 7} 0V${h}M${w + 4.5} 0h5M${w + 4.5} ${h}h5"/>
    <text class="dimt" x="${w + 9}" y="${h / 2}" font-size="4" transform="rotate(90 ${w + 9} ${h / 2})" text-anchor="middle">${h} mm</text>
  </svg>`;
}

/* ---------- real preview and state ---------- */
let pvSeq = 0;
const realPreview = debounce(async () => {
  if (!xapi.hasPreview) return;
  const seq = ++pvSeq;
  try {
    const pv = await xapi.envelope.preview(buildSpec());
    if (seq !== pvSeq) return;
    B.pv = pv;
    if (pv.bytes) {
      const doc = await loadPdf(pv.bytes);
      const c = document.createElement('canvas');
      await renderPage(doc, 0, c, Math.min(520, $('#envStage').clientWidth - 48));
      if (seq !== pvSeq) return;
      $('#envStage').replaceChildren(c);
    }
    showState();
  } catch (e) { console.warn('envelope.preview failed', e); }
}, 250);

function showState() {
  const pv = B.pv;
  const problems = [...localProblems(), ...(pv ? pv.problems || [] : [])];
  const ready = xapi.hasPreview ? !!(pv && pv.ready) && !localProblems().length : !problems.length;
  $('#envCreate').disabled = B.busy || !ready;
  const parts = [];
  if (pv && pv.upgrade) {
    parts.push(`<div class="caution"><label class="check"><input type="checkbox" id="envUpgrade" ${B.acceptUpgrade ? 'checked' : ''}>
      <span>${esc(pv.product ? pv.product.label : 'This postage')} is out of stock. Use ${esc(pv.upgrade.label)} instead, ${money(pv.upgrade.extra_cents)} more.</span></label></div>`);
  }
  if (pv && pv.changedText) parts.push('<div class="msg info">Some letters are not in the envelope font and print simplified (Ł becomes L).</div>');
  if (problems.length && (B.tried || recipientLines().length)) parts.push(`<ul class="warnlist">${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`);
  if (B.result) parts.unshift(B.result);
  $('#envMsg').innerHTML = parts.join('');
  if ($('#envUpgrade')) $('#envUpgrade').onchange = (e) => { B.acceptUpgrade = e.target.checked; update(); };
}

function update() { B.result = null; drawSketch(); showState(); realPreview(); }

/* ---------- create ---------- */
async function create(e) {
  e.preventDefault();
  if (B.busy) return;
  B.tried = true;
  if ($('#envCreate').disabled) return showState();
  B.busy = true;
  const btn = $('#envCreate');
  btn.disabled = true; btn.textContent = 'Creating';
  try {
    const res = await xapi.envelope.create(buildSpec());
    const out = res && (res.outputPath || res.output);
    ['rcName', 'rcLine1', 'rcLine2', 'rcPostcode', 'rcCity', 'envOrder'].forEach(id => { $('#' + id).value = ''; });
    B.acceptUpgrade = false; B.tried = false;
    await fillProducts(); refreshBanner(); drawSketch(); realPreview();
    B.result = `<div class="msg ok"><b>Envelope created.</b> ${res.noStamp ? 'No stamp: add postage before posting it.'
      : `Stamp ${esc(res.stamp ? res.stamp.code || res.stamp.label : '')}${res.trackingNumber ? `, tracking <span class="mono">${esc(res.trackingNumber)}</span>` : ''}.`}
      ${out ? `<span class="mono">${esc(String(out).split(/[\\/]/).pop())}</span>` : ''}${out && !res.kept ? printButtonHtml('envPrint') : ''}</div>`;
    B.printFile = out && !res.kept ? out : null;
    afterCreate({ title: 'Envelope ready to print', sub: res.noStamp ? 'Saved in your output folder.' : 'Logged in Shipments.', file: B.printFile });
    if (out) { if (S.settings.open_pdf_after_generate === '1') await api.openOutput(out); else await api.revealOutput(out); }
    B.confirmRepeat = false;
  } catch (err) {
    const repeat = /was already stamped on/i.test(err.message);
    B.result = `<div class="msg ${repeat ? '' : 'bad'}">${esc(err.message)}${repeat
      ? ' <button type="button" class="small" id="envRepeat">Stamp it again</button>' : ''}</div>`;
  } finally {
    B.busy = false; syncNoStamp();
    showState();
    if ($('#envPrint')) $('#envPrint').onclick = () => openPrint({ file: B.printFile });
    const again = $('#envRepeat');
    if (again) again.onclick = () => { B.confirmRepeat = true; $('#envForm').requestSubmit(); };
  }
}

export function wireShipmentB() {
  $('#envSizes').addEventListener('keydown', async (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const ids = $$('#envSizes .size').map(b => b.dataset.size);
    B.size = ids[(ids.indexOf(B.size) + step + ids.length) % ids.length];
    await renderEnvelopeForm();
    $(`#envSizes .size[data-size="${B.size}"]`).focus();
  });
  $('#envForm').addEventListener('submit', create);
  $('#envForm').addEventListener('input', (e) => { if (e.target.id !== 'envUpgrade') { B.confirmRepeat = false; update(); } });
  $('#rcCountry').addEventListener('change', async () => { B.productChosen = false; B.acceptUpgrade = false; await fillProducts(); update(); });
  $('#envProduct').addEventListener('change', () => { B.productChosen = true; B.acceptUpgrade = false; update(); });
  $('#envFrom').addEventListener('change', () => { renderFromFix(); update(); });
  $('#envManage').onclick = () => show('addresses');
  $('#envImagesManage').onclick = () => show('settings');
  $('#envNoStamp').addEventListener('change', () => { B.acceptUpgrade = false; syncNoStamp(); });
  $('#envReset').onclick = () => {
    $('#envForm').reset(); $('#rcCountry').value = 'FR';
    $('#envPrintOrder').checked = S.settings.print_order_number !== '0';
    B.productChosen = false; B.acceptUpgrade = false; B.tried = false; B.images = null; B.known = [];
    fillProducts().then(fillImages).then(() => { syncNoStamp(); update(); });
  };
}

/** For the scripted UI run: fill the form with invented data. */
export function fillDemo() {
  Object.entries({ rcName: 'Camille Exemple', rcLine1: '17 Rue Fictive des Essais', rcLine2: '', rcPostcode: '69003', rcCity: 'Lyon' })
    .forEach(([id, v]) => { $('#' + id).value = v; });
  update();
}
