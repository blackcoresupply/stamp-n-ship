// Envelope design: the user's logo above the return address and a font for each address block.
// Files are checked by their bytes, copied into a throwaway data folder, and drawn by buildEnvelope
// without ever moving text or the logo onto a stamp.
//   node tools/test-design.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildEnvelope, STANDARD_FONTS, LOGO_HEIGHTS_MM } from '../renderer/lib/makeenvelope.js';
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

  // ---- the design folder ----
  const design = D.createDesign(path.join(TMP, 'design'));
  check('nothing to draw before a file is added', (() => { const e = design.forEnvelope({}); return e.logo === null
    && e.fonts.sender.standard === 'Helvetica' && e.fonts.recipient.standard === 'Helvetica'; })());
  const txt = path.join(TMP, 'logo.png'); fs.writeFileSync(txt, 'plain text with an image name');
  check('a fake image is refused', /PNG or JPEG/.test(throws(() => design.addLogo(txt)) || ''));
  check('a missing file is refused', /not found/.test(throws(() => design.addLogo(path.join(TMP, 'nope.png'))) || ''));
  const info = design.addLogo(LOGO);
  check('the logo is copied in', info.logo && info.logo.type === 'png' && fs.existsSync(path.join(TMP, 'design', 'logo.png')));
  check('Settings gets the logo as a data URL', /^data:image\/png;base64,/.test(info.logo.dataUrl));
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
  const e = design.forEnvelope({ logo_size: 'large', font_recipient: `file:${added.id}` });
  check('the envelope gets the logo at the chosen size', e.logo && e.logo.size === 'large' && e.logo.type === 'png');
  check('an unknown logo size is medium', design.forEnvelope({ logo_size: 'huge' }).logo.size === 'medium');
  check('the logo can be switched off without removing it', design.forEnvelope({ logo_enabled: '0' }).logo === null);
  check('removing a font that is not listed is refused', /not in the list/.test(throws(() => design.removeFont('../logo.png')) || ''));

  // ---- drawn on the envelope ----
  const plain = await envelope();
  check('without a design the envelope is as before', plain.built.textRects.length === 2 && !plain.built.problems.length);
  check('Helvetica cannot print Ł, so the line is changed and reported', plain.built.changedText === true);

  const withLogo = await envelope({ logo: e.logo });
  const [logoRect, senderRect] = withLogo.built.textRects;
  check('with a logo the envelope still fits', !withLogo.built.problems.length, withLogo.built.problems.join(' | '));
  check('the logo is the first block, top-left at the margin',
    Math.abs(logoRect.x - 8 * MM) < 0.01 && Math.abs(logoRect.y + logoRect.h - (114 - 8) * MM) < 0.01);
  check('a square logo at large is 20 mm high', Math.abs(logoRect.h - 20 * MM) < 0.01, `${(logoRect.h / MM).toFixed(1)} mm`);
  check('the return address starts under the logo', senderRect.y + senderRect.h <= logoRect.y);
  check('no stamp touches the logo or the text', !withLogo.rects.some(r => collides(r, withLogo.built.textRects, 2)));
  check('the PDF carries the image', Buffer.from(withLogo.built.bytes).includes('/Subtype /Image'));

  const wide = await envelope({ logo: e.logo }, 'DL');
  check('a logo never runs under the stamp on a DL envelope', wide.built.textRects[0].x + wide.built.textRects[0].w <= Math.min(...wide.rects.map(r => r.x)));

  const custom = await envelope({ fonts: { sender: { standard: 'Times-Roman' }, recipient: design.fontChoice(`file:${added.id}`) } });
  check('a custom font prints Ł and ó as typed', custom.built.changedText === false && !custom.built.problems.length,
    JSON.stringify(custom.built.changedLines));
  check('the custom font is embedded', Buffer.from(custom.built.bytes).includes('LiberationSans'));
  check('the built-in Times font is used for the return address', Buffer.from(custom.built.bytes).includes('Times-Roman'));

  const broken = await envelope({ fonts: { recipient: { bytes: new Uint8Array([0, 1, 0, 0, 9, 9, 9, 9, 9, 9, 9, 9]), name: 'Broken' } } });
  check('a font that cannot be read blocks the envelope with a plain sentence', broken.built.problems.some(p => /Broken could not be used/.test(p)));
  const badLogo = await envelope({ logo: { bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]), type: 'png', size: 'small' } });
  check('a logo that cannot be read blocks the envelope', badLogo.built.problems.some(p => /logo could not be read/.test(p)));

  check('the logo can be removed', design.removeLogo().logo === null && design.forEnvelope({}).logo === null);
  check('the font can be removed', design.removeFont(added.id).fonts.length === 0);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
