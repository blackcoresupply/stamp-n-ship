// Parse a Cardmarket-generated envelope page into sender / recipient blocks.
import { pageText } from './pdfx.js';

const Y_TOL = 3.2;          // points: items on the same visual line
const BLOCK_GAP = 2.4;      // multiples of line height that still count as one block

function groupLines(items) {
  const flat = items.filter(i => !i.vertical).slice()
    .sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  for (const it of flat) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= Y_TOL) {
      last.items.push(it);
      last.x0 = Math.min(last.x0, it.x);
      last.x1 = Math.max(last.x1, it.x + it.w);
      last.size = Math.max(last.size, it.size);
    } else {
      lines.push({ y: it.y, x0: it.x, x1: it.x + it.w, size: it.size, items: [it] });
    }
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    l.text = l.items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
  }
  return lines;
}

function groupBlocks(lines) {
  const blocks = [];
  for (const l of lines) {
    const b = blocks[blocks.length - 1];
    const gap = b ? (b.lastY - l.y) : Infinity;
    const overlaps = b && !(l.x1 < b.x0 - 30 || l.x0 > b.x1 + 30);
    // A marked change of type size means a different thing on the page. Some Cardmarket
    // envelopes print the sender in small type immediately above the recipient in the same
    // column, and without this they would be read as one block.
    const sameSize = b && Math.max(l.size, b.size) / Math.min(l.size, b.size) < 1.4;
    if (b && overlaps && sameSize && gap > 0 && gap <= BLOCK_GAP * Math.max(l.size, b.size)) {
      b.lines.push(l); b.lastY = l.y;
      b.x0 = Math.min(b.x0, l.x0); b.x1 = Math.max(b.x1, l.x1);
      b.size = Math.max(b.size, l.size);
      b.yBottom = l.y - l.size * 0.3;
    } else {
      blocks.push({
        lines: [l], lastY: l.y, x0: l.x0, x1: l.x1, size: l.size,
        yTop: l.y + l.size * 0.9, yBottom: l.y - l.size * 0.3,
      });
    }
  }
  for (const b of blocks) {
    b.text = b.lines.map(l => l.text);
    b.rect = { x: b.x0, y: b.yBottom, w: b.x1 - b.x0, h: b.yTop - b.yBottom };
  }
  return blocks;
}

// Postcode/city patterns, tried in order. Covers FR/DE/IT/ES/PT/AT/BE/DK/SE/FI/PL,
// NL (1012 AB), IE eircode (N37 DR92), UK (SW1A 1AA), and "City 12345" ordering.
const PC_PATTERNS = [
  /^(\d{4,6})\s+(.+)$/,                                  // 75001 Paris
  /^([A-Z]{1,2}[-\s]\d{3,6})\s+(.+)$/i,                  // D-12345, L-1234
  /^(\d{4}\s?[A-Z]{2})\s+(.+)$/i,                        // NL 1012 AB
  /^([A-Z]\d{2}\s?[A-Z0-9]{4})\s+(.+)$/i,                // IE N37 DR92
  /^([A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2})\s+(.+)$/i,   // UK SW1A 1AA
];

function splitPostcodeCity(line) {
  for (const re of PC_PATTERNS) {
    const m = line.match(re);
    if (m) return { postcode: m[1].trim(), city: m[2].trim() };
  }
  const tail = line.match(/^(.+?)[,\s]+(\d{4,6})$/);         // Sydney 2000
  if (tail) return { postcode: tail[2].trim(), city: tail[1].trim() };
  return { postcode: '', city: line.trim() };
}

function parseAddress(lines) {
  const out = { name: '', street: [], postcode: '', city: '', country: '' };
  const l = lines.slice();
  if (!l.length) return out;
  // The last line is the country, unless it is the postcode and city (a domestic letter
  // written without a country line, as La Poste's standard has it).
  if (l.length > 1 && !splitPostcodeCity(l[l.length - 1]).postcode) out.country = l.pop();
  out.name = l.shift() || '';
  if (l.length) {
    const cityLine = l.pop();
    const pc = splitPostcodeCity(cityLine);
    out.postcode = pc.postcode; out.city = pc.city;
  }
  out.street = l;
  return out;
}

/** Order id + generation time from Cardmarket's filename: envelope-<order>-<unix>.pdf */
export function parseFilename(name) {
  const m = String(name).match(/envelope[-_](\d{5,})[-_](\d{9,})/i);
  if (m) return { orderId: m[1], generatedAt: new Date(Number(m[2]) * 1000).toISOString() };
  const m2 = String(name).match(/(\d{7,})/);
  return { orderId: m2 ? m2[1] : null, generatedAt: null };
}

const fold = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Every return address the user has, as text matchers. Reads the address book
 * (settings.return_addresses, an array of { id, name, line1, postcode, city }) and the
 * older single-address settings (sender_name / sender_postcode), so both kinds of install work.
 */
export function senderMatchers(settings = {}) {
  const list = Array.isArray(settings.return_addresses) ? settings.return_addresses.slice() : [];
  if (settings.sender_name || settings.sender_postcode) {
    list.push({ id: null, name: settings.sender_name, postcode: settings.sender_postcode });
  }
  return list.map(a => ({
    id: a.id ?? null,
    name: fold(a.name), line1: fold(a.line1), postcode: fold(a.postcode), city: fold(a.city),
  })).filter(m => m.name || m.postcode || m.line1);
}

/**
 * Which part of a return address this line matches: 'name', 'line1', 'postcode' or null.
 * A postcode only counts on a line that also carries that address's city (when known), so
 * a customer in the same town is not taken for the sender as easily.
 */
export function senderMatch(text, matchers) {
  const t = ' ' + fold(text) + ' ';
  for (const m of matchers) {
    if (m.name.length >= 3 && t.includes(' ' + m.name + ' ')) return { kind: 'name', id: m.id };
  }
  for (const m of matchers) {
    if (m.line1.length >= 6 && t.trim() === m.line1) return { kind: 'line1', id: m.id };
    if (m.postcode && t.includes(' ' + m.postcode + ' ') && (!m.city || t.includes(' ' + m.city + ' '))) {
      return { kind: 'postcode', id: m.id };
    }
  }
  return null;
}

export async function analyseEnvelope(doc, pageIndex, settings) {
  const { width, height, items } = await pageText(doc, pageIndex);
  const lines = groupLines(items);

  // Every printed line is a keep-out zone, sender included.
  const allBlocks = groupBlocks(lines);

  // Pull the sender's lines out before grouping, so a sender printed directly above the
  // recipient cannot swallow it. Lines matching any saved return address are grouped on
  // their own; the group holding a name match is the sender. Without a name match the
  // topmost block is the sender (audit K1): a street or postcode match alone never picks a
  // block, because a customer can live in the same town as one of the saved addresses; such
  // matches only confirm which saved address the topmost block is.
  const matchers = senderMatchers(settings);
  const hits = new Map(lines.map(l => [l, senderMatch(l.text, matchers)]).filter(([, h]) => h));
  let senderBlock = null, recipientBlock = null, senderAddressId = null;
  const groups = hits.size ? groupBlocks(lines.filter(l => hits.has(l))) : [];
  const named = groups.filter(g => g.lines.some(l => hits.get(l).kind === 'name'));

  if (named.length) {
    senderBlock = named
      .sort((a, b) => b.lines.length - a.lines.length || (b.rect.y + b.rect.h) - (a.rect.y + a.rect.h))[0];
    const first = senderBlock.lines.map(l => hits.get(l)).find(h => h.kind === 'name') || hits.get(senderBlock.lines[0]);
    senderAddressId = first.id;
    const taken = new Set(senderBlock.lines);
    recipientBlock = groupBlocks(lines.filter(l => !taken.has(l)))
      .sort((a, b) => b.lines.length - a.lines.length || a.rect.y - b.rect.y)[0] || null;
  } else if (allBlocks.length > 1) {
    const topIdx = allBlocks.reduce((best, b, i) =>
      (b.rect.y + b.rect.h) > (allBlocks[best].rect.y + allBlocks[best].rect.h) ? i : best, 0);
    senderBlock = allBlocks[topIdx];
    const confirm = senderBlock.lines.map(l => hits.get(l)).find(Boolean);
    if (confirm) senderAddressId = confirm.id;
    recipientBlock = allBlocks.filter((_, i) => i !== topIdx)
      .sort((a, b) => b.lines.length - a.lines.length || a.rect.y - b.rect.y)[0] || null;
  } else {
    recipientBlock = allBlocks[0] || null;
  }

  const recipient = recipientBlock ? parseAddress(recipientBlock.text) : parseAddress([]);

  return {
    pageIndex, pageWidth: width, pageHeight: height,
    blocks: allBlocks,
    senderBlock, recipientBlock, recipient, senderAddressId,
    safeRects: allBlocks.map(b => b.rect),
    lowConfidence: !recipientBlock || !recipient.name || !recipient.country,
  };
}
