// Reading the text a PDF's content streams draw, decoded the way a viewer does: through the
// font's ToUnicode map first, then its encoding (Differences glyph names, standard encodings).
// Used to count SD numbers in a file from its content, independently of pdf.js (which leaves
// out text a form's bounds clip away). Text that cannot be decoded is reported as such, never
// silently read as "no SD number". Pure logic on pdf-lib objects.
import { tokenize, stringBytes, arrayItems, TEXT_MOVE } from './pdfcontent.js';
import { findSdCodes } from './sdcode.js';

/* Adobe glyph names for what SD numbers and stamp text use. uniXXXX and uXXXX are also read. */
const AGL = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&',
  quotesingle: "'", quoteright: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',',
  hyphen: '-', minus: '-', period: '.', slash: '/', colon: ':', semicolon: ';', less: '<', equal: '=',
  greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']',
  underscore: '_', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', eacute: 'é', egrave: 'è', agrave: 'à', ccedilla: 'ç', nbspace: ' ',
};
const glyphChar = (name) => {
  if (AGL[name] !== undefined) return AGL[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  const m = name.match(/^uni([0-9A-F]{4})$/) || name.match(/^u([0-9A-F]{4,6})$/);
  return m ? String.fromCodePoint(parseInt(m[1], 16)) : null;
};

const utf16be = (hex) => {
  let s = '';
  for (let i = 0; i + 3 < hex.length; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return s;
};

/** Parse a ToUnicode CMap: { bytes: code length, map: Map<code, string> }. */
export function parseToUnicode(text) {
  const map = new Map();
  let bytes = 1;
  const cs = text.match(/begincodespacerange\s*<([0-9A-Fa-f]+)>/);
  if (cs) bytes = Math.max(1, cs[1].length / 2);
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) map.set(parseInt(m[1], 16), utf16be(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      if (hi - lo > 65535) continue;
      if (m[4] !== undefined) {
        const start = utf16be(m[4]);
        const last = start.charCodeAt(start.length - 1);
        for (let c = lo; c <= hi; c++) map.set(c, start.slice(0, -1) + String.fromCharCode(last + c - lo));
      } else {
        const items = [...m[5].matchAll(/<([0-9A-Fa-f]*)>/g)].map(x => utf16be(x[1]));
        items.forEach((s, j) => { if (lo + j <= hi) map.set(lo + j, s); });
      }
    }
  }
  return { bytes, map };
}

/** A decoder for a font dict: (codes:number[]) => string, or null when it cannot be read. */
export function fontDecoder(font, lib) {
  const { PDFName, PDFDict, PDFArray, PDFRawStream, PDFNumber, decodePDFRawStream } = lib;
  if (!(font instanceof PDFDict)) return null;
  const sub = font.lookup(PDFName.of('Subtype'));
  const tu = font.lookup(PDFName.of('ToUnicode'));
  if (tu instanceof PDFRawStream) {
    let cmap;
    try { cmap = parseToUnicode(String.fromCharCode(...decodePDFRawStream(tu).decode())); } catch { cmap = null; }
    if (cmap && cmap.map.size) {
      const n = sub === PDFName.of('Type0') ? Math.max(2, cmap.bytes) : cmap.bytes;
      return (codes) => {
        let s = '';
        for (let i = 0; i + n - 1 < codes.length; i += n) {
          let c = 0;
          for (let k = 0; k < n; k++) c = c * 256 + codes[i + k];
          const t = cmap.map.get(c);
          if (t === undefined) return null;   // a glyph the map does not cover: unreadable
          s += t;
        }
        return s;
      };
    }
  }
  if (sub === PDFName.of('Type0')) return null;   // CID codes with no ToUnicode: cannot be read
  const enc = font.lookup(PDFName.of('Encoding'));
  const diffs = new Map();
  if (enc instanceof PDFDict) {
    const d = enc.lookup(PDFName.of('Differences'));
    if (d instanceof PDFArray) {
      let code = 0;
      for (const v of d.asArray()) {
        if (v instanceof PDFNumber) code = v.asNumber();
        else if (v instanceof PDFName) diffs.set(code++, v.decodeText());
      }
    }
  }
  return (codes) => {
    let s = '';
    for (const c of codes) {
      if (diffs.has(c)) {
        const ch = glyphChar(diffs.get(c));
        if (ch === null) return null;
        s += ch;
      } else s += String.fromCharCode(c);   // WinAnsi/Standard ~ Latin-1 for what stamps print
    }
    return s;
  };
}

/**
 * The text of a content stream and the forms it paints, as runs: { runs: [string], unreadable: n }.
 * A run is what is drawn between two text positioning operators, its pieces joined as drawn.
 */
export function contentText(bytes, resources, lib, ctx, depth = 0, out = { runs: [], unreadable: 0 }) {
  const { PDFName, PDFDict, PDFRawStream, decodePDFRawStream } = lib;
  if (depth > 8) { out.unreadable++; return out; }
  const fonts = resources instanceof PDFDict ? resources.lookup(PDFName.of('Font')) : null;
  const xobjs = resources instanceof PDFDict ? resources.lookup(PDFName.of('XObject')) : null;
  const decoders = new Map();
  const decoderFor = (name) => {
    if (!decoders.has(name)) decoders.set(name, fonts instanceof PDFDict ? fontDecoder(fonts.lookup(PDFName.of(name)), lib) : null);
    return decoders.get(name);
  };
  let font = null, run = null;
  const flush = () => { if (run !== null) out.runs.push(run); run = null; };
  const add = (codes) => {
    const dec = font ? decoderFor(font) : null;
    const t = dec ? dec(codes) : null;
    if (t === null) { out.unreadable++; return; }
    run = (run || '') + t;
  };
  for (const o of tokenize(bytes)) {
    const a = o.args;
    if (TEXT_MOVE.has(o.op)) flush();
    if (o.op === 'Tf') font = a[0] && a[0].name;
    else if (o.op === 'Tj' || o.op === "'") { if (a[0] && a[0].raw) add(stringBytes(bytes, a[0].raw)); }
    else if (o.op === '"') { if (a[2] && a[2].raw) add(stringBytes(bytes, a[2].raw)); }
    else if (o.op === 'TJ') {
      for (const it of a[0] && a[0].raw ? arrayItems(bytes, a[0].raw) : []) if (it.str) add(it.str);
    } else if (o.op === 'Do') {
      const ref = xobjs instanceof PDFDict && a[0] && a[0].name ? xobjs.get(PDFName.of(a[0].name)) : null;
      const x = ref ? ctx.lookup(ref) : null;
      if (x instanceof PDFRawStream && x.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Form')) {
        flush();
        contentText(decodePDFRawStream(x).decode(), x.dict.lookup(PDFName.of('Resources')) || resources, lib, ctx, depth + 1, out);
      }
    }
  }
  flush();
  return out;
}


/** SD numbers drawn on every page of a pdf-lib document: { sd: [codes], runs, unreadable }. */
export function documentText(doc, lib) {
  const { PDFArray, PDFRawStream, decodePDFRawStream } = lib;
  const out = { runs: [], unreadable: 0 };
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const streams = contents instanceof PDFArray ? contents.asArray().map(r => doc.context.lookup(r)) : [contents];
    const parts = streams.map(s => (s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()));
    const joined = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
    let k = 0;
    for (const p of parts) { joined.set(p, k); k += p.length; joined[k++] = 10; }
    contentText(joined, page.node.Resources(), lib, doc.context, 0, out);
  }
  return { sd: findSdCodes(out.runs), runs: out.runs, unreadable: out.unreadable };
}
