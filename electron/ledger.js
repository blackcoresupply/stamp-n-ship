'use strict';
// Append-only record of every SD code ever printed (audit H1, N5, N7). The database can be
// replaced by an older backup, or the whole data folder deleted; this record is not, so a stamp
// printed once can never come back as unused: at start-up, on restore and on import, any stamp
// whose code is here and is not recorded as used is voided.
//
// It is kept in more than one place: data/used-codes.log (the primary, beside the database)
// and a hidden copy, .stampnship-used-codes.log, in the output folder and in the watched folder
// (where the original stamp sheets stay), so deleting the data folder does not lose it. All
// copies are read and merged at start-up, and each is brought up to date with the others.
//
// One line per stamp: <ISO time> TAB <SD code> TAB <stamp id> TAB <shipment id>. Each append
// to the primary is fsynced before the shipment is committed; the copies are best effort.
const fs = require('fs');
const path = require('path');

const VALID = /^[0-9A-Z]{11,20}$/;
const MIRROR_NAME = '.stampnship-used-codes.log';

const line = (e) => `${new Date().toISOString()}\t${e.code}\t${e.stampId ?? ''}\t${e.shipmentId ?? ''}\n`;

function readCodes(file) {
  const codes = new Set();
  try {
    for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
      const code = l.split('\t')[1];
      if (code && VALID.test(code)) codes.add(code);
    }
  } catch { /* missing or unreadable: no codes from this copy */ }
  return codes;
}

function appendSynced(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'a');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

/**
 * primary: data/used-codes.log. mirrorDirs(): folders that should hold a hidden copy (read
 * each time, so a changed output or watched folder gets one too).
 */
function openLedger(primary, mirrorDirs = () => []) {
  let codes = new Set();
  const mirrors = () => [...new Set((mirrorDirs() || []).filter(Boolean).map(d => path.join(d, MIRROR_NAME)))];

  /** Read every copy, merge, and write to each copy the codes it is missing. */
  function load() {
    const files = [primary, ...mirrors()];
    const per = files.map(readCodes);
    codes = new Set(per.flatMap(s => [...s]));
    files.forEach((f, i) => {
      const missing = [...codes].filter(c => !per[i].has(c));
      if (!missing.length) return;
      try { appendSynced(f, missing.map(c => line({ code: c })).join('')); }
      catch (e) {
        if (f === primary) throw e;
        console.warn(`[ledger] could not update the copy in ${path.dirname(f)}: ${e.message}`);
      }
    });
    return codes;
  }

  /** Append entries [{ code, stampId, shipmentId }]. Throws if the primary cannot be written. */
  function append(entries) {
    const ok = entries.filter(e => e && e.code && VALID.test(e.code));
    if (!ok.length) return 0;
    const text = ok.map(line).join('');
    appendSynced(primary, text);
    for (const m of mirrors()) {
      try { appendSynced(m, text); }
      catch (e) { console.warn(`[ledger] could not update the copy in ${path.dirname(m)}: ${e.message}`); }
    }
    for (const e of ok) codes.add(e.code);
    return ok.length;
  }

  const has = (code) => !!code && codes.has(code);
  const all = () => [...codes];

  return { file: primary, mirrors, load, append, has, all };
}

module.exports = { openLedger, MIRROR_NAME };
