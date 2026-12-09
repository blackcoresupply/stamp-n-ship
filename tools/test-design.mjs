// Envelope design: the saved images (logos, QR codes), the order line and a font for each address block.
// Files are checked by their bytes, copied into a throwaway data folder, and drawn by buildEnvelope
// without ever moving text or the logo onto a stamp.
//   node tools/test-design.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildEnvelope, STANDARD_FONTS, LOGO_HEIGHTS_MM, IMAGE_PLACES, orderLine } from '../renderer/lib/makeenvelope.js';
import { layoutStamps, placementFromSettings, collides, MM } from '../renderer/lib/compose.js';

const require = createRequire(import.meta.url);
const D = require('../electron/design.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
const root = new URL('..', import.meta.url).pathname;
const LOGO = path.join(root, 'build', 'icon.png');                                            // 1024 x 1024 PNG
const FONT = path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-design-'));

const STAMP = { w: 178.74, h: 94.92 };      // a La Poste cell, as in electron/modeb.js
const sender = { name: 'Alex Martin', line1: "12 Rue de l'Exemple Fictif", postcode: '75011', city: 'Paris' };
const recipient = { name: 'Zofia Łukasiewicz', line1: 'ul. Przykładowa 7', postcode: '00-001', city: 'Łódź' };
async function envelope(extra = {}, size = 'C6') {
  const dims = { C6: [162, 114], DL: [220, 110] }[size];
  const rects = layoutStamps(dims[0] * MM, dims[1] * MM, [STAMP], placementFromSettings({}));
  return { rects, built: await buildEnvelope({ size, sender, recipient, recipientCountryName: 'Poland', ...extra }, rects, 2) };
}

try {
  // ---- files are judged by their bytes ----
  check('a PNG is a PNG', D.imageType(fs.readFileSync(LOGO)) === 'png');
  check('a JPEG is a JPEG', D.imageType(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0])) === 'jpg');
  check('text named .png is not an image', D.imageType(Buffer.from('not an image at all')) === null);
  check('a TrueType font is a font', D.fontType(fs.readFileSync(FONT)) === 'ttf');
  check('an OpenType font is a font', D.fontType(Buffer.from('OTTO00000000000000')) === 'otf');
  check('a PNG is not a font', D.fontType(fs.readFileSync(LOGO)) === null);
  check('built-in fonts are the same in main and the envelope builder',
    JSON.stringify(D.STANDARD_FONT_IDS) === JSON.stringify(STANDARD_FONTS.map(f => f.id)));
  check('logo sizes are the same in main and the envelope builder',
    JSON.stringify(D.LOGO_SIZES) === JSON.stringify(Object.keys(LOGO_HEIGHTS_MM)));
  check('image places are the same in main and the envelope builder', JSON.stringify(D.IMAGE_PLACES) === JSON.stringify(IMAGE_PLACES));
  check('an order id becomes "Order 1042"', orderLine(' 1042 ') === 'Order 1042' && orderLine('Order #7') === 'Order #7' && orderLine('') === '');

  // ---- the 0.4.1 logo moves into the library with its settings ----
  const OLD = path.join(TMP, 'old');
  fs.mkdirSync(OLD, { recursive: true }); fs.copyFileSync(LOGO, path.join(OLD, 'logo.png'));
  const old = D.createDesign(OLD);
  check('the old logo is moved into the library', old.migrateLogo({ logo_size: 'large', logo_enabled: '0' }) === true
    && !fs.existsSync(path.join(OLD, 'logo.png')));
  const moved = old.info().images;
  check('it keeps its size and stays off when it was off', moved.length === 1 && moved[0].size === 'large' && moved[0].auto === false
    && moved[0].place === 'top-left' && moved[0].name === 'Logo');
  check('migrating twice does nothing', old.migrateLogo({}) === false && old.info().images.length === 1);

  // ---- the design folder ----
  const design = D.createDesign(path.join(TMP, 'design'));
  check('nothing to draw before a file is added', (() => { const e = design.forEnvelope({}); return e.images.length === 0
    && e.fonts.sender.standard === 'Helvetica' && e.fonts.recipient.standard === 'Helvetica'; })());
  const txt = path.join(TMP, 'logo.png'); fs.writeFileSync(txt, 'plain text with an image name');
  check('a fake image is refused', /PNG or JPEG/.test(throws(() => design.addImage(txt)) || ''));
  check('a missing file is refused', /not found/.test(throws(() => design.addImage(path.join(TMP, 'nope.png'))) || ''));
  const first = design.addImage(LOGO);
  const img = first.info.images[0];
  check('the image is copied into the library', first.info.images.length === 1 && img.type === 'png'
    && fs.existsSync(path.join(TMP, 'design', 'images', `${img.id}.png`)));
  check('Settings gets the image as a data URL', /^data:image\/png;base64,/.test(img.dataUrl));
  check('a new image goes on every envelope, above the return address', img.auto === true && img.place === 'top-left' && img.size === 'medium');
  check('the same image added twice is stored once', design.addImage(LOGO).info.images.length === 1);
  const QR = path.join(TMP, 'qr.png');
  const qrBuf = fs.readFileSync(LOGO); qrBuf[qrBuf.length - 1] ^= 1; fs.writeFileSync(QR, qrBuf);   // a different file
  const qr = design.addImage(QR);
  check('a second image is kept next to the first', qr.info.images.length === 2 && qr.id !== img.id);
  design.updateImage(qr.id, { name: 'Shop QR', place: 'lower-left', size: 'xlarge', auto: false });
  const qrInfo = design.info().images.find(x => x.id === qr.id);
  check('an image can be renamed, moved, resized and set to not go on every envelope',
    qrInfo.name === 'Shop QR' && qrInfo.place === 'lower-left' && qrInfo.size === 'xlarge' && qrInfo.auto === false);
  check('an unknown size or place is refused', /Unknown image size/.test(throws(() => design.updateImage(qr.id, { size: 'huge' })) || '')
    && /Unknown image place/.test(throws(() => design.updateImage(qr.id, { place: 'under-stamp' })) || ''));
  check('an image not in the library is refused', /not in the library/.test(throws(() => design.updateImage('000000000000', {})) || '')
    && /not in the library/.test(throws(() => design.removeImage('../index.json')) || ''));
  check('a fake font is refused', /TrueType/.test(throws(() => design.addFont(LOGO)) || ''));
  const added = design.addFont(FONT);
  check('the font is copied in under its name and a short hash', /^LiberationSans-Regular-[0-9a-f]{8}\.ttf$/.test(added.id), added.id);
  check('the font list shows its plain name', added.info.fonts.length === 1 && added.info.fonts[0].name === 'LiberationSans-Regular');
  design.addFont(FONT);
  check('the same font added twice is stored once', design.fonts().length === 1);
  check('a font setting gives its bytes', design.fontChoice(`file:${added.id}`).bytes?.length === fs.statSync(FONT).size);
  check('an unknown font setting falls back to Helvetica', design.fontChoice('file:gone-00000000.ttf').standard === 'Helvetica'
    && design.fontChoice('../../etc/passwd').standard === 'Helvetica');
  check('a built-in font setting is kept', design.fontChoice('Courier').standard === 'Courier');
  const e = design.forEnvelope({ font_recipient: `file:${added.id}` });
  check('by default an envelope gets the images set to go on every envelope', e.images.length === 1 && e.images[0].place === 'top-left');
  const both = design.forEnvelope({}, [qr.id, img.id]);
  check('an envelope can name its own images, in its own order', both.images.length === 2 && both.images[0].place === 'lower-left'
    && both.images[0].size === 'xlarge');
  check('an envelope can have no image', design.forEnvelope({}, []).images.length === 0);
  check('unknown image ids are ignored', design.forEnvelope({}, ['../index.json', 'zzz']).images.length === 0);
  check('removing a font that is not listed is refused', /not in the list/.test(throws(() => design.removeFont('../logo.png')) || ''));

  // ---- drawn on the envelope ----
  const plain = await envelope();
  check('without a design the envelope is as before', plain.built.textRects.length === 2 && !plain.built.problems.length);
  check('Helvetica cannot print Ł, so the line is changed and reported', plain.built.changedText === true);

  const logo = { ...e.images[0], size: 'large' };
  const withLogo = await envelope({ images: [logo] });
  const [logoRect, senderRect] = withLogo.built.textRects;
  check('with a logo the envelope still fits', !withLogo.built.problems.length, withLogo.built.problems.join(' | '));
  check('the logo is the first block, top-left at the margin',
    Math.abs(logoRect.x - 8 * MM) < 0.01 && Math.abs(logoRect.y + logoRect.h - (114 - 8) * MM) < 0.01);
  check('a square logo at large is 20 mm high', Math.abs(logoRect.h - 20 * MM) < 0.01, `${(logoRect.h / MM).toFixed(1)} mm`);
  check('the return address starts under the logo', senderRect.y + senderRect.h <= logoRect.y);
  check('no stamp touches the logo or the text', !withLogo.rects.some(r => collides(r, withLogo.built.textRects, 2)));
  check('the PDF carries the image', Buffer.from(withLogo.built.bytes).includes('/Subtype /Image'));

  const wide = await envelope({ images: [logo] }, 'DL');
  check('a logo never runs under the stamp on a DL envelope', wide.built.textRects[0].x + wide.built.textRects[0].w <= Math.min(...wide.rects.map(r => r.x)));

  const custom = await envelope({ fonts: { sender: { standard: 'Times-Roman' }, recipient: design.fontChoice(`file:${added.id}`) } });
  check('a custom font prints Ł and ó as typed', custom.built.changedText === false && !custom.built.problems.length,
    JSON.stringify(custom.built.changedLines));
  check('the custom font is embedded', Buffer.from(custom.built.bytes).includes('LiberationSans'));
  check('the built-in Times font is used for the return address', Buffer.from(custom.built.bytes).includes('Times-Roman'));

  const broken = await envelope({ fonts: { recipient: { bytes: new Uint8Array([0, 1, 0, 0, 9, 9, 9, 9, 9, 9, 9, 9]), name: 'Broken' } } });
  check('a font that cannot be read blocks the envelope with a plain sentence', broken.built.problems.some(p => /Broken could not be used/.test(p)));
  const badLogo = await envelope({ images: [{ bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]), type: 'png', size: 'small', name: 'Bad' }] });
  check('an image that cannot be read blocks the envelope', badLogo.built.problems.some(p => /"Bad" could not be read/.test(p)));

  // ---- several images, lower left, and the order number ----
  const square = e.images[0];
  const many = await envelope({ images: [{ ...square, size: 'small' }, { ...square, size: 'small' },
    { ...square, place: 'lower-left', size: 'xlarge' }, { ...square, place: 'lower-left', size: 'small' }], orderLine: 'Order 1042' });
  const mb = many.built;
  check('two images at the top and two at the lower left fit on a C6', !mb.problems.length, mb.problems.join(' | '));
  const imgs = mb.textRects.slice(0, 4);
  check('the top images sit side by side, left of the stamp', imgs[0].x + imgs[0].w < imgs[1].x
    && imgs[1].x + imgs[1].w <= Math.min(...many.rects.map(r => r.x)));
  const lowRects = imgs.filter(r => r.y < 40 * MM);
  check('the lower-left images sit on the sorting strip, not in it', lowRects.length === 2 && lowRects.every(r => Math.abs(r.y - 17 * MM) < 0.01));
  const recRect = mb.textRects[mb.textRects.length - 1];
  check('the lower-left images stay left of the recipient', lowRects.every(r => r.x + r.w <= recRect.x));
  check('no stamp touches any image or text', !many.rects.some(r => collides(r, mb.textRects, 2)));
  const pdfText = Buffer.from(mb.bytes).toString('latin1');
  check('the order number is printed', /Order 1042/.test(pdfText) || mb.textRects.length === 7);
  const orderRect = mb.textRects[5], senderR = mb.textRects[4];
  check('the order number sits under the return address', orderRect.y + orderRect.h <= senderR.y + 0.01 && Math.abs(orderRect.x - senderR.x) < 0.01);
  const tooMany = await envelope({ images: Array.from({ length: 6 }, () => ({ ...square, place: 'lower-left', size: 'xlarge' })) });
  check('images are shrunk together to fit the lower left', !tooMany.built.problems.length, tooMany.built.problems.join(' | '));
  const noRoom = await envelope({ images: Array.from({ length: 20 }, () => ({ ...square, place: 'lower-left', size: 'small' })) });
  check('when they cannot fit at a readable size the envelope is blocked', noRoom.built.problems.some(p => /lower left do not fit/.test(p)));

  check('an image can be removed', design.removeImage(qr.id).images.length === 1 && design.removeImage(img.id).images.length === 0
    && design.forEnvelope({}).images.length === 0);
  check('the font can be removed', design.removeFont(added.id).fonts.length === 0);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
