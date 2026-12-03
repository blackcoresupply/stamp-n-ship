// Generates synthetic La Poste "Mon Timbre en Ligne" sheets for the test suite.
//
// Geometry and text positions copy what real sheets use (measured from Etiquette_Mtel_*.pdf):
// A4, cells 178.74 x 94.92 pt (63.1 x 33.5 mm), column pitch 187.1 pt, row pitch 96.1 pt,
// first cell top-left at (21.0, 37.7) pt from the page's top-left corner. Every stamp prints
// "Timbre imprimé sur laposte.fr" at cell origin + (5.1, 5.77), which is what the detector
// anchors on, and a vertical "SD : <code>" line.
//
// Tracked stamps get a dark ring where the round COURRIER SUIVI postmark sits (55-76% across,
// 22-56% down the cell), so the ink-based tracked detection has something to find. Untracked
// stamps leave that window blank, like the real thing.
//
// The SD numbers are made up. These sheets are not postage.
//
//   node tools/make-stamp-fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

const OUT = fileURLToPath(new URL('./fixtures/', import.meta.url));
const A4 = [595.28, 841.89];
const CELL = { w: 178.74, h: 94.92 };
const PITCH = { x: 187.1, y: 96.1 };
const FIRST = { x: 21.0, top: 37.7 };

// file, rows, per-row spec: (row) => { label, weight, dest, tracked }, code prefix
const SHEETS = [
  ['fixture-domestic-verte-suivie-20g.pdf', 4,
    () => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: true }), '990001595646'],
  ['fixture-international-suivie-100g.pdf', 4,
    () => ({ label: 'Lettre internationale', weight: '100g', dest: 'INTERNATIONAL', tracked: true }), '990002595646'],
  // One laposte.fr purchase can come back as a single A4 with two products on it:
  // untracked on the top half, tracked below.
  ['fixture-mixed-24.pdf', 8,
    (row) => ({ label: 'Lettre verte', weight: '20g', dest: 'FRANCE', tracked: row >= 4 }), '990003595646'],
];

export async function build([file, rows, spec, prefix], outDir = OUT) {
  const doc = await PDFDocument.create();
  doc.setProducer('stamp-n-ship fixture generator');
  const page = doc.addPage(A4);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const grey = rgb(0.75, 0.75, 0.75), ink = rgb(0.1, 0.1, 0.1);
  let n = 0;
  for (let r = 0; r < rows; r++) {
    const s = spec(r);
    for (let c = 0; c < 3; c++) {
      const x = FIRST.x + c * PITCH.x;
      const y = A4[1] - FIRST.top - CELL.h - r * PITCH.y;      // cell bottom, PDF space
      const code = `${prefix}${String(n++).padStart(2, '0')}X`;
      page.drawRectangle({ x, y, width: CELL.w, height: CELL.h, borderColor: grey, borderWidth: 0.4 });
      page.drawText('FRANCE', { x: x + 4.5, y: y + 83.27, size: 7.72, font: bold, color: ink });
      page.drawText('LA POSTE', { x: x + 100.6, y: y + 78.47, size: 5.7, font: bold, color: ink });
      page.drawText(s.label, { x: x + 92.7, y: y + 32.57, size: 4.8, font, color: ink });
      page.drawText(`Max ${s.weight}`, { x: x + 92.7, y: y + 17.47, size: 5.67, font, color: ink });
      page.drawText(s.dest, { x: x + 92.7, y: y + 11.87, size: 5.67, font, color: ink });
      page.drawText('Timbre imprimé sur laposte.fr', { x: x + 5.1, y: y + 5.77, size: 4.64, font, color: ink });
      page.drawText(`SD : ${code}`, { x: x + 172.6, y: y + 7.37, size: 6.5, font, color: ink, rotate: degrees(90) });
      // Real sheets print a second run of digits ("DD DD DDDD") right after the SD line; the
      // code reader must never glue it onto the code.
      page.drawText('02 12 2026', { x: x + 165.6, y: y + 7.37, size: 5, font, color: ink, rotate: degrees(90) });
      // stand-in for the Datamatrix, right of the postmark window
      page.drawRectangle({ x: x + 140, y: y + 40, width: 24, height: 24, color: ink });
      if (s.tracked) {
        // ring centred in the postmark window
        const cx = x + CELL.w * 0.655, cy = y + CELL.h * (1 - 0.39);
        page.drawEllipse({ x: cx, y: cy, xScale: 14, yScale: 14, borderColor: ink, borderWidth: 5 });
      }
    }
  }
  const out = path.join(outDir, file);
  fs.writeFileSync(out, await doc.save());
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const s of SHEETS) console.log('wrote', path.relative(process.cwd(), await build(s)));
}
