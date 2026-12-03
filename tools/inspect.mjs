// Dump text items with positions from a PDF. Used to calibrate stamp-sheet detection.
import fs from 'node:fs';
import { loadPdf } from '../renderer/lib/pdfx.js';

const file = process.argv[2];
if (!file) { console.error('usage: node tools/inspect.mjs <file.pdf>'); process.exit(2); }
const doc = await loadPdf(new Uint8Array(fs.readFileSync(file)));
console.log('pages', doc.numPages);
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i);
  const vp = page.getViewport({ scale: 1 });
  console.log(`--- page ${i}: ${vp.width.toFixed(2)} x ${vp.height.toFixed(2)} pt`);
  const tc = await page.getTextContent();
  for (const it of tc.items) {
    if (!it.str.trim()) continue;
    const t = it.transform;
    console.log(
      `x=${t[4].toFixed(1)} y=${t[5].toFixed(1)} w=${(it.width||0).toFixed(1)} h=${(it.height||0).toFixed(1)}` +
      ` a=${t[0].toFixed(2)} b=${t[1].toFixed(2)} c=${t[2].toFixed(2)} d=${t[3].toFixed(2)} :: ${JSON.stringify(it.str)}`);
  }
}
