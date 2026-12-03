// Cut one stamp out of a La Poste sheet page so that the output carries that stamp only.
//
// pdf-lib's embedPage(page, box) clips to the box but keeps the whole page's content: every
// other stamp on the sheet (its SD number, its DataMatrix) would ride along invisibly. So the
// output never embeds a sheet page. buildStampAsset() makes a standalone one-page PDF the size
// of the cell from content cut down to it:
// - text runs whose extent (start to end of their glyphs) misses the cell are dropped,
// - each subpath of a path, each picture and each inline image that misses the cell is dropped,
// - forms that cross the cell edge are cut the same way, recursively, into new forms,
// - XObjects no longer painted are removed from the resources.
// Clipping paths and everything inside the cell are kept byte for byte, so the stamp stays
// vector and pixel-exact. verifyStampPage() then proves the cut by walking every operator,
// forms included, and refuses the stamp if any text, picture or form reaches outside the cell.
// A render of the cut with every clip removed (cropcheck.js) is the last word on ink: when in
// doubt, block, never print another stamp's content.
//
// Pure logic on pdf-lib objects: runs in the renderer, the main process and the Node tests.
import { tokenize, walk, mul, mapBox, unitSquare, invert, ID, SHOW } from './pdfcontent.js';

export { tokenize } from './pdfcontent.js';

const EPS = 0.5;           // pt of slack when deciding whether something touches the cell
const MARGIN = 2;          // pt a picture or form may overhang the cell in the proof
const TEXT_MARGIN = 1.5;   // pt a text run's estimated extent may overhang the cell
const MAX_FORM_DEPTH = 8;

export class StampCutError extends Error {}
const refuse = (why) => {
  throw new StampCutError(`This stamp could not be cut cleanly from its sheet (${why}). ` +
    'It was not used. Keep the sheet and report it; nothing was printed.');
};

const intersects = (a, c, e = EPS) => a.x0 < c.x1 + e && a.x1 > c.x0 - e && a.y0 < c.y1 + e && a.y1 > c.y0 - e;
const within = (b, c, m) => b.x0 >= c.x0 - m && b.y0 >= c.y0 - m && b.x1 <= c.x1 + m && b.y1 <= c.y1 + m;

/**
 * Decide which operations of a content stream to keep for a cell.
 * cell: { x0, y0, x1, y1 } in the stream's user space.
 * opts.xobject(name, ctm) -> { box, kind: 'image' | 'form' } or null (unknown: kept).
 * opts.cropForm(name, ctm) -> name of a cut-down copy of a form that crosses the cell edge.
 * opts.ctm0: the matrix the stream starts with (a form's Matrix x the CTM where it is painted).
 * opts.fontWidth: see pdfcontent.js walk.
 * Returns { keep: boolean[], replace: Map<index, string>, used: Set<xobject name> }.
 */
export function planCrop(bytes, ops, cell, { ctm0 = ID, xobject = () => null, cropForm = null, fontWidth } = {}) {
  const keep = ops.map(() => true);
  const replace = new Map();
  const used = new Set();
  walk(bytes, ops, {
    ctm0, fontWidth,
    onRun: ({ indices, box }) => {
      if (intersects(box, cell)) return;
      for (const k of indices) {
        const o = ops[k];
        // ' and " also move to the next line: keep that part so later Td stay right.
        if (o.op === "'") replace.set(k, 'T*');
        else if (o.op === '"') replace.set(k, `${o.args[0]} Tw ${o.args[1]} Tc T*`);
        else keep[k] = false;
      }
    },
    onPath: ({ subpaths, paint, clip }) => {
      if (clip) return;                     // a clip is kept: dropping one could reveal what it hid
      let left = 0;
      for (const s of subpaths) {
        // Exact test: the box already includes half the stroke width. Neighbouring cells'
        // borders sit about 1 pt away and must not count as touching.
        if (intersects(s.box, cell, 0)) left++;
        else for (const k of s.indices) keep[k] = false;
      }
      if (!left && subpaths.length) keep[paint] = false;
    },
    onDo: ({ index, name, ctm }) => {
      const x = name ? xobject(name, ctm) : null;
      if (!x) { if (name) used.add(name); return; }
      if (!intersects(x.box, cell)) { keep[index] = false; return; }
      if (x.kind === 'form' && cropForm && !within(x.box, cell, MARGIN)) {
        const cut = cropForm(name, ctm);
        replace.set(index, `/${cut} Do`);
        used.add(cut);
        return;
      }
      used.add(name);
    },
    onInline: ({ index, box }) => { if (!intersects(box, cell)) keep[index] = false; },
  });
  return { keep, replace, used };
}

/** Rebuild a content stream from the plan. */
export function applyCrop(bytes, ops, plan) {
  const enc = new TextEncoder();
  const nl = enc.encode('\n');
  const parts = [];
  ops.forEach((o, k) => {
    if (plan.replace.has(k)) parts.push(enc.encode(plan.replace.get(k)), nl);
    else if (plan.keep[k]) parts.push(bytes.subarray(o.start, o.end), nl);
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/* ---------------- pdf-lib plumbing ---------------- */

function streamBytes(stream, lib) {
  return stream instanceof lib.PDFRawStream ? lib.decodePDFRawStream(stream).decode() : stream.getContents();
}

function pageContent(page, lib) {
  const { PDFArray } = lib;
  const ctx = page.doc.context;
  const contents = page.node.Contents();
  if (!contents) return null;
  const streams = contents instanceof PDFArray ? contents.asArray().map(r => ctx.lookup(r)) : [contents];
  const chunks = streams.map(s => streamBytes(s, lib));
  const joined = new Uint8Array(chunks.reduce((n, c) => n + c.length + 1, 0));
  let at = 0;
  for (const c of chunks) { joined.set(c, at); at += c.length; joined[at++] = 10; }
  return joined;
}

const numOf = (v, lib) => (v instanceof lib.PDFNumber ? v.asNumber() : NaN);
const numsOf = (arr, lib) => (arr instanceof lib.PDFArray ? arr.asArray().map(v => numOf(v, lib)) : null);

/** fontWidth(name) for a resources dict: real widths where the font gives them. */
function fontWidther(resources, lib) {
  const { PDFName, PDFDict, PDFArray } = lib;
  const fonts = resources instanceof PDFDict ? resources.lookup(PDFName.of('Font')) : null;
  const cache = new Map();
  const build = (f) => {
    if (!(f instanceof PDFDict)) return null;
    const sub = f.lookup(PDFName.of('Subtype'));
    if (sub === PDFName.of('Type0')) {
      const desc = f.lookup(PDFName.of('DescendantFonts'));
      const d = desc instanceof PDFArray ? desc.lookup(0) : null;
      if (!(d instanceof PDFDict)) return null;
      const dw = numOf(d.lookup(PDFName.of('DW')), lib);
      const w = new Map();
      const arr = d.lookup(PDFName.of('W'));
      if (arr instanceof PDFArray) {
        const items = arr.asArray().map(v => (v instanceof PDFArray ? numsOf(v, lib) : numOf(v, lib)));
        for (let i = 0; i < items.length;) {
          const c = items[i];
          if (Array.isArray(items[i + 1])) { items[i + 1].forEach((x, j) => w.set(c + j, x)); i += 2; }
          else { for (let k = c; k <= items[i + 1] && k - c < 65536; k++) w.set(k, items[i + 2]); i += 3; }
        }
      }
      const def = Number.isFinite(dw) ? dw : 1000;
      return codes => {
        let t = 0;
        for (let i = 0; i + 1 < codes.length; i += 2) t += (w.get(codes[i] * 256 + codes[i + 1]) ?? def) / 1000;
        return t;
      };
    }
    const widths = numsOf(f.lookup(PDFName.of('Widths')), lib);
    if (!widths) return null;
    const first = numOf(f.lookup(PDFName.of('FirstChar')), lib) || 0;
    const fd = f.lookup(PDFName.of('FontDescriptor'));
    const missing = fd instanceof PDFDict ? numOf(fd.lookup(PDFName.of('MissingWidth')), lib) : NaN;
    const fm = numsOf(f.lookup(PDFName.of('FontMatrix')), lib);
    const scale = sub === PDFName.of('Type3') && fm ? Math.abs(fm[0]) : 1 / 1000;
    return codes => codes.reduce((t, c) => t + (widths[c - first] ?? (Number.isFinite(missing) ? missing : 600)) * scale, 0);
  };
  return (name) => {
    if (!name || !(fonts instanceof PDFDict)) return null;
    if (!cache.has(name)) cache.set(name, build(fonts.lookup(PDFName.of(name))));
    return cache.get(name);
  };
}

/** Look up a painted XObject: { obj, kind, box, full } with full = form matrix x ctm. */
function xobjectInfo(resources, lib, ctx) {
  const { PDFName, PDFDict, PDFArray } = lib;
  const xobjs = resources instanceof PDFDict ? resources.lookup(PDFName.of('XObject')) : null;
  return (name, ctm) => {
    const ref = xobjs instanceof PDFDict ? xobjs.get(PDFName.of(name)) : null;
    const obj = ref ? ctx.lookup(ref) : null;
    if (!obj || !obj.dict) return null;
    const sub = obj.dict.lookup(PDFName.of('Subtype'));
    if (sub === PDFName.of('Image')) return { obj, kind: 'image', box: unitSquare(ctm) };
    if (sub !== PDFName.of('Form')) return { obj, kind: 'other', box: null };
    const bb = numsOf(obj.dict.lookup(PDFName.of('BBox')), lib);
    const mx = numsOf(obj.dict.lookup(PDFName.of('Matrix')), lib);
    const full = mul(mx && mx.length === 6 ? mx : ID, ctm);
    const box = bb && bb.length === 4 && bb.every(Number.isFinite) ? mapBox(full, ...bb) : null;
    return { obj, kind: 'form', box, full };
  };
}

let cutCounter = 0;

/** Cut a content stream (page or form) down to the cell. Returns { bytes, resources, ops, plan }. */
function cropContent(bytes, resources, ctm0, cell, lib, ctx, depth) {
  const { PDFName, PDFDict } = lib;
  if (depth > MAX_FORM_DEPTH) refuse('forms nested too deep');
  const info = xobjectInfo(resources, lib, ctx);
  const made = new Map();               // new name -> ref of a cut-down form
  const ops = tokenize(bytes);
  const finalPlan = planCrop(bytes, ops, cell, {
    ctm0,
    fontWidth: fontWidther(resources, lib),
    xobject: (name, ctm) => {
      const x = info(name, ctm);
      return x && x.box ? { box: x.box, kind: x.kind } : null;
    },
    cropForm: (name, ctm) => {
      const x = info(name, ctm);
      const formRes = x.obj.dict.lookup(PDFName.of('Resources')) || resources;
      const sub = cropContent(streamBytes(x.obj, lib), formRes, x.full, cell, lib, ctx, depth + 1);
      const dict = {};
      for (const [k, v] of x.obj.dict.entries()) {
        const key = k.decodeText();
        if (!['Length', 'Filter', 'DecodeParms', 'Resources'].includes(key)) dict[key] = v;
      }
      if (sub.resources) dict.Resources = sub.resources;
      // The cut form is bounded (and so clipped) to the cell, in its own coordinates.
      const back = invert(x.full);
      if (!back) refuse('a form that cannot be placed');
      const b = mapBox(back, cell.x0, cell.y0, cell.x1, cell.y1);
      dict.BBox = ctx.obj([b.x0, b.y0, b.x1, b.y1]);
      const cut = `SnsCut${++cutCounter}`;
      made.set(cut, ctx.register(ctx.flateStream(sub.bytes, dict)));
      return cut;
    },
  });

  let newRes = resources instanceof PDFDict ? resources.clone(ctx) : null;
  const xobjs = resources instanceof PDFDict ? resources.lookup(PDFName.of('XObject')) : null;
  if (xobjs instanceof PDFDict || made.size) {
    const kept = ctx.obj({});
    if (xobjs instanceof PDFDict) for (const [k, v] of xobjs.entries()) if (finalPlan.used.has(k.decodeText())) kept.set(k, v);
    for (const [name, ref] of made) if (finalPlan.used.has(name)) kept.set(PDFName.of(name), ref);
    newRes = newRes || ctx.obj({});
    newRes.set(PDFName.of('XObject'), kept);
  }
  return { bytes: applyCrop(bytes, ops, finalPlan), resources: newRes, ops, plan: finalPlan };
}

/**
 * Rewrite page (a pdf-lib PDFPage, in a document loaded only for this stamp) so that it
 * holds the content of rect {x,y,w,h} only. lib is the pdf-lib module.
 * Returns { ops, dropped, droppedText }.
 */
export function cropPageToRect(page, rect, lib) {
  const { PDFName } = lib;
  const ctx = page.doc.context;
  const content = pageContent(page, lib);
  if (!content) return { ops: 0, dropped: 0, droppedText: 0 };
  const cell = { x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h };
  const r = cropContent(content, page.node.Resources(), ID, cell, lib, ctx, 0);
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(r.bytes)));
  if (r.resources) page.node.set(PDFName.of('Resources'), r.resources);
  const dropped = r.plan.keep.filter(k => !k).length;
  const droppedText = r.ops.filter((o, k) => SHOW.has(o.op) && (!r.plan.keep[k] || r.plan.replace.has(k))).length;
  return { ops: r.ops.length, dropped, droppedText };
}

/* ---------------- the proof ---------------- */

/** Walk a content stream and its forms; refuse anything outside the cell. Returns text runs. */
function proveInside(bytes, resources, ctm0, cell, lib, ctx, depth) {
  const { PDFName } = lib;
  if (depth > MAX_FORM_DEPTH) refuse('forms nested too deep');
  const info = xobjectInfo(resources, lib, ctx);
  let texts = 0;
  walk(bytes, tokenize(bytes), {
    ctm0, fontWidth: fontWidther(resources, lib),
    onRun: ({ box }) => {
      if (!within(box, cell, TEXT_MARGIN)) refuse('text reaches outside the stamp');
      texts++;
    },
    onInline: ({ box }) => { if (!within(box, cell, MARGIN)) refuse('an inline image lies outside the stamp'); },
    onDo: ({ name, ctm }) => {
      const x = name ? info(name, ctm) : null;
      if (!x) refuse(`a missing picture ${name || ''}`);
      if (x.kind === 'image') { if (!within(x.box, cell, MARGIN)) refuse('a picture reaches outside the stamp'); return; }
      if (x.kind !== 'form') refuse('an unknown kind of picture');
      if (!x.box) refuse('a form without bounds');
      if (!within(x.box, cell, MARGIN)) refuse('a form reaches outside the stamp');
      const res = x.obj.dict.lookup(PDFName.of('Resources')) || resources;
      texts += proveInside(streamBytes(x.obj, lib), res, x.full, cell, lib, ctx, depth + 1);
    },
  });
  return texts;
}

/**
 * Prove a page holds nothing outside rect. Returns the number of text runs it holds.
 * Throws StampCutError otherwise.
 */
export function verifyStampPage(page, rect, lib) {
  const content = pageContent(page, lib);
  if (!content) refuse('the stamp is empty');
  const cell = { x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h };
  return proveInside(content, page.node.Resources(), ID, cell, lib, page.doc.context, 0);
}

/**
 * One stamp as a standalone one-page PDF: the page is exactly the cell, with only that
 * stamp's content and the resources it uses. Throws StampCutError if it cannot be proved.
 * Returns { bytes, rect } (rect: the page box in the asset's own coordinates).
 */
export async function buildStampAsset(sheetBytes, pageIndex, rect, lib) {
  const { PDFDocument, PDFName } = lib;
  const src = await PDFDocument.load(sheetBytes);
  if (pageIndex < 0 || pageIndex >= src.getPageCount()) refuse('its page is not in the sheet');
  cropPageToRect(src.getPage(pageIndex), rect, lib);
  const asset = await PDFDocument.create();
  const [page] = await asset.copyPages(src, [pageIndex]);
  asset.addPage(page);
  page.setMediaBox(rect.x, rect.y, rect.w, rect.h);
  page.setCropBox(rect.x, rect.y, rect.w, rect.h);
  for (const k of ['Annots', 'TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(k));
  const texts = verifyStampPage(page, rect, lib);
  if (!texts) refuse('no text found on the stamp');
  return { bytes: await asset.save({ useObjectStreams: false }), rect };
}

/**
 * What in a stamp's cut lies outside its cell, counted rather than refused (for
 * tools/check-crop.mjs): { texts, paths, pictures } beyond the margins the proof allows.
 */
export async function outsideReport(sheetBytes, pageIndex, rect, lib) {
  const { PDFDocument, PDFName } = lib;
  const src = await PDFDocument.load(sheetBytes);
  const page = src.getPage(pageIndex);
  cropPageToRect(page, rect, lib);
  const cell = { x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h };
  const count = { texts: 0, paths: 0, pictures: 0 };
  const scan = (bytes, resources, ctm0, depth) => {
    if (depth > MAX_FORM_DEPTH) { count.pictures++; return; }
    const info = xobjectInfo(resources, lib, src.context);
    walk(bytes, tokenize(bytes), {
      ctm0, fontWidth: fontWidther(resources, lib),
      onRun: ({ box }) => { if (!within(box, cell, TEXT_MARGIN)) count.texts++; },
      onPath: ({ subpaths, clip }) => { if (!clip) for (const s of subpaths) if (!within(s.box, cell, MARGIN)) count.paths++; },
      onInline: ({ box }) => { if (!within(box, cell, MARGIN)) count.pictures++; },
      onDo: ({ name, ctm }) => {
        const x = name ? info(name, ctm) : null;
        if (!x || x.kind === 'other' || !x.box) { count.pictures++; return; }
        if (x.kind === 'image') { if (!within(x.box, cell, MARGIN)) count.pictures++; return; }
        scan(streamBytes(x.obj, lib), x.obj.dict.lookup(PDFName.of('Resources')) || resources, x.full, depth + 1);
      },
    });
  };
  const content = pageContent(page, lib);
  if (content) scan(content, page.node.Resources(), ID, 0);
  return count;
}
