'use strict';
// Watches an inbox folder tree so that dropping a PDF into Finder is enough to get it
// into the app. Files are only moved to Done once the app has actually finished with them.
const fs = require('fs');
const path = require('path');

const STABLE_MS = 600;     // a file must stop changing size for this long before it is read
const POLL_MS = 4000;      // safety net in case an fs event is missed

const README = `Stamp'n'Ship - watched folders
==============================

Put files in here and the app picks them up on its own. It does not have to be
in the foreground; anything dropped while it is closed is collected at next launch.

  1 - Stamps to import/
      La Poste stamp sheets (the Etiquette_Mtel_*.pdf you print from laposte.fr),
      or individual stamp PDFs. The app reads every stamp and its SD number and
      asks you to confirm the postage type. Nothing enters inventory until you
      press Import.

  2 - Envelopes to stamp/
      Cardmarket envelope PDFs. These are queued in New shipment automatically
      and matched to a stamp from your inventory.

  Done/
      Files are moved here once the app has finished with them, so the two inbox
      folders always show only what is still outstanding. Nothing is ever deleted.

You can put a file in the wrong folder — the app looks at the contents, not the
folder, and routes it correctly either way.
`;

function ensureTree(root) {
  const dirs = {
    root,
    stampsIn: path.join(root, '1 - Stamps to import'),
    envelopesIn: path.join(root, '2 - Envelopes to stamp'),
    stampsDone: path.join(root, 'Done', 'Stamps imported'),
    envelopesDone: path.join(root, 'Done', 'Envelopes stamped'),
  };
  for (const d of [dirs.stampsIn, dirs.envelopesIn, dirs.stampsDone, dirs.envelopesDone]) {
    fs.mkdirSync(d, { recursive: true });
  }
  try { fs.writeFileSync(path.join(root, 'READ ME.txt'), README); } catch {}
  return dirs;
}

const isPdf = (f) => /\.pdf$/i.test(f) && !path.basename(f).startsWith('.');

function listInbox(dirs) {
  const out = [];
  for (const d of [dirs.stampsIn, dirs.envelopesIn]) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      const p = path.join(d, n);
      try { if (isPdf(n) && fs.statSync(p).isFile()) out.push(p); } catch {}
    }
  }
  return out;
}

function waitUntilStable(p) {
  return new Promise(resolve => {
    let last = -1;
    const tick = () => {
      let st;
      try { st = fs.statSync(p); } catch { return resolve(false); }
      if (st.size > 0 && st.size === last) return resolve(true);
      last = st.size;
      setTimeout(tick, STABLE_MS);
    };
    tick();
  });
}

let watchers = [];
let timer = null;
const seen = new Map();          // path -> "size:mtime" already handed to the renderer
let pending = new Set();
let flushTimer = null;

function start(dirs, onFiles) {
  stop();

  const scan = async () => {
    const found = listInbox(dirs);
    if (process.env.SS_WATCH_DEBUG) console.log('[watch:scan]', found.length, 'file(s)', found.map(f => require('path').basename(f)).join(','));
    for (const p of found) {
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      const sig = `${st.size}:${st.mtimeMs}`;
      if (seen.get(p) === sig) continue;
      seen.set(p, sig);
      pending.add(p);
    }
    if (!pending.size) return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(async () => {
      const batch = [...pending]; pending.clear();
      const ready = [];
      for (const p of batch) if (await waitUntilStable(p)) ready.push(p);
      if (process.env.SS_WATCH_DEBUG) console.log('[watch:flush]', batch.length, '->', ready.length, 'ready');
      if (ready.length) onFiles(ready);
    }, 250);
  };

  for (const d of [dirs.stampsIn, dirs.envelopesIn]) {
    try { watchers.push(fs.watch(d, () => scan())); } catch {}
  }
  timer = setInterval(scan, POLL_MS);
  scan();
}

function stop() {
  for (const w of watchers) { try { w.close(); } catch {} }
  watchers = [];
  if (timer) clearInterval(timer);
  timer = null;
}

/**
 * True when file is inside dir. path.relative instead of a string prefix, and case-insensitive
 * on Windows (audit W2): a drive letter or folder in another case (from a drop vs the saved
 * setting) must still count, or the file stays in the inbox and is queued again next launch.
 */
function isInside(dir, file, platform = process.platform) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const norm = (p) => (platform === 'win32' ? P.resolve(p).toLowerCase() : P.resolve(p));
  const rel = P.relative(norm(dir), norm(file));
  return !!rel && !rel.startsWith('..') && !P.isAbsolute(rel);
}

/** Move a processed file into the matching Done folder. No-op if it is not in an inbox. */
function moveToDone(dirs, filePath, kind) {
  const src = path.resolve(filePath);
  const inbox = kind === 'stamps' ? dirs.stampsIn : dirs.envelopesIn;
  const other = kind === 'stamps' ? dirs.envelopesIn : dirs.stampsIn;
  const from = [inbox, other].find(d => isInside(d, src));
  if (!from) return null;                                   // file lives elsewhere, leave it alone
  const destDir = kind === 'stamps' ? dirs.stampsDone : dirs.envelopesDone;
  let dest = path.join(destDir, path.basename(src));
  let n = 1;
  while (fs.existsSync(dest)) {
    const e = path.extname(src), b = path.basename(src, e);
    dest = path.join(destDir, `${b} (${++n})${e}`);
  }
  try { fs.renameSync(src, dest); } catch { try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch { return null; } }
  seen.delete(src);
  return dest;
}

/** Forget a path so a re-dropped file is picked up again. */
const forget = (p) => seen.delete(path.resolve(p));

module.exports = { ensureTree, start, stop, moveToDone, listInbox, forget, isInside };
