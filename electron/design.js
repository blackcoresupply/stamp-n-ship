'use strict';
// The user's own envelope design: a logo above the return address and the font of each address block.
// Files are copied into the app's data folder (design/), so an envelope never depends on where the
// original file was. Nothing changes on an envelope until the user adds a file or picks a font.
// Kept free of Electron so it can be tested on plain Node.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOGO_MAX_BYTES = 5 * 1024 * 1024;
const FONT_MAX_BYTES = 15 * 1024 * 1024;
const MAX_FONTS = 20;
// Same ids as STANDARD_FONTS and LOGO_HEIGHTS_MM in renderer/lib/makeenvelope.js (tools/test-design.mjs checks).
const STANDARD_FONT_IDS = Object.freeze(['Helvetica', 'Times-Roman', 'Courier']);
const LOGO_SIZES = Object.freeze(['small', 'medium', 'large']);
const LOGO_EXTS = Object.freeze(['png', 'jpg']);

/** 'png', 'jpg' or null, from the file's first bytes (not its name). */
function imageType(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  return null;
}

/** 'ttf', 'otf' or null, from the font's first four bytes. Collections (.ttc) and web fonts are not taken. */
function fontType(buf) {
  if (buf.length < 12) return null;
  const tag = buf.toString('latin1', 0, 4);
  if (tag === 'OTTO') return 'otf';
  if (tag === '\x00\x01\x00\x00' || tag === 'true') return 'ttf';
  return null;
}

/** 'My Font-Bold (1).ttf' -> 'My Font-Bold (1)', kept to safe characters for a file name. */
const safeBase = (name) => path.basename(String(name), path.extname(String(name)))
  .replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 60) || 'Font';

function createDesign(dir) {
  const fontsDir = path.join(dir, 'fonts');
  const logoPath = () => LOGO_EXTS.map(e => path.join(dir, `logo.${e}`)).find(f => fs.existsSync(f)) || null;

  function readChecked(src, max, what) {
    let st;
    try { st = fs.statSync(src); } catch { throw new Error(`File not found: ${path.basename(String(src))}`); }
    if (!st.isFile()) throw new Error(`Not a file: ${path.basename(String(src))}`);
    if (st.size > max) throw new Error(`The ${what} file is too large: at most ${Math.round(max / 1024 / 1024)} MB.`);
    return fs.readFileSync(src);
  }

  function deleteLogo() {
    for (const e of LOGO_EXTS) fs.rmSync(path.join(dir, `logo.${e}`), { force: true });
  }

  /** The fonts the user added: [{ id, name }], id being the stored file name. */
  function fonts() {
    let names = [];
    try { names = fs.readdirSync(fontsDir); } catch { return []; }
    return names.filter(n => /\.(ttf|otf)$/i.test(n)).sort()
      .map(id => ({ id, name: id.replace(/-[0-9a-f]{8}\.(ttf|otf)$/i, '') }));
  }

  /** For Settings: { logo: { type, dataUrl } | null, fonts: [{ id, name }], standardFonts, logoSizes }. */
  function info() {
    const f = logoPath();
    const logo = f && { type: path.extname(f).slice(1),
      dataUrl: `data:image/${f.endsWith('png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(f).toString('base64')}` };
    return { logo: logo || null, fonts: fonts(), standardFonts: [...STANDARD_FONT_IDS], logoSizes: [...LOGO_SIZES] };
  }

  /** Copy a PNG or JPEG in as the logo, replacing any earlier one. */
  function addLogo(src) {
    const buf = readChecked(src, LOGO_MAX_BYTES, 'logo');
    const type = imageType(buf);
    if (!type) throw new Error('Use a PNG or JPEG image for the logo.');
    fs.mkdirSync(dir, { recursive: true });
    deleteLogo();
    fs.writeFileSync(path.join(dir, `logo.${type}`), buf);
    return info();
  }

  /** Copy a TrueType or OpenType font in. The same file added twice is stored once. Returns { id, info }. */
  function addFont(src) {
    const buf = readChecked(src, FONT_MAX_BYTES, 'font');
    const type = fontType(buf);
    if (!type) throw new Error('Use a TrueType (.ttf) or OpenType (.otf) font file.');
    const id = `${safeBase(src)}-${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8)}.${type}`;
    const have = fonts();
    if (!have.some(f => f.id === id)) {
      if (have.length >= MAX_FONTS) throw new Error(`At most ${MAX_FONTS} fonts. Remove one first.`);
      fs.mkdirSync(fontsDir, { recursive: true });
      fs.writeFileSync(path.join(fontsDir, id), buf);
    }
    return { id, info: info() };
  }

  function removeFont(id) {
    if (!fonts().some(f => f.id === id)) throw new Error('That font is not in the list.');
    fs.rmSync(path.join(fontsDir, id), { force: true });
    return info();
  }

  /** A font setting ('Helvetica', 'file:<id>') as buildEnvelope takes it. A font that is gone falls back to Helvetica. */
  function fontChoice(value) {
    const v = String(value || '');
    if (STANDARD_FONT_IDS.includes(v)) return { standard: v };
    const m = /^file:(.+)$/.exec(v);
    const font = m && fonts().find(f => f.id === m[1]);
    if (font) return { bytes: new Uint8Array(fs.readFileSync(path.join(fontsDir, font.id))), name: font.name };
    return { standard: 'Helvetica' };
  }

  /** The design part of buildEnvelope's spec, from the settings: { logo, fonts }. */
  function forEnvelope(settings) {
    const s = settings || {};
    const f = logoPath();
    const logo = f && s.logo_enabled !== '0'
      ? { bytes: new Uint8Array(fs.readFileSync(f)), type: path.extname(f).slice(1),
          size: LOGO_SIZES.includes(s.logo_size) ? s.logo_size : 'medium' }
      : null;
    return { logo, fonts: { sender: fontChoice(s.font_sender), recipient: fontChoice(s.font_recipient) } };
  }

  return { addLogo, removeLogo: () => { deleteLogo(); return info(); }, addFont, removeFont, fonts, info, fontChoice, forEnvelope };
}

module.exports = { LOGO_MAX_BYTES, FONT_MAX_BYTES, MAX_FONTS, STANDARD_FONT_IDS, LOGO_SIZES, imageType, fontType, createDesign };
