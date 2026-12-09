'use strict';
// The user's own envelope design: saved images (logos, QR codes) and the font of each address block.
// Images are kept like stamps in a small library: each has a name, a size, a place (above the return
// address or lower left) and whether it goes on every envelope. An envelope can also name its own set.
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
const LOGO_SIZES = Object.freeze(['small', 'medium', 'large', 'xlarge']);
const IMAGE_PLACES = Object.freeze(['top-left', 'lower-left']);
const MAX_IMAGES = 30;
const NAME_MAX = 40;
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
  const imagesDir = path.join(dir, 'images');
  const indexPath = path.join(imagesDir, 'index.json');
  const logoPath = () => LOGO_EXTS.map(e => path.join(dir, `logo.${e}`)).find(f => fs.existsSync(f)) || null;

  const validEntry = (e) => e && typeof e === 'object' && /^[0-9a-f]{12}$/.test(e.id) && LOGO_EXTS.includes(e.type)
    && fs.existsSync(path.join(imagesDir, `${e.id}.${e.type}`));
  const normal = (e) => ({ id: e.id, type: e.type,
    name: String(e.name || 'Image').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || 'Image',
    size: LOGO_SIZES.includes(e.size) ? e.size : 'medium',
    place: IMAGE_PLACES.includes(e.place) ? e.place : 'top-left',
    auto: e.auto === true });
  function readIndex() {
    try {
      const list = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      return Array.isArray(list) ? list.filter(validEntry).map(normal) : [];
    } catch { return []; }
  }
  function writeIndex(list) {
    fs.mkdirSync(imagesDir, { recursive: true });
    const tmp = `${indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list.map(normal), null, 1));
    fs.renameSync(tmp, indexPath);
  }
  const imageFile = (e) => path.join(imagesDir, `${e.id}.${e.type}`);

  /** Store image bytes in the library (the same image twice is stored once). Returns its entry. */
  function storeImage(buf, type, fields) {
    const id = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
    const list = readIndex();
    const have = list.find(e => e.id === id);
    if (have) return have;
    if (list.length >= MAX_IMAGES) throw new Error(`At most ${MAX_IMAGES} images. Remove one first.`);
    fs.mkdirSync(imagesDir, { recursive: true });
    fs.writeFileSync(path.join(imagesDir, `${id}.${type}`), buf);
    const entry = normal({ id, type, ...fields });
    writeIndex([...list, entry]);
    return entry;
  }

  /**
   * The single logo of 0.4.1 (design/logo.png) becomes the first library image, with its size and
   * on/off setting, so envelopes look the same after the update. Runs once; the old file is then removed.
   */
  function migrateLogo(settings = {}) {
    const f = logoPath();
    if (!f) return false;
    const buf = fs.readFileSync(f);
    const type = imageType(buf);
    if (type) storeImage(buf, type, { name: 'Logo', place: 'top-left',
      size: LOGO_SIZES.includes(settings.logo_size) ? settings.logo_size : 'medium', auto: settings.logo_enabled !== '0' });
    deleteLogo();
    return true;
  }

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

  /** For Settings: { images: [{ id, name, type, size, place, auto, dataUrl }], fonts, standardFonts, imageSizes, imagePlaces }. */
  function info() {
    const images = readIndex().map(e => ({ ...e,
      dataUrl: `data:image/${e.type === 'png' ? 'png' : 'jpeg'};base64,${fs.readFileSync(imageFile(e)).toString('base64')}` }));
    return { images, fonts: fonts(), standardFonts: [...STANDARD_FONT_IDS], imageSizes: [...LOGO_SIZES], imagePlaces: [...IMAGE_PLACES] };
  }

  /** Copy a PNG or JPEG into the library. New images go on every envelope until switched off. Returns { id, info }. */
  function addImage(src) {
    const buf = readChecked(src, LOGO_MAX_BYTES, 'image');
    const type = imageType(buf);
    if (!type) throw new Error('Use a PNG or JPEG image.');
    const entry = storeImage(buf, type, { name: safeBase(src).slice(0, NAME_MAX), place: 'top-left', size: 'medium', auto: true });
    return { id: entry.id, info: info() };
  }

  /** Change an image's name, size, place or whether it goes on every envelope. */
  function updateImage(id, patch = {}) {
    const list = readIndex();
    const at = list.findIndex(e => e.id === id);
    if (at < 0) throw new Error('That image is not in the library.');
    const p = patch || {};
    if (p.size !== undefined && !LOGO_SIZES.includes(p.size)) throw new Error('Unknown image size.');
    if (p.place !== undefined && !IMAGE_PLACES.includes(p.place)) throw new Error('Unknown image place.');
    const next = { ...list[at],
      ...(p.name !== undefined ? { name: String(p.name) } : {}),
      ...(p.size !== undefined ? { size: p.size } : {}),
      ...(p.place !== undefined ? { place: p.place } : {}),
      ...(p.auto !== undefined ? { auto: p.auto === true } : {}) };
    writeIndex(list.map((e, i) => (i === at ? next : e)));
    return info();
  }

  function removeImage(id) {
    const list = readIndex();
    const e = list.find(x => x.id === id);
    if (!e) throw new Error('That image is not in the library.');
    writeIndex(list.filter(x => x.id !== id));
    fs.rmSync(imageFile(e), { force: true });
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

  /**
   * The design part of buildEnvelope's spec: { images, fonts }.
   * imageIds: the images for this envelope, in order; when absent, every image set to go on every envelope.
   */
  function forEnvelope(settings, imageIds) {
    const s = settings || {};
    const list = readIndex();
    const chosen = Array.isArray(imageIds)
      ? imageIds.map(id => list.find(e => e.id === id)).filter(Boolean)
      : list.filter(e => e.auto);
    const images = chosen.map(e => ({ bytes: new Uint8Array(fs.readFileSync(imageFile(e))), type: e.type,
      size: e.size, place: e.place, name: e.name }));
    return { images, fonts: { sender: fontChoice(s.font_sender), recipient: fontChoice(s.font_recipient) } };
  }

  return { addImage, updateImage, removeImage, migrateLogo, addFont, removeFont, fonts, info, fontChoice, forEnvelope };
}

module.exports = { IMAGE_PLACES, MAX_IMAGES, LOGO_MAX_BYTES, FONT_MAX_BYTES, MAX_FONTS, STANDARD_FONT_IDS, LOGO_SIZES, imageType, fontType, createDesign };
