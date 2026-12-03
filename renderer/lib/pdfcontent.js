// Reading PDF content streams: a tokenizer and a walker that follows the graphics and text
// state far enough to tell where each text run, path, picture and form lands on the page.
// Used by cropstamp.js to cut one stamp out of a sheet and to prove the cut is clean.
// Pure logic: runs in the renderer, the main process and the Node tests.

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map(c => c.charCodeAt(0)));
const isWs = b => WS.has(b);
const isRegular = b => !isWs(b) && !DELIM.has(b);

/** Skip a literal string starting at bytes[i] === '('. Returns the index after ')'. */
function skipLiteral(bytes, i) {
  let depth = 0;
  for (; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 92) { i++; continue; }        // backslash escape
    if (b === 40) depth++;
    else if (b === 41 && --depth === 0) return i + 1;
  }
  throw new Error('unterminated string in content stream');
}

/** Skip an array or dictionary, minding nested strings. */
function skipNested(bytes, i, open, close) {
  let depth = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b === 40) { i = skipLiteral(bytes, i); continue; }
    if (b === 37) { while (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) i++; continue; }
    const o = open(bytes, i);
    if (o) { depth++; i += o; continue; }
    const c = close(bytes, i);
    if (c) { depth--; i += c; if (depth === 0) return i; continue; }
    i++;
  }
  throw new Error('unterminated array or dictionary in content stream');
}
const dictOpen = (b, i) => (b[i] === 60 && b[i + 1] === 60 ? 2 : 0);
const dictClose = (b, i) => (b[i] === 62 && b[i + 1] === 62 ? 2 : 0);
const arrOpen = (b, i) => (b[i] === 91 ? 1 : 0);
const arrClose = (b, i) => (b[i] === 93 ? 1 : 0);
const text = (bytes, a, b) => String.fromCharCode(...bytes.subarray(a, b));

function findInline(bytes, from, word) {
  const c0 = word.charCodeAt(0), c1 = word.charCodeAt(1);
  for (let i = from; i < bytes.length - 1; i++) {
    if (bytes[i] === c0 && bytes[i + 1] === c1 && (i === 0 || isWs(bytes[i - 1]))
        && (i + 2 >= bytes.length || isWs(bytes[i + 2]))) return i;
  }
  throw new Error(`inline image without ${word}`);
}

/**
 * Split a content stream into operations: { op, args, start, end }. args holds numbers,
 * names ({ name }) and, for strings and arrays, { raw: [start, end] } byte spans; [start, end)
 * is the byte range of the whole operation, operands included.
 */
export function tokenize(bytes) {
  const ops = [];
  let args = [], start = -1, i = 0;
  const arg = (v, at) => { if (start < 0) start = at; args.push(v); };
  while (i < bytes.length) {
    const b = bytes[i];
    if (isWs(b)) { i++; continue; }
    if (b === 37) { while (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) i++; continue; }
    const at = i;
    if (b === 40) { i = skipLiteral(bytes, i); arg({ raw: [at, i] }, at); continue; }
    if (b === 60 && bytes[i + 1] === 60) { i = skipNested(bytes, i, dictOpen, dictClose); arg(null, at); continue; }
    if (b === 60) { while (i < bytes.length && bytes[i] !== 62) i++; i++; arg({ raw: [at, i] }, at); continue; }
    if (b === 91) { i = skipNested(bytes, i, arrOpen, arrClose); arg({ raw: [at, i] }, at); continue; }
    if (b === 47) { i++; while (i < bytes.length && isRegular(bytes[i])) i++; arg({ name: text(bytes, at + 1, i) }, at); continue; }
    if (!isRegular(b)) throw new Error(`unexpected byte ${b} in content stream`);
    while (i < bytes.length && isRegular(bytes[i])) i++;
    const word = text(bytes, at, i);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { arg(Number(word), at); continue; }
    if (word === 'true' || word === 'false' || word === 'null') { arg(null, at); continue; }
    if (word === 'BI') {                    // inline image: BI <dict> ID <binary> EI
      const id = findInline(bytes, i, 'ID');
      const ei = findInline(bytes, id + 3, 'EI');
      ops.push({ op: 'BI', args: [], start: start < 0 ? at : start, end: ei + 2 });
      i = ei + 2; args = []; start = -1; continue;
    }
    ops.push({ op: word, args, start: start < 0 ? at : start, end: i });
    args = []; start = -1;
  }
  return ops;
}

/** Decode a literal (...) or hex <...> string operand to its bytes. */
export function stringBytes(bytes, [s, e]) {
  const out = [];
  if (bytes[s] === 60) {
    const hex = text(bytes, s + 1, e - 1).replace(/\s+/g, '');
    for (let j = 0; j < hex.length; j += 2) out.push(parseInt((hex[j] + (hex[j + 1] || '0')), 16));
    return out;
  }
  for (let j = s + 1; j < e - 1; j++) {
    let b = bytes[j];
    if (b !== 92) { out.push(b); continue; }
    b = bytes[++j];
    if (b >= 48 && b <= 55) {               // \ddd octal
      let v = b - 48, n = 1;
      while (n < 3 && bytes[j + 1] >= 48 && bytes[j + 1] <= 55) { v = v * 8 + bytes[++j] - 48; n++; }
      out.push(v & 255);
    } else if (b === 13 || b === 10) {      // line continuation
      if (b === 13 && bytes[j + 1] === 10) j++;
    } else out.push({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[b] ?? b);
  }
  return out;
}

/** Items of a TJ array: { str: bytes } or { num }. */
export function arrayItems(bytes, [s, e]) {
  const items = [];
  let i = s + 1;
  while (i < e - 1) {
    const b = bytes[i];
    if (isWs(b)) { i++; continue; }
    if (b === 40) { const j = skipLiteral(bytes, i); items.push({ str: stringBytes(bytes, [i, j]) }); i = j; continue; }
    if (b === 60) { let j = i; while (j < e && bytes[j] !== 62) j++; items.push({ str: stringBytes(bytes, [i, j + 1]) }); i = j + 1; continue; }
    let j = i;
    while (j < e - 1 && isRegular(bytes[j])) j++;
    const n = Number(text(bytes, i, j));
    if (Number.isFinite(n)) items.push({ num: n });
    i = Math.max(j, i + 1);
  }
  return items;
}

/* matrices as [a b c d e f], PDF row-vector convention: p' = p x M */
export const ID = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function boxOf(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
export const mapBox = (m, x0, y0, x1, y1) => boxOf([apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)]);
export const unitSquare = m => mapBox(m, 0, 0, 1, 1);
const scaleOf = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

export const PATH_BUILD = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're']);
export const PATH_PAINT = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);
const STROKING = new Set(['S', 's', 'B', 'B*', 'b', 'b*']);
export const SHOW = new Set(['Tj', 'TJ', "'", '"']);
export const TEXT_MOVE = new Set(['Td', 'TD', 'Tm', 'T*', 'BT', 'ET', "'", '"']);

const FALLBACK_EM = 0.6;   // average glyph width when a font gives no widths (standard 14)

/**
 * Walk a content stream's operations and report where things land, in user space:
 *   onRun({ indices, box })                 a text run (shows between two positioning ops)
 *   onPath({ subpaths: [{ indices, box }], paint, clip })   at each painting operator
 *   onDo({ index, name, ctm })              an XObject is painted
 *   onInline({ index, box })                an inline image
 * fontWidth(name) returns (codes:number[]) => width in text space per unit font size, or null.
 */
export function walk(bytes, ops, { ctm0 = ID, fontWidth = () => null, onRun, onPath, onDo, onInline } = {}) {
  const stack = [];
  let g = { ctm: ctm0, lw: 1 };
  let tm = ID, tlm = ID;
  const ts = { leading: 0, size: 1, font: null, tc: 0, tw: 0, th: 1, rise: 0 };
  let run = null;
  let subpaths = [], current = null, clip = false;

  const flush = () => {
    if (run && onRun) {
      const y0 = ts.rise - 0.25 * ts.size, y1 = ts.rise + ts.size;
      onRun({ indices: run.indices, box: mapBox(run.m, run.x0, y0, run.x1, y1) });
    }
    run = null;
  };
  const advance = (codes) => {
    const widthOf = fontWidth(ts.font);
    const w = widthOf ? widthOf(codes) : codes.length * FALLBACK_EM;
    const spaces = codes.filter(c => c === 32).length;
    return (w * ts.size + codes.length * ts.tc + spaces * ts.tw) * ts.th;
  };
  const show = (k, items) => {
    if (!run) run = { indices: [], m: mul(tm, g.ctm), x: 0, x0: 0, x1: 0 };
    run.indices.push(k);
    for (const it of items) {
      run.x += it.num !== undefined ? -it.num / 1000 * ts.size * ts.th : advance(it.str);
      run.x0 = Math.min(run.x0, run.x); run.x1 = Math.max(run.x1, run.x);
    }
  };
  const nextLine = () => { tlm = mul([1, 0, 0, 1, 0, -ts.leading], tlm); tm = tlm; };
  const strOf = (a) => (a && a.raw ? stringBytes(bytes, a.raw) : []);

  ops.forEach((o, k) => {
    const a = o.args;
    if (TEXT_MOVE.has(o.op)) flush();
    switch (o.op) {
      case 'q': stack.push(g); g = { ...g }; break;
      case 'Q': g = stack.pop() || { ctm: ctm0, lw: 1 }; break;
      case 'cm': if (a.length === 6 && a.every(Number.isFinite)) g.ctm = mul(a, g.ctm); break;
      case 'w': if (Number.isFinite(a[0])) g.lw = a[0]; break;
      case 'BT': tm = tlm = ID; break;
      case 'Tm': if (a.length === 6 && a.every(Number.isFinite)) tm = tlm = a.slice(); break;
      case 'TD': ts.leading = -a[1]; tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm; break;
      case 'Td': tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm; break;
      case 'TL': ts.leading = a[0]; break;
      case 'Tf': ts.font = a[0] && a[0].name; if (Number.isFinite(a[1])) ts.size = a[1]; break;
      case 'Tc': ts.tc = a[0] || 0; break;
      case 'Tw': ts.tw = a[0] || 0; break;
      case 'Tz': ts.th = (a[0] ?? 100) / 100; break;
      case 'Ts': ts.rise = a[0] || 0; break;
      case 'T*': nextLine(); break;
      case "'": nextLine(); show(k, [{ str: strOf(a[0]) }]); break;
      case '"': ts.tw = a[0] || 0; ts.tc = a[1] || 0; nextLine(); show(k, [{ str: strOf(a[2]) }]); break;
      case 'Tj': show(k, [{ str: strOf(a[0]) }]); break;
      case 'TJ': show(k, a[0] && a[0].raw ? arrayItems(bytes, a[0].raw) : []); break;
      case 'W': case 'W*': clip = true; break;
      case 'Do': if (onDo) onDo({ index: k, name: a[0] && a[0].name, ctm: g.ctm }); break;
      case 'BI': if (onInline) onInline({ index: k, box: unitSquare(g.ctm) }); break;
      default: break;
    }
    if (PATH_BUILD.has(o.op)) {
      if (o.op === 'm' || o.op === 're' || !current) { current = { indices: [], pts: [] }; subpaths.push(current); }
      current.indices.push(k);
      const n = a.filter(Number.isFinite);
      if (o.op === 're' && n.length === 4) {
        const [x, y, w, h] = n;
        current.pts.push(apply(g.ctm, x, y), apply(g.ctm, x + w, y), apply(g.ctm, x, y + h), apply(g.ctm, x + w, y + h));
        current = null;                 // re is a closed subpath of its own
      } else {
        for (let j = 0; j + 1 < n.length; j += 2) current.pts.push(apply(g.ctm, n[j], n[j + 1]));
      }
    }
    if (PATH_PAINT.has(o.op)) {
      const pad = STROKING.has(o.op) ? (Math.max(g.lw, 0.01) * scaleOf(g.ctm)) / 2 : 0;
      const list = subpaths.filter(s => s.pts.length).map(s => {
        const b = boxOf(s.pts);
        return { indices: s.indices, box: { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad } };
      });
      if (onPath) onPath({ subpaths: list, paint: k, clip });
      subpaths = []; current = null; clip = false;
    }
  });
  flush();
}
