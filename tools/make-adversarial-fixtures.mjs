// Sheets built to break a stamp's cut (audit 2, N1/N2). Each is the synthetic domestic fixture
// with one structure changed; nothing real goes in. Written to tools/fixtures/adversarial/.
//   form      the whole page wrapped in one Form XObject (what many PDF writers produce)
//   paths     one path with a small square in every cell (a sheet-wide mark or barcode path)
//   polyline  one single subpath zig-zagging through every cell
//   textrun   one text run starting inside cell 0 that writes on into its neighbours
//   invisible invisible text (render mode 3) starting in cell 0 and running across the row
//   picture   a full-page picture behind the stamps
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from 'pdf-lib';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';

const { PDFDocument, PDFName, PDFArray, StandardFonts } = lib;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures', 'adversarial');
const base = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures', 'fixture-domestic-verte-suivie-20g.pdf')));
const cells = (await detectStamps(await loadPdf(base))).cells;
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64'));

/** Append raw content to page 0. */
async function withExtra(content, prep = async () => ({})) {
  const d = await PDFDocument.load(base);
  const pg = d.getPage(0);
  const extra = await prep(d, pg);
  const ref = d.context.register(d.context.flateStream(typeof content === 'function' ? content(extra) : content));
  const cont = pg.node.Contents();
  const arr = d.context.obj([]);
  if (cont instanceof PDFArray) cont.asArray().forEach(x => arr.push(x)); else arr.push(pg.node.get(PDFName.of('Contents')));
  arr.push(ref);
  pg.node.set(PDFName.of('Contents'), arr);
  return d.save({ useObjectStreams: false });
}

const cases = {
  async form() {
    const src = await PDFDocument.load(base);
    const d = await PDFDocument.create();
    const p0 = src.getPage(0);
    const { width, height } = p0.getSize();
    const emb = await d.embedPage(p0);
    d.addPage([width, height]).drawPage(emb, { x: 0, y: 0 });
    return d.save({ useObjectStreams: false });
  },
  paths: () => withExtra(`q 0 0 0 rg ${cells.map(c => `${(c.x + 120).toFixed(2)} ${(c.y + 30).toFixed(2)} 20 20 re`).join(' ')} f Q`),
  polyline: () => withExtra(`q 0 0 0 RG 1 w ${cells.map((c, i) => `${(c.x + 60).toFixed(2)} ${(c.y + 50).toFixed(2)} ${i ? 'l' : 'm'}`).join(' ')} S Q`),
  textrun: () => withExtra(({ f }) => {
    const c = cells[0];
    return `BT /${f} 6 Tf 1 0 0 1 ${(c.x + 10).toFixed(2)} ${(c.y + 60).toFixed(2)} Tm (${cells.map(x => 'SD : ' + x.code).join('   ')}) Tj ET`;
  }, async (d, pg) => ({ f: pg.node.newFontDictionary('SnsAdvF', (await d.embedFont(StandardFonts.Helvetica)).ref).decodeText() })),
  invisible: () => withExtra(({ f }) => {
    const c = cells[0];
    return `BT 3 Tr /${f} 6 Tf 1 0 0 1 ${(c.x + 10).toFixed(2)} ${(c.y + 50).toFixed(2)} Tm (${cells.map(x => 'SD : ' + x.code).join(' ')}) Tj ET`;
  }, async (d, pg) => ({ f: pg.node.newFontDictionary('SnsAdvF', (await d.embedFont(StandardFonts.Helvetica)).ref).decodeText() })),
  async picture() {
    const d = await PDFDocument.load(base);
    const png = await d.embedPng(PNG);
    d.getPage(0).drawImage(png, { x: 0, y: 0, width: 595.28, height: 841.89 });
    return d.save({ useObjectStreams: false });
  },
};

export const ADVERSARIAL = Object.keys(cases);
export const adversarialPath = (name) => path.join(OUT, `fixture-adv-${name}.pdf`);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, make] of Object.entries(cases)) {
    fs.writeFileSync(adversarialPath(name), await make());
    console.log('wrote', path.relative(process.cwd(), adversarialPath(name)));
  }
}
