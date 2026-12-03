// Confirm the SD number format on real sheets without showing any number.
//   node tools/sd-shape.mjs <sheet.pdf> [more.pdf ...]
// Prints, per sheet, how many stamps were found, how many SD numbers were read, and how many
// codes have each shape (D = digit, L = capital letter), e.g. "17 x DDDDDDDDDDDDDDDDL". Also the
// raw text pieces next to the "SD" label, with every digit and capital replaced by D or L.
// Read-only, writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { detectStamps } from '../renderer/lib/stampsheet.js';
import { SD_CODE_SOURCE } from '../renderer/lib/sdcode.js';

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node tools/sd-shape.mjs <sheet.pdf> [more.pdf ...]'); process.exit(2); }
const shape = s => String(s).replace(/[0-9A-Z]/g, ch => (ch >= '0' && ch <= '9' ? 'D' : 'L'));
console.log(`pattern in use: ${SD_CODE_SOURCE}`);
for (const f of files) {
  const det = await detectStamps(await loadPdf(new Uint8Array(fs.readFileSync(f))));
  const shapes = new Map(), raw = new Map();
  for (const c of det.cells) {
    if (c.code) shapes.set(shape(c.code), (shapes.get(shape(c.code)) || 0) + 1);
    const near = (c.rawText || '').split(' | ').filter(p => /SD|\d{4}/.test(p)).map(shape).join(' | ');
    raw.set(near, (raw.get(near) || 0) + 1);
  }
  console.log(`\n${path.basename(f)}: ${det.cells.length} stamp(s), ${det.cells.filter(c => c.code).length} SD number(s) read`);
  for (const [s, n] of shapes) console.log(`  ${n} x ${s} (${s.length} characters)`);
  console.log('  raw pieces near the label:');
  for (const [s, n] of raw) console.log(`    ${n} x ${JSON.stringify(s)}`);
}
