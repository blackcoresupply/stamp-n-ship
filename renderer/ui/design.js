// Settings, Envelope design: the saved images (logos, QR codes), the order number line and a font for each address block,
// on the envelopes the app makes (Create an envelope, Bulk). Main keeps the files (electron/design.js);
// this screen picks them through api.design and saves the choices as settings.
import { $, $$, S, esc, toast } from './core.js';

const SIZE_LABEL = { small: 'Small, 10 mm', medium: 'Medium, 15 mm', large: 'Large, 20 mm', xlarge: 'Extra large, 30 mm' };
const PLACE_LABEL = { 'top-left': 'Above the return address', 'lower-left': 'Lower left' };
const STANDARD_LABEL = { Helvetica: 'Helvetica', 'Times-Roman': 'Times', Courier: 'Courier' };

const setRow = (label, html, note = '') => `<div class="setrow"><label>${label}</label><div class="val">${html}</div></div>${note ? `<div class="setnote">${note}</div>` : ''}`;

function fontSelect(key, info) {
  const cur = S.settings[key] || 'Helvetica';
  const opts = [...info.standardFonts.map(id => ({ v: id, t: STANDARD_LABEL[id] || id })),
    ...info.fonts.map(f => ({ v: `file:${f.id}`, t: f.name }))];
  return `<select data-design="${key}" aria-label="${key === 'font_sender' ? 'Return address font' : 'Recipient font'}">${opts.map(o =>
    `<option value="${esc(o.v)}" ${o.v === cur ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
}

const options = (labels, keys, cur) => keys.map(k => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(labels[k] || k)}</option>`).join('');

function imageList(info) {
  if (!info.images.length) return '<span class="muted">None</span>';
  return `<ul class="designimages">${info.images.map(im => `<li data-image="${esc(im.id)}">
      <img class="designlogo" src="${im.dataUrl}" alt="">
      <input type="text" data-imgkey="name" value="${esc(im.name)}" maxlength="40" aria-label="Name of ${esc(im.name)}">
      <select data-imgkey="size" aria-label="Size of ${esc(im.name)}">${options(SIZE_LABEL, info.imageSizes, im.size)}</select>
      <select data-imgkey="place" aria-label="Place of ${esc(im.name)}">${options(PLACE_LABEL, info.imagePlaces, im.place)}</select>
      <label class="check"><input type="checkbox" data-imgkey="auto" ${im.auto ? 'checked' : ''}><span>Every envelope</span></label>
      <button class="small quiet" data-imgoff aria-label="Remove ${esc(im.name)}">Remove</button></li>`).join('')}</ul>`;
}

/** Fills #settingsDesign. Shows nothing when the app has no design API. */
export async function renderDesign(host = $('#settingsDesign')) {
  if (!host) return;
  const d = window.api && api.design;
  if (!d) { host.innerHTML = ''; return; }
  let info;
  try { info = await d.info(); } catch (e) { host.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`; return; }
  const s = S.settings;
  host.innerHTML = [
    setRow('Images', `${imageList(info)}<button class="small" id="dsImage">Add image…</button>`,
      'Logos, QR codes and other marks, PNG or JPEG. Saved here and picked for each envelope. Never printed under the stamp.'),
    setRow('Order number', `<label class="check"><input type="checkbox" id="dsOrder" ${s.print_order_number !== '0' ? 'checked' : ''}><span>Print it under the return address</span></label>`,
      'When an envelope has an order number. You can change it for each envelope.'),
    setRow('Return address font', fontSelect('font_sender', info)),
    setRow('Recipient font', fontSelect('font_recipient', info), 'A plain, easy-to-read font helps sorting machines read the address.'),
    setRow('Your fonts', `${info.fonts.length ? `<ul class="designfonts">${info.fonts.map(f =>
      `<li><span>${esc(f.name)}</span><button class="small quiet" data-fontoff="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">Remove</button></li>`).join('')}</ul>` : '<span class="muted">None</span>'}
      <button class="small" id="dsFont">Add font…</button>`, 'TrueType (.ttf) or OpenType (.otf). Use fonts you are licensed to print with.'),
  ].join('') + '<p class="setnote" style="padding-top:8px">Used on the envelopes the app makes. Marketplace envelopes keep their own layout.</p>';

  const run = async (fn, done) => {
    try { const r = await fn(); if (r !== null) { if (done) toast(done); await renderDesign(host); } }
    catch (e) { toast(e.message, true); }
  };
  $('#dsImage', host).onclick = () => run(() => d.addImage(), 'Image added. It goes on every envelope until you untick it.');
  $('#dsOrder', host).onchange = async (e) => { S.settings = await api.setSettings({ print_order_number: e.target.checked ? '1' : '0' }); };
  $$('[data-image]', host).forEach(li => {
    const id = li.dataset.image;
    li.querySelectorAll('[data-imgkey]').forEach(el => {
      el.onchange = async () => {
        const key = el.dataset.imgkey;
        try { await d.updateImage(id, { [key]: key === 'auto' ? el.checked : el.value }); }
        catch (e) { toast(e.message, true); await renderDesign(host); }
      };
    });
    li.querySelector('[data-imgoff]').onclick = () => run(() => d.removeImage(id), 'Image removed.');
  });
  $('#dsFont', host).onclick = () => run(async () => {
    const r = await d.addFont();
    if (r) toast(`${(r.info.fonts.find(f => f.id === r.id) || {}).name || 'Font'} added. Pick it for an address block above.`);
    return r;
  });
  $$('[data-fontoff]', host).forEach(b => { b.onclick = () => run(async () => {
    const r = await d.removeFont(b.dataset.fontoff);
    S.settings = await api.settings();
    return r;
  }, 'Font removed.'); });
  $$('[data-design]', host).forEach(sel => { sel.onchange = async () => {
    S.settings = await api.setSettings({ [sel.dataset.design]: sel.value });
  }; });
}
