// Stamp sheets whose text is encoded the ways real PDF writers do it, at the real calibrated
// geometry with made-up SD numbers, so SD reading is tested beyond pdf-lib's plain encoding:
//   cid    a Type0 / Identity-H font: two-byte glyph codes, text readable only through ToUnicode
//   tj     one glyph per string in TJ arrays with kerning between them
//   diff   a simple font with a custom /Differences encoding (codes 1..n) and no ToUnicode
//   split  the SD number drawn in three pieces, a space inside it (audit H4)
// Written to tools/fixtures/encoded/. Nothing real goes in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from 'pdf-lib';

const { PDFDocument, PDFName } = lib;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures', 'encoded');
// La Poste geometry (docs/NOTES.md): 3 columns x 4 rows, pitch 187.1 x 96.1, first cell top-left (21.0, 37.7).
const W = 178.74, H = 94.92, PAGE = [595.28, 841.89];
const cells = Array.from({ length: 12 }, (_, i) => ({
  x: 21.0 + (i % 3) * 187.1, y: PAGE[1] - 37.7 - Math.floor(i / 3) * 96.1 - H }));

const hex4 = n => n.toString(16).padStart(4, '0').toUpperCase();
const hex2 = n => n.toString(16).padStart(2, '0').toUpperCase();

/** The texts of one stamp: [string, x, y, size, rotated]. */
const texts = (c, code) => [
  ['FRANCE', c.x + 4.5, c.y + 83.27, 7.72, false],
  ['LA POSTE', c.x + 100.6, c.y + 78.47, 5.7, false],
  ['Lettre verte', c.x + 92.7, c.y + 32.57, 4.8, false],
  ['Max 20g', c.x + 92.7, c.y + 17.47, 5.67, false],
  ['FRANCE', c.x + 92.7, c.y + 11.87, 5.67, false],
  ['Timbre imprimé sur laposte.fr', c.x + 5.1, c.y + 5.77, 4.64, false],
  [`SD : ${code}`, c.x + 172.6, c.y + 7.37, 6.5, true],
];
const art = (c) => `q 0.75 0.75 0.75 RG 0.4 w ${c.x} ${c.y} ${W} ${H} re S Q q 0.1 0.1 0.1 rg ${c.x + 140} ${c.y + 40} 24 24 re f Q`;

async function sheet(prefix, makeFont, show) {
  const d = await PDFDocument.create();
  const fixed = new Date('2026-01-01T00:00:00Z');       // byte-stable fixtures
  d.setCreationDate(fixed); d.setModificationDate(fixed);
  const page = d.addPage(PAGE);
  const fontRef = makeFont(d);
  page.node.setFontDictionary(PDFName.of('F1'), fontRef);
  let content = '';
  cells.forEach((c, i) => {
    const code = `${prefix}${String(i).padStart(2, '0')}X`;
    content += art(c) + '\n';
    for (const [t, x, y, size, rot] of texts(c, code)) {
      const m = rot ? `0 1 -1 0 ${x.toFixed(2)} ${y.toFixed(2)}` : `1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`;
      content += `BT 0.1 0.1 0.1 rg /F1 ${size} Tf ${m} Tm ${show(t)} ET\n`;
    }
  });
  page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  return d.save({ useObjectStreams: false });
}

const latin = s => [...s].map(ch => ch.charCodeAt(0));
const ALPHABET = [...new Set('FRANCELA POSTELettre verteMax 20gTimbre imprimé sur laposte.frSD : 0123456789X')];

const cases = {
  async cid() {
    return sheet('990003100000', (d) => {
      const ctx = d.context;
      const bf = ALPHABET.map((ch, i) => `<${hex4(0x100 + i)}> <${hex4(ch.charCodeAt(0))}>`).join('\n');
      const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def
1 begincodespacerange <0000> <FFFF> endcodespacerange
${ALPHABET.length} beginbfchar
${bf}
endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
      const desc = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'Helvetica', Flags: 32,
        FontBBox: [-166, -225, 1000, 931], ItalicAngle: 0, Ascent: 718, Descent: -207, CapHeight: 718, StemV: 88 }));
      const cid = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Helvetica',
        CIDSystemInfo: { Registry: lib.PDFString.of('Adobe'), Ordering: lib.PDFString.of('Identity'), Supplement: 0 },
        FontDescriptor: desc, DW: 556, CIDToGIDMap: 'Identity' }));
      return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Helvetica', Encoding: 'Identity-H',
        DescendantFonts: [cid], ToUnicode: ctx.register(ctx.flateStream(cmap)) }));
    }, (t) => `<${[...t].map(ch => hex4(0x100 + ALPHABET.indexOf(ch))).join('')}> Tj`);
  },
  async tj() {
    return sheet('990003200000', (d) => d.context.register(d.context.obj({ Type: 'Font', Subtype: 'Type1',
      BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' })),
    (t) => `[${latin(t).map(c => `<${hex2(c)}>`).join(' -15 ')}] TJ`);
  },
  async diff() {
    const names = { ' ': 'space', ':': 'colon', '.': 'period', 'é': 'eacute', 0: 'zero', 1: 'one', 2: 'two', 3: 'three',
      4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine' };
    const glyph = ch => names[ch] || ch;
    return sheet('990003300000', (d) => d.context.register(d.context.obj({ Type: 'Font', Subtype: 'Type1',
      BaseFont: 'Helvetica', Encoding: { Type: 'Encoding', Differences: [1, ...ALPHABET.map(ch => PDFName.of(glyph(ch)))] } })),
    (t) => `<${[...t].map(ch => hex2(1 + ALPHABET.indexOf(ch))).join('')}> Tj`);
  },
  async split() {
    return sheet('990003400000', (d) => d.context.register(d.context.obj({ Type: 'Font', Subtype: 'Type1',
      BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' })),
    (t) => {
      const lit = s => `(${s.replace(/[()\\]/g, m => '\\' + m)})`;
      if (!t.startsWith('SD : ')) return `${lit(t)} Tj`;
      const code = t.slice(5);    // 15 characters
      return `${lit('SD : ' + code.slice(0, 8))} Tj 40 0 Td ${lit(code.slice(8, 10) + ' ' + code.slice(10, 12))} Tj 16 0 Td ${lit(code.slice(12))} Tj`;
    });
  },
};

export const ENCODED = Object.keys(cases);
export const encodedPath = (name) => path.join(OUT, `fixture-enc-${name}.pdf`);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, make] of Object.entries(cases)) {
    fs.writeFileSync(encodedPath(name), await make());
    console.log('wrote', path.relative(process.cwd(), encodedPath(name)));
  }
}
