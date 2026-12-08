// Settings, Envelope design: the user's logo above the return address and a font for each address block,
// on the envelopes the app makes (Create an envelope, Bulk). Main keeps the files (electron/design.js);
// this screen picks them through api.design and saves the choices as settings.
import { $, $$, S, esc, toast } from './core.js';

const SIZE_LABEL = { small: 'Small (10 mm high)', medium: 'Medium (15 mm high)', large: 'Large (20 mm high)' };
const STANDARD_LABEL = { Helvetica: 'Helvetica', 'Times-Roman': 'Times', Courier: 'Courier' };

const setRow = (label, html, note = '') => `<div class="setrow"><label>${label}</label><div class="val">${html}</div></div>${note ? `<div class="setnote">${note}</div>` : ''}`;

function fontSelect(key, info) {
  const cur = S.settings[key] || 'Helvetica';
  const opts = [...info.standardFonts.map(id => ({ v: id, t: STANDARD_LABEL[id] || id })),
    ...info.fonts.map(f => ({ v: `file:${f.id}`, t: f.name }))];
  return `<select data-design="${key}" aria-label="${key === 'font_sender' ? 'Return address font' : 'Recipient font'}">${opts.map(o =>
    `<option value="${esc(o.v)}" ${o.v === cur ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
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
    setRow('Logo', info.logo
      ? `<img class="designlogo" src="${info.logo.dataUrl}" alt="Your logo"><button class="small" id="dsLogo">Replace…</button><button class="small quiet" id="dsLogoOff">Remove</button>`
      : '<span class="muted">None</span><button class="small" id="dsLogo">Add logo…</button>',
    'PNG or JPEG. Printed top-left, above your return address, never under the stamp.'),
    ...(info.logo ? [
      setRow('Show the logo', `<input type="checkbox" id="dsShow" aria-label="Show the logo" ${s.logo_enabled !== '0' ? 'checked' : ''}>`),
      setRow('Logo size', `<select data-design="logo_size" aria-label="Logo size">${info.logoSizes.map(k =>
        `<option value="${k}" ${k === (s.logo_size || 'medium') ? 'selected' : ''}>${SIZE_LABEL[k] || k}</option>`).join('')}</select>`),
    ] : []),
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
  $('#dsLogo', host).onclick = () => run(() => d.addLogo(), 'Logo added. It shows on the next envelope you make.');
  if ($('#dsLogoOff', host)) $('#dsLogoOff', host).onclick = () => run(() => d.removeLogo(), 'Logo removed.');
  if ($('#dsShow', host)) $('#dsShow', host).onchange = async (e) => { S.settings = await api.setSettings({ logo_enabled: e.target.checked ? '1' : '0' }); };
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
