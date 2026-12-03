// Generates synthetic Cardmarket-style envelopes for the test suite.
//
// Every name and address here is invented. The geometry mirrors what real Cardmarket
// envelopes use: C6 (162 x 114 mm) for small orders and C5 (229 x 162 mm) for larger ones,
// in two layouts:
//   A  sender top-left in small type, recipient centre-right
//   B  sender squeezed into two ~7 pt lines directly above the recipient, same column
// Text only, no images, exactly like a fresh envelope straight from the marketplace.
//
//   node tools/make-envelope-fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { FIXTURE_SENDER as S } from './fixtures/sender.mjs';

const MM = 72 / 25.4;
const OUT = fileURLToPath(new URL('./fixtures/envelopes/', import.meta.url));
const C6 = [162 * MM, 114 * MM];
const C5 = [229 * MM, 162 * MM];

// order id, size, layout, recipient lines (name, street, postcode city, country)
const ENVELOPES = [
  ['1000000001', C6, 'A', ['Lena Vogel', 'Erfundene Straße 14', '10115 Berlin', 'GERMANY']],
  ['1000000002', C6, 'A', ['Marco Rossi', 'Via Inventata 22', '00184 Roma', 'ITALY']],
  ['1000000003', C6, 'A', ['Sophie Dubois', '8 Avenue Fictive des Tilleuls', '69003 Lyon', 'FRANCE']],
  ['1000000004', C6, 'A', ['Daan de Vries', 'Verzonnenstraat 5', '1012 AB Amsterdam', 'NETHERLANDS']],
  ['1000000005', C6, 'A', ['Lucía García', 'Calle Ficticia 3', '28013 Madrid', 'SPAIN']],
  ['1000000006', C6, 'A', ['Mikkel Jensen', 'Opdigtetgade 9', '1165 København', 'DENMARK']],
  ['1000000007', C5, 'A', ['Claire Peeters', 'Rue Fictive 40', '1000 Bruxelles', 'BELGIUM']],
  ['1000000008', C6, 'B', ['Jonas Weber', 'Erfundene Gasse 21', '1010 Wien', 'AUSTRIA']],
  ['1000000009', C6, 'A', ['Oliver Smith', '221 Fictional Lane', 'SW1A 1AA London', 'UNITED KINGDOM']],
];

async function build([orderId, [w, h], layout, recipient]) {
  const doc = await PDFDocument.create();
  doc.setProducer('stamp-n-ship fixture generator');
  const page = doc.addPage([w, h]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const big = w > 500;                       // C5
  const rx = (big ? 100 : 70) * MM;          // recipient column
  if (layout === 'A') {
    let y = h - 10 * MM;
    for (const line of [S.name, S.street, `${S.postcode} ${S.city}`]) {
      page.drawText(line, { x: 8 * MM, y, size: 8, font }); y -= 10;
    }
    let ry = big ? 230 : 150; const size = 12;
    recipient.forEach((line, i) => {
      page.drawText(line, { x: rx, y: ry, size, font: i === 0 ? bold : font }); ry -= size * 1.3;
    });
  } else {
    page.drawText(`${S.name} - ${S.street}`, { x: rx, y: 165, size: 7, font });
    page.drawText(`${S.postcode} ${S.city}`, { x: rx, y: 157, size: 7, font });
    let ry = 135; const size = 13;
    recipient.forEach((line, i) => {
      page.drawText(line, { x: rx, y: ry, size, font: i === 0 ? bold : font }); ry -= size * 1.3;
    });
  }
  const file = path.join(OUT, `fixture-envelope-${orderId}-1760000000.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

fs.mkdirSync(OUT, { recursive: true });
for (const e of ENVELOPES) console.log('wrote', path.relative(process.cwd(), await build(e)));
