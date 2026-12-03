// What a PDF file holds, counted from its decoded streams rather than from pdf.js text (which
// leaves out text clipped away by a form's bounds). Independent of cropstamp.js on purpose:
// it is how the tests and tools/check-crop.mjs judge the cut. Same idea as the audit's leak3.mjs.
// SD numbers are read through each font's ToUnicode map or encoding (renderer/lib/pdftext.js);
// text that cannot be decoded is counted in `unreadable`, never taken as "no SD number".
import * as lib from 'pdf-lib';
import { documentText } from '../renderer/lib/pdftext.js';


/**
 * { sd: [codes, with repeats], unreadable: text pieces that could not be decoded, runs,
 *   text: n show ops, re: n, paths: n paint ops, pictures: n Do }
 */
export async function scanPdf(bytes) {
  const doc = await lib.PDFDocument.load(bytes, { updateMetadata: false });
  const decoded = documentText(doc, lib);
  const out = { sd: decoded.sd, unreadable: decoded.unreadable, runs: decoded.runs, text: 0, re: 0, paths: 0, pictures: 0, streams: 0 };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof lib.PDFRawStream)) continue;
    const sub = obj.dict.lookup(lib.PDFName.of('Subtype'));
    if (sub === lib.PDFName.of('Image')) continue;
    let s;
    try { s = Buffer.from(lib.decodePDFRawStream(obj).decode()).toString('latin1'); }
    catch { continue; }
    // content streams only: skip fonts, metadata and the like
    if (!/\b(BT|re|Do|cm|q)\b/.test(s)) continue;
    out.streams++;
    out.text += (s.match(/(?:^|\s)(?:Tj|TJ|'|")(?=\s|$)/g) || []).length;
    out.re += (s.match(/(?:^|\s)re(?=\s|$)/g) || []).length;
    out.paths += (s.match(/(?:^|\s)(?:S|s|f|F|f\*|B|B\*|b|b\*)(?=\s|$)/g) || []).length;
    out.pictures += (s.match(/(?:^|\s)Do(?=\s|$)/g) || []).length;
  }
  return out;
}
