'use strict';
// Envelope PDFs that still carry SD numbers of stamps not used yet (audit N11). Every envelope
// written before v0.3 (9d04d06) hides its whole stamp sheet: the other stamps on it can be
// printed again from the file. Used by the app ("check old envelopes") and by
// tools/scan-old-outputs.mjs. Reads PDFs only; never writes or deletes anything.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const pdflib = require('pdf-lib');

const MAX_FILES = 5000;
const MAX_BYTES = 50 * 1024 * 1024;
const libUrl = (f) => pathToFileURL(path.join(__dirname, '..', 'renderer', 'lib', f)).href;
let pdftextLoading = null;
const pdftext = () => (pdftextLoading ||= import(libUrl('pdftext.js')));

function listPdfs(target) {
  const out = [];
  const walk = (p) => {
    if (out.length >= MAX_FILES) return;
    let st;
    try { st = fs.lstatSync(p); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (st.isFile()) { if (/\.pdf$/i.test(p)) out.push(p); return; }
    if (st.isDirectory()) for (const e of fs.readdirSync(p)) walk(path.join(p, e));
  };
  walk(target);
  return out.sort();
}

/**
 * Scan files or folders. statusOf(code) -> 'available' | 'reserved' | 'used' | 'void' | null.
 * isLocked(code) -> true when the used-codes record already holds it (optional).
 * Returns { files: [{ path, name, codes: [{ code, status }], unreadable, error }],
 *           exposed: [codes of stamps still available or reserved],
 *           lockable: [codes of stamps voided by hand but not yet locked in the record (N20)],
 *           scanned, withCodes }.
 */
async function scanOldOutputs(targets, statusOf, isLocked = () => false) {
  const { documentText } = await pdftext();
  const files = [];
  const exposed = new Set(), lockable = new Set();
  const pdfs = [].concat(targets).flatMap(listPdfs);
  for (const f of pdfs) {
    const entry = { path: f, name: path.basename(f), codes: [], unreadable: 0, error: null };
    try {
      if (fs.statSync(f).size > MAX_BYTES) throw new Error('too large');
      const found = documentText(await pdflib.PDFDocument.load(fs.readFileSync(f), { updateMetadata: false }), pdflib);
      entry.unreadable = found.unreadable;
      entry.codes = [...new Set(found.sd)].map(code => ({ code, status: statusOf(code) || null }));
      for (const c of entry.codes) {
        if (c.status === 'available' || c.status === 'reserved') exposed.add(c.code);
        else if (c.status === 'void' && !isLocked(c.code)) lockable.add(c.code);
      }
    } catch (e) { entry.error = String(e.message || e).slice(0, 120); }
    if (entry.codes.length || entry.unreadable || entry.error) files.push(entry);
  }
  return { files, exposed: [...exposed].sort(), lockable: [...lockable].sort(), scanned: pdfs.length,
    withCodes: files.filter(f => f.codes.length).length };
}

/**
 * What the window may void after a scan (audit N22): only codes the last scan found exposed.
 * remember(codes) after each scan; pick(codes) -> { allowed, refused }.
 */
function createExposedGuard() {
  let last = new Set();
  return {
    remember: (codes) => { last = new Set(codes || []); },
    pick: (codes) => {
      const list = Array.isArray(codes) ? codes.map(String) : [];
      return { allowed: list.filter(c => last.has(c)), refused: list.filter(c => !last.has(c)) };
    },
  };
}

module.exports = { scanOldOutputs, listPdfs, createExposedGuard };
