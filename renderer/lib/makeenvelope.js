// Mode B: build a blank envelope inside the app, with the return address top-left and the
// recipient lower-right, as a one-page PDF with a real text layer.
// Stamps are not drawn here. They go on through composeEnvelope(), exactly as on a
// Cardmarket envelope, so placement and validation are the same in both modes.
let PDFDocument, StandardFonts, rgb;
if (typeof globalThis.PDFLib !== 'undefined') ({ PDFDocument, StandardFonts, rgb } = globalThis.PDFLib);
else ({ PDFDocument, StandardFonts, rgb } = await import('pdf-lib'));

import { MM } from './compose.js';

// Custom fonts need fontkit: the renderer loads it as a global script, Node imports it.
let fontkitLoading = null;
const loadFontkit = () => (fontkitLoading ||= (typeof globalThis.fontkit !== 'undefined'
  ? Promise.resolve(globalThis.fontkit) : import('@pdf-lib/fontkit').then(m => m.default || m)));

/** The built-in address fonts (PDF standard fonts, nothing to embed). Helvetica is the default. */
export const STANDARD_FONTS = Object.freeze([
  Object.freeze({ id: 'Helvetica', label: 'Helvetica' }),
  Object.freeze({ id: 'Times-Roman', label: 'Times' }),
  Object.freeze({ id: 'Courier', label: 'Courier' }),
]);

/** Image heights in mm (logos, QR codes). Each image is at most LOGO_MAX_W_MM wide. */
export const LOGO_HEIGHTS_MM = Object.freeze({ small: 10, medium: 15, large: 20, xlarge: 30 });
/** Where an image goes: above the return address, or in the free space at the lower left. */
export const IMAGE_PLACES = Object.freeze(['top-left', 'lower-left']);
const LOGO_MAX_W_MM = 60, LOGO_MIN_W_MM = 8, LOGO_GAP_MM = 2, IMAGE_MIN_H_MM = 6;

/** The line printed under the return address for an order: 'Order 1234' ('Order #12' kept as typed). */
export function orderLine(orderId) {
  const id = String(orderId ?? '').replace(/\s+/g, ' ').trim();
  if (!id) return '';
  return /^order\b/i.test(id) ? id : `Order ${id}`;
}

/** Envelope presets (ISO 269 sizes Cardmarket and La Poste use), landscape, in mm. */
export const ENVELOPE_SIZES = Object.freeze([
  Object.freeze({ id: 'C6', label: 'C6', widthMm: 162, heightMm: 114 }),
  Object.freeze({ id: 'DL', label: 'DL', widthMm: 220, heightMm: 110 }),
  Object.freeze({ id: 'C5', label: 'C5', widthMm: 229, heightMm: 162 }),
]);

/**
 * Custom size limits. La Poste's smallest letter is 14 x 9 cm; the largest here is C4,
 * the biggest common letter envelope. Landscape only: the stamp goes top-right.
 */
export const CUSTOM_LIMITS = Object.freeze({ minWidthMm: 140, minHeightMm: 90, maxWidthMm: 324, maxHeightMm: 229 });

// French addressing standard (AFNOR NF Z10-011): at most 38 characters a line.
export const MAX_LINE_CHARS = 38;

const MARGIN_MM = 8;            // return address distance from the top and left edges
const BOTTOM_CLEAR_MM = 17;     // La Poste keeps the bottom 15 mm free for its sorting codes
const SENDER_PT = 8, SENDER_MIN_PT = 6;
const RECIPIENT_PT = 11, RECIPIENT_MIN_PT = 9;
const LEADING = 1.25;

/**
 * The page size for a spec, in mm. Throws a plain sentence when the size is not usable.
 * spec: { size: 'C6'|'DL'|'C5'|'custom', widthMm?, heightMm? }
 */
export function resolveSize(spec) {
  const id = String(spec && spec.size || '').toUpperCase();
  const preset = ENVELOPE_SIZES.find(s => s.id === id);
  if (preset) return { id: preset.id, widthMm: preset.widthMm, heightMm: preset.heightMm };
  if (id !== 'CUSTOM') throw new Error(`Unknown envelope size "${spec && spec.size}". Pick C6, DL, C5 or custom.`);
  const w = Number(spec.widthMm), h = Number(spec.heightMm);
  const L = CUSTOM_LIMITS;
  if (!Number.isFinite(w) || !Number.isFinite(h)) throw new Error('Enter the envelope width and height in mm.');
  if (w < h) throw new Error('Width must be at least the height: the envelope is landscape.');
  if (w < L.minWidthMm || h < L.minHeightMm) throw new Error(`Envelope is too small: La Poste needs at least ${L.minWidthMm} x ${L.minHeightMm} mm.`);
  if (w > L.maxWidthMm || h > L.maxHeightMm) throw new Error(`Envelope is too large: at most ${L.maxWidthMm} x ${L.maxHeightMm} mm.`);
  return { id: `custom ${Math.round(w)}x${Math.round(h)}`, widthMm: w, heightMm: h };
}

/**
 * The printed lines of an address block, top to bottom.
 * Postcode and city on one line, city and country in capitals (La Poste's standard).
 * address:     { name, line1, line2, postcode, city }
 * countryName: printed as the last line, or null for a domestic letter
 */
export function addressLines(address, countryName) {
  const a = address || {};
  const t = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const lines = [t(a.name), t(a.line1), t(a.line2), `${t(a.postcode)} ${t(a.city).toUpperCase()}`.trim()];
  if (countryName) lines.push(t(countryName).toUpperCase());
  return lines.filter(Boolean);
}

/**
 * Problems with the recipient's details, as plain sentences. Empty means fine.
 * recipient: { name, line1, line2, postcode, city, countryCode }
 */
export function recipientProblems(recipient) {
  const r = recipient || {};
  const out = [];
  const t = (v) => String(v ?? '').trim();
  if (!t(r.name)) out.push('Enter the recipient\'s name.');
  if (!t(r.line1)) out.push('Enter the recipient\'s street.');
  if (!t(r.postcode)) out.push('Enter the recipient\'s postcode.');
  if (!t(r.city)) out.push('Enter the recipient\'s city.');
  if (!/^[A-Z]{2}$/.test(t(r.countryCode).toUpperCase())) out.push('Pick the recipient\'s country.');
  if (t(r.countryCode).toUpperCase() === 'FR' && t(r.postcode) && !/^\d{5}$/.test(t(r.postcode))) {
    out.push('A French postcode has five digits.');
  }
  for (const [k, label] of [['name', 'Name'], ['line1', 'Street'], ['line2', 'Second street line']]) {
    if (t(r[k]).length > MAX_LINE_CHARS) out.push(`${label} is longer than ${MAX_LINE_CHARS} characters. Shorten it.`);
  }
  if (`${t(r.postcode)} ${t(r.city)}`.length > MAX_LINE_CHARS) out.push(`Postcode and city are longer than ${MAX_LINE_CHARS} characters together.`);
  return out;
}

// Standard PDF fonts only cover Western European letters. Anything else is reduced to its
// base letter (Ł -> L) so the address still prints; changed lines are reported.
const FALLBACK = { 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H' };
function printable(font, text) {
  let out = '';
  for (const ch of text) {
    if (canEncode(font, ch)) { out += ch; continue; }
    const base = (FALLBACK[ch] || ch.normalize('NFD').replace(/[̀-ͯ]/g, ''));
    out += canEncode(font, base) ? base : '?';
  }
  return out;
}
function canEncode(font, ch) {
  const custom = font.embedder && font.embedder.font;      // a fontkit font: ask whether it has the glyph
  if (custom && typeof custom.hasGlyphForCodePoint === 'function') return custom.hasGlyphForCodePoint(ch.codePointAt(0));
  try { font.encodeText(ch); return true; } catch { return false; }
}

/**
 * The font for one address block. choice: { standard: 'Helvetica'|'Times-Roman'|'Courier' } or
 * { bytes, name } for a font file the user added. Returns { font } or { font: Helvetica, problem }.
 */
async function embedChoice(doc, choice) {
  if (choice && choice.bytes) {
    try {
      doc.registerFontkit(await loadFontkit());
      return { font: await doc.embedFont(choice.bytes, { subset: true }) };
    } catch {
      return { font: await doc.embedFont(StandardFonts.Helvetica),
        problem: `The font ${choice.name || 'you added'} could not be used. Pick another one in Settings, Envelope design.` };
    }
  }
  const id = STANDARD_FONTS.some(f => f.id === (choice && choice.standard)) ? choice.standard : StandardFonts.Helvetica;
  return { font: await doc.embedFont(id) };
}

/** Embed each image. Returns { items: [{ img, h, place }], problems }. Unreadable images are reported, not drawn. */
async function embedImages(doc, images) {
  const items = [], problems = [];
  for (const im of images) {
    try {
      const img = im.type === 'png' ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
      items.push({ img, h: (LOGO_HEIGHTS_MM[im.size] || LOGO_HEIGHTS_MM.medium) * MM, place: im.place });
    } catch {
      problems.push(`The image ${im.name ? `"${im.name}" ` : ''}could not be read. Add it again in Settings, Envelope design.`);
    }
  }
  return { items, problems };
}

/**
 * Lay images side by side from x. Each keeps its height (scaled down together to fit maxW and
 * maxH) and is at most LOGO_MAX_W_MM wide. Returns [{ img, x, w, h }] or null when they cannot fit.
 */
function rowLayout(items, x, maxW, maxH = Infinity) {
  const gap = LOGO_GAP_MM * MM;
  const sized = items.map(it => {
    let h = it.h, w = h * it.img.width / it.img.height;
    if (w > LOGO_MAX_W_MM * MM) { h *= LOGO_MAX_W_MM * MM / w; w = LOGO_MAX_W_MM * MM; }
    return { img: it.img, w, h };
  });
  const total = sized.reduce((a, b) => a + b.w, 0) + gap * (sized.length - 1);
  const tallest = Math.max(...sized.map(b => b.h));
  const k = Math.min(1, (maxW - gap * (sized.length - 1)) / (total - gap * (sized.length - 1)), maxH / tallest);
  if (!(k > 0) || sized.some(b => b.w * k < LOGO_MIN_W_MM * MM && b.w >= LOGO_MIN_W_MM * MM)
      || sized.some(b => b.h * k < IMAGE_MIN_H_MM * MM)) return null;
  let cx = x;
  return sized.map(b => { const r = { img: b.img, x: cx, w: b.w * k, h: b.h * k }; cx += r.w + gap; return r; });
}

/** Largest size from `max` down to `min` at which every line fits `maxWidth`, or null. */
function fitSize(font, lines, maxWidth, max, min) {
  for (let size = max; size >= min; size -= 0.5) {
    if (lines.every(l => font.widthOfTextAtSize(l, size) <= maxWidth)) return size;
  }
  return null;
}

/** Draw lines top-down from (x, top). Returns the block's rect in PDF space. */
function drawBlock(page, font, lines, x, top, size) {
  const step = size * LEADING;
  let y = top - size * 0.9, w = 0;
  for (const l of lines) {
    page.drawText(l, { x, y, size, font, color: rgb(0, 0, 0) });
    w = Math.max(w, font.widthOfTextAtSize(l, size));
    y -= step;
  }
  const bottom = top - size * 0.9 - (lines.length - 1) * step - size * 0.3;
  return { x, y: bottom, w, h: top - bottom };
}

/**
 * Build the envelope page.
 * spec:       { size, widthMm?, heightMm?, recipient, sender, recipientCountryName?, senderCountryName?,
 *               logo?, images?, orderLine?, fonts? }
 *             recipient and sender: { name, line1, line2, postcode, city }
 *             images: [{ bytes, type: 'png'|'jpg', size, place: 'top-left'|'lower-left', name? }]: top-left ones in a row
 *                    above the return address, lower-left ones in a row above La Poste's sorting strip
 *             logo:  one image, the same as images: [{ ...logo, place: 'top-left' }]
 *             orderLine: printed under the return address, e.g. 'Order 1234'
 *             fonts: { sender, recipient }, each { standard } or { bytes, name } (see embedChoice); Helvetica if absent
 * stampRects: where the stamps will go (from layoutStamps), so the text is placed clear of
 *             them. Text is never moved on top of a stamp: if it cannot fit, a problem is
 *             returned and the caller must not print.
 * Returns { bytes, pageWidth, pageHeight, size, textRects, problems, changedText, changedLines }.
 */
export async function buildEnvelope(spec, stampRects = [], padMm = 2) {
  const size = resolveSize(spec);
  const pw = size.widthMm * MM, ph = size.heightMm * MM;
  const doc = await PDFDocument.create();
  doc.setTitle('Envelope');
  doc.setCreator("Stamp'n'Ship");
  doc.setProducer("Stamp'n'Ship");
  const page = doc.addPage([pw, ph]);
  const problems = [];
  const fonts = (spec && spec.fonts) || {};
  const senderChoice = await embedChoice(doc, fonts.sender);
  const fontKey = (c) => (c && c.bytes ? `file:${c.name || ''}` : (c && c.standard) || 'Helvetica');
  const recipientChoice = fontKey(fonts.sender) === fontKey(fonts.recipient) ? senderChoice : await embedChoice(doc, fonts.recipient);
  for (const c of new Set([senderChoice, recipientChoice])) if (c.problem) problems.push(c.problem);
  const senderFont = senderChoice.font, recipientFont = recipientChoice.font;
  let changedText = false;
  const changedLines = [];   // [{ from, to }]: lines the standard font cannot print as typed

  const clean = (font, lines) => lines.map(l => {
    const p = printable(font, l);
    if (p !== l) { changedText = true; changedLines.push({ from: l, to: p }); }
    return p;
  });
  const pad = padMm * MM;
  const margin = MARGIN_MM * MM;
  const stampLeft = Math.min(pw, ...stampRects.map(r => r.x));
  const stampBottom = Math.min(ph, ...stampRects.map(r => r.y));

  const images = [...(spec.logo && spec.logo.bytes ? [{ ...spec.logo, place: 'top-left' }] : []),
    ...((spec.images || []).filter(im => im && im.bytes))];
  const embedded = await embedImages(doc, images);
  problems.push(...embedded.problems);
  const top = embedded.items.filter(it => it.place !== 'lower-left');
  const low = embedded.items.filter(it => it.place === 'lower-left');
  const imageRects = [];
  const drawRow = (row, y0) => row.forEach(b => {
    page.drawImage(b.img, { x: b.x, y: y0, width: b.w, height: b.h });
    imageRects.push({ x: b.x, y: y0, w: b.w, h: b.h });
  });

  // Top-left images: a row left of the stamps. The return address goes under it.
  let topBottom = null;
  if (top.length) {
    const row = rowLayout(top, margin, stampLeft - pad - margin);
    if (!row) problems.push('The images at the top do not fit beside the stamp. Use smaller images or a larger envelope.');
    else {
      const rowH = Math.max(...row.map(b => b.h));
      row.forEach(b => drawRow([b], ph - margin - b.h));
      topBottom = ph - margin - rowH;
    }
  }

  // Return address: top-left (under the images), in the space left of the stamps.
  const senderLines = clean(senderFont, addressLines(spec.sender, spec.senderCountryName));
  const sSize = fitSize(senderFont, senderLines, stampLeft - pad - margin, SENDER_PT, SENDER_MIN_PT);
  let senderRect = null;
  if (sSize == null) problems.push('The return address does not fit beside the stamp. Use shorter lines or a larger envelope.');
  else senderRect = drawBlock(page, senderFont, senderLines, margin, topBottom != null ? topBottom - LOGO_GAP_MM * MM : ph - margin, sSize);
  let senderBottom = senderRect ? senderRect.y : (topBottom != null ? topBottom : ph);

  // The order number, under the return address in the same font.
  let orderRect = null;
  const order = String(spec.orderLine || '').trim();
  if (order) {
    const [line] = clean(senderFont, [order]);
    const oSize = fitSize(senderFont, [line], stampLeft - pad - margin, sSize || SENDER_PT, SENDER_MIN_PT);
    if (oSize == null) problems.push('The order number does not fit beside the stamp. Use a shorter one or a larger envelope.');
    else { orderRect = drawBlock(page, senderFont, [line], margin, senderBottom - 1.5 * MM, oSize); senderBottom = orderRect.y; }
  }

  // Recipient: right part, below the stamps and the return address, above La Poste's sorting strip.
  const recLines = clean(recipientFont, addressLines(spec.recipient, spec.recipientCountryName));
  const recX = pw * 0.42;
  const rSize = fitSize(recipientFont, recLines, pw - recX - margin, RECIPIENT_PT, RECIPIENT_MIN_PT);
  let recipientRect = null;
  if (rSize == null) {
    problems.push('The recipient\'s address does not fit on this envelope. Use shorter lines or a larger envelope.');
  } else {
    const blockH = rSize * 0.9 + (recLines.length - 1) * rSize * LEADING + rSize * 0.3;
    const roof = Math.min(stampBottom - pad, senderBottom - pad);                       // highest the top may go
    const floor = BOTTOM_CLEAR_MM * MM;                                               // lowest the bottom may go
    if (roof - floor < blockH) {
      problems.push('The recipient\'s address does not fit between the stamp and the bottom of this envelope. Pick a larger size.');
    } else {
      // In the free band, a little below centre, as on a hand-addressed letter.
      const top = floor + blockH + (roof - floor - blockH) * 0.4;
      recipientRect = drawBlock(page, recipientFont, recLines, recX, top, rSize);
    }
  }

  // Lower-left images: a row in the free space under the return address, left of the recipient,
  // sitting on La Poste's sorting strip.
  if (low.length) {
    const floor = BOTTOM_CLEAR_MM * MM;
    const roomH = senderBottom - pad - floor;
    const row = roomH > 0 && rowLayout(low, margin, recX - pad - margin, roomH);
    if (!row) problems.push('The images at the lower left do not fit on this envelope. Use smaller images or a larger envelope.');
    else drawRow(row, floor);
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return {
    bytes, pageWidth: pw, pageHeight: ph, size,
    textRects: [...imageRects, senderRect, orderRect, recipientRect].filter(Boolean),
    problems, changedText, changedLines,
  };
}

/**
 * Preview only: outline where each stamp will go and write STAMP in it. A preview never
 * carries a real stamp, so printing one cannot produce usable postage.
 */
export async function drawStampPlaceholders(envelopeBytes, rects) {
  const doc = await PDFDocument.load(envelopeBytes);
  const page = doc.getPage(0);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const r of rects) {
    page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h,
      borderColor: rgb(0.2, 0.45, 0.85), borderWidth: 1, borderDashArray: [4, 3] });
    const label = 'STAMP', size = 10;
    page.drawText(label, { x: r.x + (r.w - font.widthOfTextAtSize(label, size)) / 2, y: r.y + r.h / 2 - size / 3,
      size, font, color: rgb(0.2, 0.45, 0.85) });
  }
  return await doc.save({ useObjectStreams: false });
}
