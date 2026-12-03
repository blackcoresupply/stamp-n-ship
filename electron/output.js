'use strict';
// Writing files into the output folder. Shared by both ways of making an envelope, so a
// stamped PDF is only ever written one way: stage -> commit shipment -> finalise (or discard).
//
// A staged (printable, not yet recorded) PDF never sits in the output folder: it is written
// to the app's own data/staging/ folder with a small note of where it is going. At startup
// recoverStaged() runs before stranded reservations are released: a staged file whose
// shipment was committed is moved into place (never lost), any other is deleted, so a crash
// between stage and commit can never leave a printable stamp behind while the stamp goes back
// into stock.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PARTIAL = '.partial';
const NOTE = '.json';
const safeName = (f) => String(f).replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').slice(0, 180);

/** A path in dir that does not exist yet: name.pdf, name (2).pdf, ... */
function freshIn(dir, filename) {
  fs.mkdirSync(dir, { recursive: true });
  const safe = safeName(filename);
  const ext = path.extname(safe), base = path.basename(safe, ext);
  let out = path.join(dir, safe), n = 1;
  while (fs.existsSync(out)) out = path.join(dir, `${base} (${++n})${ext}`);
  return out;
}

/** Move a file, also across drives (rename fails with EXDEV there). Never overwrites. */
function moveInto(src, dest, rename = fs.renameSync) {
  const target = fs.existsSync(dest) ? freshIn(path.dirname(dest), path.basename(dest)) : dest;
  try {
    rename(src, target);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL);
    fs.unlinkSync(src);
  }
  return target;
}

const inside = (dir, p) => {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * getDir: the current output folder (it can change in Settings).
 * getStagingDir: the app's own staging folder (data/staging).
 */
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const RETRIES = 5, RETRY_MS = 300;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function createOutput(getDir, getStagingDir, { rename = fs.renameSync } = {}) {
  const freshPath = (filename) => freshIn(getDir(), filename);
  // Files staged in this session and where each is going (audit S1): finalize and discard act
  // only on these, and the destination is the one recorded here, never one passed in.
  const issued = new Map();

  /** Plain write, for the merged batch file and CSV. Never overwrites. */
  function write(filename, bytes) {
    const out = freshPath(filename);
    fs.writeFileSync(out, Buffer.from(bytes));
    return out;
  }

  /** Write a stamped PDF into the staging folder, with a note of its destination. */
  function stage(filename, bytes) {
    const final = freshPath(filename);
    const dir = getStagingDir();
    fs.mkdirSync(dir, { recursive: true });
    const id = crypto.randomUUID();
    const tmp = path.join(dir, id + PARTIAL);
    fs.writeFileSync(path.join(dir, id + NOTE), JSON.stringify({ final, at: new Date().toISOString() }));
    fs.writeFileSync(tmp, Buffer.from(bytes));
    issued.set(tmp, final);
    return { tmp, final };
  }

  const isStaged = (tmp) => typeof tmp === 'string' && tmp.endsWith(PARTIAL) && inside(getStagingDir(), tmp);
  const noteOf = (tmp) => tmp.slice(0, -PARTIAL.length) + NOTE;

  /** After the shipment is committed: move the staged file into place. Returns its path. */
  function finalize(tmp) {
    if (!isStaged(tmp) || !issued.has(tmp)) throw new Error('not a staged file');
    const dest = moveInto(tmp, issued.get(tmp), rename);
    issued.delete(tmp);
    fs.rmSync(noteOf(tmp), { force: true });
    return dest;
  }

  /**
   * After the shipment is committed, the file must never be lost (audit H6): the rename is
   * retried while the file is briefly locked (an antivirus scan or an open viewer, mostly on
   * Windows). If it still fails, the file stays in the staging folder with its note, and the
   * next launch moves it into place (recoverStaged). Returns { path, kept }.
   */
  async function finalizeKeeping(tmp, final) {
    for (let i = 0; ; i++) {
      try { return { path: finalize(tmp), kept: false }; }
      catch (e) {
        if (!RETRY_CODES.has(e.code) || i >= RETRIES - 1) {
          console.error(`[output] could not move ${tmp} into place, kept for the next launch:`, e.message);
          return { path: tmp, kept: true };
        }
        await sleep(RETRY_MS);
      }
    }
  }

  /** The commit failed: delete the staged file so no printable stamp is left on disk. */
  function discard(tmp) {
    if (!isStaged(tmp) || !issued.has(tmp)) return false;
    issued.delete(tmp);
    fs.rmSync(tmp, { force: true });
    fs.rmSync(noteOf(tmp), { force: true });
    return true;
  }

  return { freshPath, write, stage, finalize, finalizeKeeping, discard };
}

/**
 * Startup clean-up, BEFORE stranded reservations are released.
 * - data/staging: each staged file whose destination belongs to a committed shipment
 *   (isCommitted(final)) is moved into place; everything else there is deleted.
 * - output folders: hidden `.<name>.<pid>.partial` files left by v0.2/v0.3 staging get the
 *   same treatment.
 * isCommitted(path) tells whether a shipment's output_pdf is that path.
 * onMoved(recorded, dest) is called when a recovered file landed somewhere other than the
 * path its shipment records.
 * Returns { recovered: [paths], deleted: n }.
 */
function recoverStaged({ stagingDir, outputDirs, isCommitted, onMoved = () => {} }) {
  const report = { recovered: [], deleted: 0 };
  // A staged file belongs to a recorded shipment when the shipment points at its intended
  // place, or (a rename that failed after the commit, audit N6) at the staged file itself.
  const settle = (file, final) => {
    const recorded = final && isCommitted(final) && !fs.existsSync(final) ? final
      : isCommitted(file) ? file : null;
    if (recorded) {
      // Its intended folder may not exist on this computer (a data folder from another Mac):
      // then it goes to the first output folder that does, and the shipment is pointed there.
      const here = (outputDirs || []).find(d => d && fs.existsSync(d)) || path.dirname(file);
      const target = final && fs.existsSync(path.dirname(final)) ? final
        : path.join(here, final ? path.basename(final) : 'recovered-envelope.pdf');
      const dest = moveInto(file, target);
      if (dest !== recorded) onMoved(recorded, dest);
      report.recovered.push(dest);
    } else {
      fs.rmSync(file, { force: true });
      report.deleted++;
    }
  };

  if (stagingDir && fs.existsSync(stagingDir)) {
    for (const name of fs.readdirSync(stagingDir)) {
      const file = path.join(stagingDir, name);
      if (!name.endsWith(PARTIAL)) {
        if (!name.endsWith(NOTE) || !fs.existsSync(file.slice(0, -NOTE.length) + PARTIAL)) {
          fs.rmSync(file, { force: true, recursive: true });
        }
        continue;
      }
      let final = null;
      try { final = JSON.parse(fs.readFileSync(file.slice(0, -PARTIAL.length) + NOTE, 'utf8')).final; } catch { final = null; }
      settle(file, final);
      fs.rmSync(file.slice(0, -PARTIAL.length) + NOTE, { force: true });
    }
  }

  const OLD = /^\.(.+)\.\d+\.partial$/;   // .<name>.<pid>.partial next to its destination
  for (const dir of new Set((outputDirs || []).filter(Boolean))) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const m = name.match(OLD);
      if (m) settle(path.join(dir, name), path.join(dir, m[1]));
    }
  }
  return report;
}

module.exports = { createOutput, recoverStaged, safeName };
