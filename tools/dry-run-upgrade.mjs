// Rehearse the first v0.3 launch on a COPY of a real data folder, without touching anything real.
//   node tools/electron-node.mjs tools/dry-run-upgrade.mjs <copy of a ShipAndStamp or StampNShip folder>
// The folder given (the app's own folder, holding data/) is copied again into a fresh temporary
// folder; everything happens there and that folder is deleted at the end. Before v0.3 starts,
// the copy's settings are pointed at temporary output and watched folders, so the start-up
// clean-up and the used-codes copies cannot reach the real ones; it first reports whether the
// real output and watched folders can be used on this computer (read-only: it creates nothing),
// since v0.3 moves a folder from another Mac to this one's default. It runs the migration (for a
// Ship & Stamp folder), the v0.3 start-up (schema, ledger backfill, staged-file recovery), the
// crop check of every stored stamp, and reports counts only: no names, addresses or codes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkPendingCrops } from './cropcheck-node.mjs';

const require = createRequire(import.meta.url);
const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'data'))) {
  console.error('usage: node tools/electron-node.mjs tools/dry-run-upgrade.mjs <copy of the app folder that holds data/>');
  process.exit(2);
}
const legacyDb = fs.existsSync(path.join(src, 'data', 'shipandstamp.db'));
const currentDb = fs.existsSync(path.join(src, 'data', 'stampnship.db'));
if (!legacyDb && !currentDb) { console.error('No shipandstamp.db or stampnship.db in data/.'); process.exit(2); }

const Database = require('better-sqlite3');
const db = require('../electron/db.js');
const legacy = require('../electron/legacy.js');
const { folderUsable } = require('../electron/folders.js');
const { SD_CODE_SOURCE } = db;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-dryrun-'));
const say = (k, v) => console.log(`${k.padEnd(52)} ${typeof v === 'object' ? JSON.stringify(v) : v}`);
const warnings = [];
const realFolders = [];

function counts(file) {
  const d = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const by = Object.fromEntries(d.prepare('SELECT status, COUNT(*) n FROM stamps GROUP BY status').all().map(r => [r.status, r.n]));
    const cols = d.prepare('PRAGMA table_info(shipments)').all().map(c => c.name);
    return {
      stamps: by,
      shipments: d.prepare('SELECT COUNT(*) n FROM shipments').get().n,
      cancelled: cols.includes('status') ? d.prepare("SELECT COUNT(*) n FROM shipments WHERE status='cancelled'").get().n : 0,
      sheets: d.prepare('SELECT COUNT(*) n FROM sheets').get().n,
      codesNotInV03Format: d.prepare('SELECT code FROM stamps').all().filter(r => !new RegExp(SD_CODE_SOURCE).test(r.code || '')).length,
    };
  } finally { d.close(); }
}

try {
  const appData = path.join(TMP, 'appData');
  const name = legacyDb ? legacy.LEGACY_DIR : 'StampNShip';
  const copy = path.join(appData, name);
  fs.cpSync(src, copy, { recursive: true });
  const outDir = path.join(TMP, 'Output'), watchDir = path.join(TMP, 'Downloads', "Stamp'n'Ship");

  // Point the copy at temporary folders before anything opens it the v0.3 way.
  const dbCopy = path.join(copy, 'data', legacyDb ? legacy.LEGACY_DB : 'stampnship.db');
  {
    const d = new Database(dbCopy);
    // The real settings first: a folder from another Mac (another user name) is moved to this
    // computer's default at start-up. Read-only check; no paths printed (they hold user names).
    const real = Object.fromEntries(d.prepare("SELECT key, value FROM settings WHERE key IN ('output_dir','watch_dir')").all().map(r => [r.key, r.value]));
    for (const [key, label] of [['output_dir', 'output folder'], ['watch_dir', 'watched folder']]) {
      const usable = !real[key] || folderUsable(real[key], { create: false });
      realFolders.push(`real ${label}: ${!real[key] ? 'not set (default used)' : usable ? 'usable on this computer' : 'NOT usable on this computer'}`);
      if (!usable) warnings.push(`${label} not usable on this Mac: v0.3 moves it to this computer's default at start-up`);
    }
    const put = d.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    put.run('output_dir', outDir); put.run('watch_dir', watchDir);
    for (const r of d.prepare('SELECT id, stored_path FROM sheets').all()) {
      const local = path.join(copy, 'data', 'sheets', path.basename(r.stored_path || ''));
      if (fs.existsSync(local)) d.prepare('UPDATE sheets SET stored_path=? WHERE id=?').run(local, r.id);
    }
    d.close();
  }
  console.log(`\nDry run on a copy of ${legacyDb ? 'a Ship & Stamp (pre-rename)' : 'a Stamp\'n\'Ship v0.2'} folder (temporary, deleted at the end)\n`);
  for (const line of realFolders) say(line.split(': ')[0], line.split(': ')[1]);
  const before = counts(dbCopy);
  say('before: stamps by status', before.stamps);
  say('before: shipments (cancelled)', `${before.shipments} (${before.cancelled})`);
  say('before: sheets', before.sheets);
  if (before.codesNotInV03Format) warnings.push(`${before.codesNotInV03Format} stored stamp code(s) do not match the v0.3 SD format`);

  let userData = copy;
  if (legacyDb) {
    userData = path.join(appData, 'StampNShip');
    const m = legacy.migrateDataDir({ appData, layout: db.layout(userData) });
    say('migration', m ? { stamps: m.stamps, shipments: m.shipments, sheets: m.sheets, repointed: m.repointed, refused: !!m.refused } : 'nothing to do');
    if (m && m.refused) warnings.push('migration refused: the copy already has the "copied" marker');
  }

  const t0 = Date.now();
  db.init(userData);
  say('v0.3 start-up time', `${Date.now() - t0} ms`);
  const rec = db.lastRecovery();
  say('staged envelopes: put in place / deleted', `${rec.recovered.length} / ${rec.deleted}`);
  const ledgerLines = fs.readFileSync(db.getPaths().usedLedger, 'utf8').split('\n').filter(Boolean).length;
  say('used-codes record: lines written', ledgerLines);
  const sum = () => db.stampSummary().reduce((a, r) => {
    for (const k of ['available', 'unchecked', 'refused', 'reserved', 'used', 'voided', 'old']) a[k] = (a[k] || 0) + (r[k] || 0);
    return a;
  }, {});
  say('after start-up, before the crop check', sum());
  const s = db.getSettings();
  say('stamp scale / size notice due', `${s.stamp_scale_pct}% / ${s.stamp_scale_pct !== '100' && s.scale_notice_ack_pct !== s.stamp_scale_pct ? 'yes, once' : 'no'}`);
  say('return addresses after the upgrade', db.listAddresses().map(a => ({ street: !!a.line1, city: !!a.city })));
  if (db.listAddresses().some(a => !a.line1 || !a.city)) warnings.push('a return address needs its street and city before mode B can use it');

  const t1 = Date.now();
  const cc = await checkPendingCrops(db);
  say('crop check: checked / refused', `${cc.checked} / ${cc.failed} in ${Date.now() - t1} ms`);
  if (cc.failed) {
    const reasons = db.raw().prepare("SELECT crop_note, COUNT(*) n FROM stamps WHERE crop_verified=0 GROUP BY crop_note").all();
    for (const r of reasons) warnings.push(`${r.n} stamp(s) refused: ${String(r.crop_note).replace(/\/[^ ]+/g, '<path>').slice(0, 140)}`);
  }
  const after = sum();
  say('after the crop check', after);
  // Only the used-codes record counts here (db.knownCode would also match every stamp in the
  // database, which is how a first version of this report flagged all unused stamps).
  const usedListed = db.raw().prepare("SELECT code FROM stamps WHERE status IN ('available','reserved')").all().filter(r => db.inLedger(r.code)).length;
  say('unused stamps whose code is also in the used-codes record', usedListed);
  if (after.old) warnings.push(`${after.old} unused stamp(s) are over 6 months old (by purchase or import date)`);
  if (usedListed) warnings.push('some unused stamps are also listed as printed: they should have been voided');
  db.close();
  console.log(warnings.length ? `\nWarnings:\n- ${warnings.join('\n- ')}` : '\nNo warnings.');
} finally {
  try { db.close(); } catch { /* already closed */ }
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\nTemporary folder deleted: ${!fs.existsSync(TMP)}`);
}
