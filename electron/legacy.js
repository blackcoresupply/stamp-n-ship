'use strict';
// One-time migration from the app's previous name, "Ship & Stamp".
//
// The old app kept its data in <appData>/ShipAndStamp/data/shipandstamp.db. The renamed app
// uses <appData>/StampNShip/data/stampnship.db. On first launch after the rename, the old
// data is COPIED across (never moved, never deleted) so an existing install keeps its
// inventory and shipment history, and the old folder stays intact as a fallback.
const fs = require('fs');
const path = require('path');

const LEGACY_DIR = 'ShipAndStamp';
const LEGACY_DB = 'shipandstamp.db';
const LEGACY_WATCH = 'Ship & Stamp';
const WATCH_NAME = "Stamp'n'Ship";

const isDbFile = (n) => /\.db(-wal|-shm|-journal)?$/i.test(n);

// Written in the old folder by a completed copy. While it is there the copy never runs again:
// the old database is never changed, so it still lists as available every stamp used in
// Stamp'n'Ship since, and copying it again would put them back in stock (audit C3).
const MARKER = 'COPIED-TO-STAMPNSHIP.json';
const OLD_NOTE = 'MOVED TO StampNShip.txt';   // left by v0.2/v0.3 copies: counts as a marker

/** When the old data was already copied: { copiedAt } or null. */
function alreadyCopied(appData) {
  const dir = path.join(appData, LEGACY_DIR);
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
    return { copiedAt: m.copiedAt || null };
  } catch { /* no marker, or unreadable: try the old note */ }
  const note = path.join(dir, OLD_NOTE);
  if (!fs.existsSync(note)) return null;
  const m = fs.readFileSync(note, 'utf8').match(/on (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/);
  return { copiedAt: m ? m[1] : null };
}

/**
 * Copy the legacy data folder into the new one, once per machine, if the new database does
 * not exist yet. `layout` is db.layout(newUserData). Returns a report, null when there was
 * nothing to do, or { refused: true, copiedAt, message } when the copy was already made once.
 */
function migrateDataDir({ appData, layout }) {
  const legacyData = path.join(appData, LEGACY_DIR, 'data');
  const legacyDb = path.join(legacyData, LEGACY_DB);
  if (fs.existsSync(layout.dbFile) || !fs.existsSync(legacyDb)) return null;
  const done = alreadyCopied(appData);
  if (done) {
    const when = done.copiedAt ? ` on ${done.copiedAt.slice(0, 10)}` : '';
    return { refused: true, copiedAt: done.copiedAt,
      message: `Your Ship & Stamp data was already copied to Stamp'n'Ship${when}, so it is not copied again: `
        + 'stamps used since then would come back as unused. If you still have a Stamp\'n\'Ship backup, '
        + 'restore it (Settings > Backups). Backups are kept in the data folder, so if that folder was '
        + 'deleted they went with it, and the app starts with an empty inventory: import your stamp sheets '
        + 'again. Stamps already printed stay used, because the app keeps a record of them outside the data folder.' };
  }

  fs.mkdirSync(layout.data, { recursive: true });
  // Everything except the database files (sheets/, output/, anything else) is copied as is.
  fs.cpSync(legacyData, layout.data, {
    recursive: true, errorOnExist: false, force: false,
    filter: (src) => !isDbFile(path.basename(src)),
  });

  // The database itself is copied with VACUUM INTO, which gives one consistent file even if
  // the old WAL was never checkpointed. Written to a temp name first so a failure part way
  // never leaves a half-written stampnship.db that would block a retry.
  const Database = require('better-sqlite3');
  const tmp = layout.dbFile + '.migrating';
  try { fs.rmSync(tmp, { force: true }); } catch {}
  // Read-only, so closing it never checkpoints the WAL into the old file: the old install
  // stays byte-for-byte as it was.
  const old = new Database(legacyDb, { fileMustExist: true, readonly: true });
  try { old.prepare('VACUUM INTO ?').run(tmp); } finally { old.close(); }
  // The marker goes down before the new database appears, so a copy can never exist without
  // it. If the marker cannot be written, nothing is copied (the error stops the launch).
  const marker = path.join(appData, LEGACY_DIR, MARKER);
  fs.writeFileSync(marker, JSON.stringify({ copiedAt: new Date().toISOString(), to: layout.data }, null, 2));
  try { fs.renameSync(tmp, layout.dbFile); }
  catch (e) { fs.rmSync(marker, { force: true }); throw e; }

  // Point stored sheet paths at the copies in the new folder.
  const neu = new Database(layout.dbFile);
  let repointed = 0, counts = {};
  try {
    const rows = neu.prepare('SELECT id, stored_path FROM sheets').all();
    const up = neu.prepare('UPDATE sheets SET stored_path=? WHERE id=?');
    neu.transaction(() => {
      for (const r of rows) {
        const local = path.join(layout.sheets, path.basename(r.stored_path || ''));
        if (r.stored_path !== local && fs.existsSync(local)) { up.run(local, r.id); repointed++; }
      }
    })();
    counts = {
      stamps: neu.prepare('SELECT COUNT(*) c FROM stamps').get().c,
      shipments: neu.prepare('SELECT COUNT(*) c FROM shipments').get().c,
      sheets: rows.length,
    };
  } finally { neu.close(); }

  const note = [
    "This data was copied to the renamed app, Stamp'n'Ship, on " + new Date().toISOString() + '.',
    'New location: ' + layout.data,
    '',
    "Stamp'n'Ship no longer reads or writes this folder and will not copy it again.",
    'Do not open Ship & Stamp any more: its inventory is out of date and would offer stamps',
    "you have since used in Stamp'n'Ship. Once you are happy everything came across, you can",
    'archive or delete this folder.',
  ].join('\n');
  try { fs.writeFileSync(path.join(appData, LEGACY_DIR, OLD_NOTE), note); } catch {}

  return { from: legacyData, to: layout.data, repointed, ...counts };
}

/**
 * If the watched inbox is still the untouched old default (~/Downloads/Ship & Stamp), rename
 * it to ~/Downloads/Stamp'n'Ship. A rename keeps every file in place. Returns the folder to
 * use: the new one on success, otherwise whatever was configured.
 */
function migrateWatchDir({ home, current }) {
  const oldDefault = path.join(home, 'Downloads', LEGACY_WATCH);
  const newDefault = path.join(home, 'Downloads', WATCH_NAME);
  if (!current) return newDefault;
  if (path.resolve(current) !== path.resolve(oldDefault)) return current;   // user chose it
  if (!fs.existsSync(oldDefault)) return newDefault;
  if (fs.existsSync(newDefault)) return current;                            // never merge
  try { fs.renameSync(oldDefault, newDefault); return newDefault; }
  catch { return current; }
}

module.exports = { migrateDataDir, migrateWatchDir, alreadyCopied, LEGACY_DIR, LEGACY_DB, LEGACY_WATCH, WATCH_NAME, MARKER };
