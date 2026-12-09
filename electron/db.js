'use strict';
const fs = require('fs');
const path = require('path');
const { PRODUCTS } = require('./postage');

let db = null;
let paths = null;

const DEFAULT_SETTINGS = {
  // Your own return address as printed on marketplace envelopes. Used to tell the sender
  // block from the recipient block. Set these in Settings on first run.
  sender_name: '',
  sender_postcode: '',
  // Default placement: top-right corner, stamp at its own size (100%). Only seeds new
  // installs: INSERT OR IGNORE keeps a scale a user already saved.
  stamp_scale_pct: '100',
  // The scale the user last confirmed in the "changing a stamp's size" notice. Empty on
  // upgrade, so an install that kept 146% sees the notice once (docs/IPC.md).
  scale_notice_ack_pct: '',
  anchor: 'top-right',
  margin_right_mm: '2.0',
  margin_top_mm: '1.3',
  multi_gap_mm: '3.0',
  safe_padding_mm: '2.0',
  default_domestic_product: 'FR-LVS-20',
  default_international_product: 'INT-LS-20',
  open_pdf_after_generate: '1',
  output_dir: '',
  low_stock_threshold: '5',
  // Combining several stamps to reach a price when the wanted one is out of stock.
  // Off by default: whether La Poste accepts combined online stamps is not verified.
  allow_combinations: '0',
  max_stamps: '3',
  watch_dir: '',
  watch_enabled: '1',
  // Which terms version the user accepted, and when (ISO time). Empty until accepted.
  terms_accepted_version: '',
  terms_accepted_at: '',
  // Envelope design (electron/design.js): the logo shows once a file is added; fonts default to Helvetica.
  logo_enabled: '1',
  logo_size: 'medium',
  print_order_number: '1',
  font_sender: 'Helvetica',
  font_recipient: 'Helvetica',
  // Tray and paper type last used on each printer, as JSON { "<printer>": { tray, type } } (electron/printmedia.js).
  printer_media: '{}',
  // Set once the address book has been seeded from sender_name / sender_postcode.
  return_addresses_seeded: '0',
  // Update checks (v0.4): '' not asked yet, '1' daily checks allowed, '0' declined. State: JSON
  // { lastChecked, lastAttempt, feed, error } (electron/updates.js).
  update_consent: '',
  update_state: '',
};

const DB_NAME = 'stampnship.db';
const BACKUPS_KEPT = 30;

/** Where everything lives under the per-user app data folder. */
function layout(userDataDir) {
  return {
    root: userDataDir,
    data: path.join(userDataDir, 'data'),
    sheets: path.join(userDataDir, 'data', 'sheets'),
    output: path.join(userDataDir, 'data', 'output'),
    staging: path.join(userDataDir, 'data', 'staging'),
    usedLedger: path.join(userDataDir, 'data', 'used-codes.log'),
    // Append-only list of printed SD numbers (audit N42): kept outside the database, so restoring
    // a backup does not forget prints made after it.
    printedLog: path.join(userDataDir, 'data', 'printed-codes.log'),
    backups: path.join(userDataDir, 'data', 'backups'),
    dbFile: path.join(userDataDir, 'data', DB_NAME),
  };
}

function init(userDataDir) {
  const Database = require('better-sqlite3');
  paths = layout(userDataDir);
  for (const d of [paths.data, paths.sheets, paths.output, paths.backups, paths.staging]) fs.mkdirSync(d, { recursive: true });

  db = new Database(paths.dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate();
  addColumns();
  seed();
  seedReturnAddress();
  // Order matters: a printable staged file must be gone (or recorded) before its stamp can
  // go back into stock (audit C2).
  lastRecovery = recoverStagedFiles();
  loadPrintedLog();
  ledger = openLedger(paths.usedLedger, () => { const s = getSettings(); return [s.output_dir, s.watch_dir]; });
  ledger.load();
  backfillLedger();
  lastLedgerVoided = applyLedger();
  releaseOrphanReservations();
  return paths;
}

/* ---------------- used-codes ledger (audit H1) ---------------- */
const { openLedger } = require('./ledger');
let ledger = null;
let lastLedgerVoided = 0;
const USED_BEFORE_RESTORE = 'Printed before a backup was restored: this stamp was already used.';

/**
 * Record in the ledger every stamp the database already has as printed (audit N5): stamps used
 * before v0.3 had no ledger, so without this a v0.2 backup restored later would revive them.
 * The first v0.3 launch records them all; later launches find nothing to add.
 */
function backfillLedger() {
  const rows = db.prepare(
    `SELECT s.code, s.id, s.shipment_id FROM stamps s
     WHERE s.code IS NOT NULL AND s.code <> ''
       AND (s.status = 'used' OR EXISTS (SELECT 1 FROM shipment_stamps ss WHERE ss.stamp_id = s.id))`).all();
  const missing = rows.filter(r => !ledger.has(r.code));
  if (missing.length) {
    ledger.append(missing.map(r => ({ code: r.code, stampId: r.id, shipmentId: r.shipment_id })));
    console.log(`[ledger] recorded ${missing.length} stamp(s) already printed before the ledger existed`);
  }
  return missing.length;
}

/** Void every stamp the ledger says was printed but the database does not have as used. */
function applyLedger(codes = ledger.all()) {
  if (!codes.length) return 0;
  const up = db.prepare(
    `UPDATE stamps SET status='void', void_reason=?, reserved_at=NULL, used_at=COALESCE(used_at, ?)
     WHERE code=? AND status IN ('available','reserved')`);
  const now = new Date().toISOString();
  let n = 0;
  db.transaction(() => { for (const c of codes) n += up.run(USED_BEFORE_RESTORE, now, c).changes; })();
  if (n) console.log(`[ledger] voided ${n} stamp(s) printed before a restored backup`);
  return n;
}

let lastRecovery = { recovered: [], deleted: 0 };

/** Settle staged envelope PDFs left by a crash: see electron/output.js recoverStaged. */
function recoverStagedFiles() {
  const { recoverStaged } = require('./output');
  const committed = db.prepare('SELECT 1 FROM shipments WHERE output_pdf = ? LIMIT 1');
  const r = recoverStaged({
    stagingDir: paths.staging,
    outputDirs: [getSettings().output_dir, paths.output],
    isCommitted: (p) => !!committed.get(p),
    onMoved: (final, dest) => db.prepare('UPDATE shipments SET output_pdf = ? WHERE output_pdf = ?').run(dest, final),
  });
  if (r.recovered.length || r.deleted) {
    console.log(`[output] staged files: ${r.recovered.length} recorded envelope(s) put in place, ${r.deleted} unrecorded deleted`);
  }
  return r;
}

function migrate() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    scope TEXT NOT NULL,
    tracked INTEGER NOT NULL,
    weight_g INTEGER NOT NULL,
    price_cents INTEGER NOT NULL,
    printable INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS sheets (
    id INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    sha256 TEXT NOT NULL UNIQUE,
    page_count INTEGER NOT NULL,
    layout TEXT,
    supplier TEXT,
    purchase_date TEXT,
    notes TEXT,
    imported_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shipments (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    marketplace TEXT,
    order_id TEXT,
    recipient_name TEXT,
    recipient_address TEXT,
    dest_country TEXT,
    dest_country_code TEXT,
    scope TEXT,
    tracked INTEGER,
    tracking_number TEXT,
    product_id TEXT,
    postage_cents INTEGER,
    source_pdf TEXT,
    source_page INTEGER,
    output_pdf TEXT,
    status TEXT NOT NULL DEFAULT 'printed',
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS stamps (
    id INTEGER PRIMARY KEY,
    sheet_id INTEGER NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    cell_index INTEGER NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    code TEXT,
    product_id TEXT REFERENCES products(id),
    country TEXT NOT NULL DEFAULT 'FR',
    cost_cents INTEGER,
    status TEXT NOT NULL DEFAULT 'available',
    shipment_id INTEGER REFERENCES shipments(id) ON DELETE SET NULL,
    reserved_at TEXT,
    used_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS ux_stamp_cell ON stamps(sheet_id, page_index, cell_index);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_stamp_code ON stamps(code) WHERE code IS NOT NULL AND code <> '';
  CREATE INDEX IF NOT EXISTS ix_stamp_pick ON stamps(status, product_id);
  CREATE INDEX IF NOT EXISTS ix_ship_order ON shipments(order_id);
  CREATE INDEX IF NOT EXISTS ix_ship_track ON shipments(tracking_number);
  CREATE INDEX IF NOT EXISTS ix_ship_created ON shipments(created_at);

  CREATE TABLE IF NOT EXISTS return_addresses (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL,
    name TEXT NOT NULL,
    line1 TEXT NOT NULL DEFAULT '',
    line2 TEXT NOT NULL DEFAULT '',
    postcode TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    country_code TEXT NOT NULL DEFAULT 'FR',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shipment_stamps (
    shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    stamp_id INTEGER NOT NULL REFERENCES stamps(id) ON DELETE CASCADE,
    PRIMARY KEY (shipment_id, stamp_id)
  );

  -- v0.4.1 (audit N35): every PDF main wrote (envelopes, merged print files), by path and hash.
  -- Only these, or a shipment's recorded output, can be printed from the app.
  CREATE TABLE IF NOT EXISTS output_files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    kind TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_output_files_path ON output_files(path);

  -- v0.4.1 (audit N36): what was printed, and the SD numbers on it. A second print of any of
  -- those stamps needs an explicit reprint, which is logged too.
  CREATE TABLE IF NOT EXISTS print_log (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    printer TEXT,
    copies INTEGER NOT NULL DEFAULT 1,
    reprint INTEGER NOT NULL DEFAULT 0,
    printed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE IF NOT EXISTS printed_codes (
    print_id INTEGER NOT NULL REFERENCES print_log(id) ON DELETE CASCADE,
    code TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_printed_codes_code ON printed_codes(code);
  CREATE INDEX IF NOT EXISTS idx_print_log_sha ON print_log(sha256);
  `);
}

/** Columns added after the first release. Additive only — never drops or rewrites data. */
function addColumns() {
  const have = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  const add = (table, col, decl) => {
    if (!have(table).includes(col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
      console.log(`[db] added ${table}.${col}`);
    }
  };
  add('shipments', 'arrived_at', 'TEXT');
  add('stamps', 'void_reason', 'TEXT');
  // v0.3.0: envelopes created in the app (mode B) record which return address and size.
  add('shipments', 'return_address_id', 'INTEGER');
  add('shipments', 'envelope_size', 'TEXT');
  // Crop check (audit N1): NULL = not checked yet, 1 = passed, 0 = refused. Only a stamp that
  // passed can be reserved; stamps imported before the check existed are checked once.
  add('stamps', 'crop_verified', 'INTEGER');
  add('stamps', 'crop_note', 'TEXT');
  // The return address as printed (audit K3): an address edited or deleted later must not
  // change what an old shipment shows.
  add('shipments', 'return_address_text', 'TEXT');
  // A print is logged before it is sent (audit N41): 'sending', then 'sent' or 'failed'.
  add('print_log', 'status', "TEXT NOT NULL DEFAULT 'sent'");
  add('print_log', 'error', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS ix_ship_arrived ON shipments(arrived_at)');
}

function seed() {
  const ins = db.prepare(
    `INSERT INTO products (id,label,scope,tracked,weight_g,price_cents,printable)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET label=excluded.label, price_cents=excluded.price_cents`);
  const tx = db.transaction(() => { for (const p of PRODUCTS) ins.run(...p); });
  tx();

  const put = db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)');
  const tx2 = db.transaction(() => {
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) put.run(k, v);
  });
  tx2();
}

/**
 * A stamp is reserved while a shipment is being prepared. If the app is killed
 * mid-queue, that reservation would otherwise strand the stamp forever, so any
 * reservation not attached to a shipment is released at startup.
 */
function releaseOrphanReservations() {
  const r = db.prepare(
    `UPDATE stamps SET status='available', reserved_at=NULL
     WHERE status='reserved' AND shipment_id IS NULL`).run();
  if (r.changes) console.log(`[db] released ${r.changes} stranded stamp reservation(s)`);
  return r.changes;
}

/* ---------------- settings ---------------- */
function getSettings() {
  const rows = db.prepare('SELECT key,value FROM settings').all();
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}
function setSettings(obj) {
  // Only plain settings are stored here. The address book has its own table, and the
  // settings IPC adds it to what it returns, so it may come back in a saved object.
  obj = Object.fromEntries(Object.entries(obj || {}).filter(([k, v]) =>
    k !== 'return_addresses' && (v === null || ['string', 'number', 'boolean'].includes(typeof v))));
  const up = db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.transaction(() => { for (const [k, v] of Object.entries(obj)) up.run(k, String(v)); })();
  // A new output or watched folder may hold a copy of the used-codes record (audit N10): read
  // it now, not at the next launch, and void anything it lists.
  if (ledger && ('output_dir' in obj || 'watch_dir' in obj)) { ledger.load(); applyLedger(); }
  return getSettings();
}

/* ---------------- return addresses ---------------- */

const ADDRESS_LIMITS = { label: 40, name: 60, line1: 60, line2: 60, postcode: 12, city: 50 };

/**
 * Check and tidy an address from the UI. Throws a plain sentence on bad input.
 * Returns a new object; the input is not changed.
 */
function cleanAddress(input) {
  const a = input || {};
  const str = (k) => String(a[k] ?? '').replace(/\s+/g, ' ').trim();
  const out = {
    label: str('label'), name: str('name'), line1: str('line1'), line2: str('line2'),
    postcode: str('postcode'), city: str('city'),
    country_code: (str('country_code') || 'FR').toUpperCase(),
  };
  if (!out.name) throw new Error('Enter the name for this return address.');
  if (!out.line1) throw new Error('Enter the street for this return address.');
  if (!out.postcode) throw new Error('Enter the postcode for this return address.');
  if (!out.city) throw new Error('Enter the city for this return address.');
  if (!/^[A-Z]{2}$/.test(out.country_code)) throw new Error('Country must be a two-letter code, for example FR.');
  if (out.country_code === 'FR' && !/^\d{5}$/.test(out.postcode)) throw new Error('A French postcode has five digits.');
  for (const [k, max] of Object.entries(ADDRESS_LIMITS)) {
    if (out[k].length > max) throw new Error(`${k === 'line1' || k === 'line2' ? 'Street line' : k[0].toUpperCase() + k.slice(1)} is too long (max ${max} characters).`);
  }
  if (!out.label) out.label = out.name;
  return out;
}

// `complete`: name, street, postcode and city are all there (an address seeded from v0.2 has only
// a name and postcode): mode B needs a complete one.
const listAddresses = () => db.prepare(
  `SELECT *, (name <> '' AND line1 <> '' AND postcode <> '' AND city <> '') AS complete
   FROM return_addresses ORDER BY is_default DESC, id`).all();
const getAddress = (id) => db.prepare('SELECT * FROM return_addresses WHERE id=?').get(id) || null;
const defaultAddress = () => db.prepare(
  'SELECT * FROM return_addresses ORDER BY is_default DESC, id LIMIT 1').get() || null;

/**
 * Keep the old single-address settings equal to the default address, so anything still
 * reading sender_name / sender_postcode sees the same thing as the address book.
 */
function mirrorDefault() {
  const d = defaultAddress();
  setSettings({ sender_name: d ? d.name : '', sender_postcode: d ? d.postcode : '' });
}

/** Insert (no id) or update (with id). The first address saved becomes the default. */
const saveAddress = (input) => db.transaction(() => {
  const a = cleanAddress(input);
  const id = input && input.id != null ? Number(input.id) : null;
  if (id != null) {
    const r = db.prepare(
      `UPDATE return_addresses SET label=@label, name=@name, line1=@line1, line2=@line2,
         postcode=@postcode, city=@city, country_code=@country_code WHERE id=@id`).run({ ...a, id });
    if (r.changes !== 1) throw new Error(`Return address ${id} not found.`);
  }
  const first = db.prepare('SELECT COUNT(*) c FROM return_addresses').get().c === 0;
  const newId = id != null ? id : db.prepare(
    `INSERT INTO return_addresses (label,name,line1,line2,postcode,city,country_code,is_default,created_at)
     VALUES (@label,@name,@line1,@line2,@postcode,@city,@country_code,@is_default,@created_at)`)
    .run({ ...a, is_default: first ? 1 : 0, created_at: new Date().toISOString() }).lastInsertRowid;
  if (input && input.is_default) setDefaultAddress(newId);
  setSettings({ return_addresses_seeded: '1' });
  mirrorDefault();
  return getAddress(newId);
})();

/** Remove one address. If it was the default, the oldest remaining one takes over. */
const removeAddress = (id) => db.transaction(() => {
  const a = getAddress(id);
  if (!a) return false;
  db.prepare('DELETE FROM return_addresses WHERE id=?').run(id);
  if (a.is_default) {
    const next = db.prepare('SELECT id FROM return_addresses ORDER BY id LIMIT 1').get();
    if (next) db.prepare('UPDATE return_addresses SET is_default=1 WHERE id=?').run(next.id);
  }
  mirrorDefault();
  return true;
})();

const setDefaultAddress = (id) => db.transaction(() => {
  if (!getAddress(id)) throw new Error(`Return address ${id} not found.`);
  db.prepare('UPDATE return_addresses SET is_default = (id = ?)').run(id);
  mirrorDefault();
  return listAddresses();
})();

/**
 * Upgrade from v0.2: the single return address lived in two settings. Seed one default
 * entry from them, once. Street and city were never stored, so they stay empty until the
 * user fills them in (an envelope cannot be created from an incomplete address).
 */
function seedReturnAddress() {
  const s = getSettings();
  if (s.return_addresses_seeded === '1') return null;
  if (db.prepare('SELECT COUNT(*) c FROM return_addresses').get().c > 0) {
    setSettings({ return_addresses_seeded: '1' });
    return null;
  }
  const name = (s.sender_name || '').trim(), postcode = (s.sender_postcode || '').trim();
  if (!name && !postcode) return null;   // nothing to carry over yet; try again next launch
  const id = db.prepare(
    `INSERT INTO return_addresses (label,name,line1,line2,postcode,city,country_code,is_default,created_at)
     VALUES (?,?,'','',?,'','FR',1,?)`).run(name || 'My address', name, postcode, new Date().toISOString()).lastInsertRowid;
  setSettings({ return_addresses_seeded: '1' });
  console.log('[db] seeded the return address book from the old sender settings');
  return id;
}

/* ---------------- terms ---------------- */
const termsStatus = (currentVersion) => {
  const s = getSettings();
  return {
    acceptedVersion: s.terms_accepted_version || null,
    acceptedAt: s.terms_accepted_at || null,
    currentVersion,
    accepted: !!s.terms_accepted_version && s.terms_accepted_version === currentVersion,
  };
};
const acceptTerms = (version, currentVersion) => {
  if (String(version) !== String(currentVersion)) {
    throw new Error(`Terms version ${version} is not the current one (${currentVersion}).`);
  }
  setSettings({ terms_accepted_version: currentVersion, terms_accepted_at: new Date().toISOString() });
  return termsStatus(currentVersion);
};

/* ---------------- products ---------------- */
const listProducts = () => db.prepare('SELECT * FROM products WHERE active=1 ORDER BY scope, tracked, weight_g').all();
const updateProduct = (id, fields) => {
  const allowed = ['label', 'price_cents', 'active'];
  const sets = Object.keys(fields).filter(k => allowed.includes(k));
  if (!sets.length) return;
  db.prepare(`UPDATE products SET ${sets.map(s => s + '=@' + s).join(',')} WHERE id=@id`).run({ id, ...fields });
};

/* ---------------- sheets & stamps ---------------- */

/**
 * The absolute path recorded for a stored sheet can go stale if the data folder moves
 * (e.g. the rename from Ship & Stamp). Stored sheets are named by hash, so fall back to
 * the same file name in the current sheets folder.
 */
const resolveSheetPath = (stored) => {
  if (stored && fs.existsSync(stored)) return stored;
  const local = stored ? path.join(paths.sheets, path.basename(stored)) : null;
  if (local && fs.existsSync(local)) return local;
  throw new Error(`Stamp sheet file is missing: ${stored}. Restore it into ${paths.sheets}.`);
};

const findSheetByHash = (sha) => db.prepare('SELECT * FROM sheets WHERE sha256=?').get(sha);

// The exact SD number format (audit H3). Same string as renderer/lib/sdcode.js SD_CODE_SOURCE;
// tools/test-flow.mjs keeps the two equal. A stamp whose code does not match is never imported:
// the unique index on codes is what stops one stamp being imported twice, and it cannot see a
// stamp without a code.
const SD_CODE_SOURCE = '^[0-9]{14}[0-9A-Z]$';
const SD_CODE = new RegExp(SD_CODE_SOURCE);
const normaliseCode = (c) => { const s = String(c ?? '').replace(/\s+/g, '').toUpperCase(); return SD_CODE.test(s) ? s : null; };

const importSheet = ({ filename, storedPath, sha256, pageCount, layout, supplier, purchaseDate, notes, stamps }) => {
  if (!Array.isArray(stamps)) throw new Error('No stamps to import.');
  return db.transaction(() => {
    const r = db.prepare(
      `INSERT INTO sheets (filename,stored_path,sha256,page_count,layout,supplier,purchase_date,notes,imported_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(filename, storedPath, sha256, pageCount, layout || null, supplier || null,
          purchaseDate || null, notes || null, new Date().toISOString());
    const sheetId = r.lastInsertRowid;
    const ins = db.prepare(
      `INSERT INTO stamps (sheet_id,page_index,cell_index,x,y,w,h,code,product_id,country,cost_cents,status,created_at,
                           crop_verified,crop_note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'available', ?, ?, ?)`);
    const now = new Date().toISOString();
    let added = 0, skipped = [];
    for (const s of stamps) {
      const code = normaliseCode(s && s.code);
      if (!code) {
        const given = s && s.code ? String(s.code).slice(0, 40) : null;
        skipped.push({ code: given, issue: given ? 'unrecognised' : 'missing',
          reason: given
            ? "This stamp's code doesn't look like any stamp code we have seen, so it was not imported. Please tell us so we can check."
            : 'No SD number could be read on this stamp, so it was not imported.' });
        continue;
      }
      try {
        ins.run(sheetId, s.pageIndex, s.cellIndex, s.x, s.y, s.w, s.h,
                code, s.productId, s.country || 'FR', s.costCents ?? null, now,
                s.cropVerified === true ? 1 : s.cropVerified === false ? 0 : null,
                s.cropVerified === false ? String(s.cropNote || 'Refused by the crop check.').slice(0, 500) : null);
        added++;
      } catch (e) {
        skipped.push({ code: s.code, reason: String(e.message) });
      }
    }
    // A sheet imported again after an older backup was restored: stamps printed since are void.
    // The copies are read again first, in case a folder holding one was set since start-up (N10).
    ledger.load();
    const voidedUsed = applyLedger(stamps.map(s => normaliseCode(s && s.code)).filter(c => c && ledger.has(c)));
    return { sheetId, added, skipped, voidedUsed };
  })();
};

// Stamps are valid for 6 months from purchase (Legal, tools-hub facts 4.1). The purchase date if
// the sheet has one, else the day it was imported (then the warning may come late: say so).
const BOUGHT = "COALESCE(sh.purchase_date, substr(sh.imported_at, 1, 10))";
const OLD = `date(${BOUGHT}) <= date('now', '-6 months')`;

const listStamps = (filter = {}) => {
  const w = [], p = {};
  if (filter.status) { w.push('s.status=@status'); p.status = filter.status; }
  if (filter.productId) { w.push('s.product_id=@productId'); p.productId = filter.productId; }
  if (filter.scope) { w.push('pr.scope=@scope'); p.scope = filter.scope; }
  if (filter.q) { w.push('(s.code LIKE @q OR pr.label LIKE @q)'); p.q = '%' + filter.q + '%'; }
  const sql = `SELECT s.*, pr.label AS product_label, pr.scope, pr.tracked, pr.weight_g, pr.price_cents,
                      sh.filename AS sheet_filename, ${BOUGHT} AS bought_on,
                      (sh.purchase_date IS NULL) AS bought_on_is_import_day,
                      (${OLD}) AS old_warning
               FROM stamps s
               LEFT JOIN products pr ON pr.id = s.product_id
               LEFT JOIN sheets sh ON sh.id = s.sheet_id
               ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
               ORDER BY s.status, s.id LIMIT 2000`;
  return db.prepare(sql).all(p);
};

// "available" counts only stamps that passed the crop check: those are the ones that can be
// reserved. Stamps still waiting for it are "unchecked"; refused ones are "refused".
const READY = "s.status='available' AND IFNULL(s.crop_verified,-1)=1";
const stampSummary = () => db.prepare(
  `SELECT pr.id AS product_id, pr.label, pr.scope, pr.tracked, pr.weight_g, pr.price_cents,
          SUM(${READY}) AS available,
          SUM(s.status='available' AND s.crop_verified IS NULL) AS unchecked,
          SUM(s.status='available' AND IFNULL(s.crop_verified,-1)=0) AS refused,
          SUM(s.status='available' AND ${OLD}) AS old,
          SUM(s.status='reserved')  AS reserved,
          SUM(s.status='used')      AS used,
          SUM(s.status='void')      AS voided,
          COUNT(*) AS total
   FROM stamps s JOIN products pr ON pr.id=s.product_id LEFT JOIN sheets sh ON sh.id = s.sheet_id
   GROUP BY pr.id ORDER BY pr.scope, pr.tracked, pr.weight_g`).all();

const getStamp = (id) => db.prepare(
  `SELECT s.*, pr.label AS product_label, pr.scope, pr.tracked, pr.weight_g, pr.price_cents, sh.stored_path
   FROM stamps s LEFT JOIN products pr ON pr.id=s.product_id
   LEFT JOIN sheets sh ON sh.id=s.sheet_id WHERE s.id=?`).get(id);

// Atomically claim the oldest available stamp for a product. Returns null if none.
const reserveStamp = (productId) => {
  return db.transaction(() => {
    const row = db.prepare(
      `SELECT id FROM stamps WHERE status='available' AND crop_verified=1 AND product_id=? ORDER BY id LIMIT 1`).get(productId);
    if (!row) return null;
    const r = db.prepare(
      `UPDATE stamps SET status='reserved', reserved_at=? WHERE id=? AND status='available' AND crop_verified=1`)
      .run(new Date().toISOString(), row.id);
    if (r.changes !== 1) return null;   // lost the race
    return getStamp(row.id);
  })();
};

const reserveStampById = (id) => {
  return db.transaction(() => {
    const r = db.prepare(`UPDATE stamps SET status='reserved', reserved_at=? WHERE id=? AND status='available' AND crop_verified=1`)
      .run(new Date().toISOString(), id);
    return r.changes === 1 ? getStamp(id) : null;
  })();
};

const releaseStamps = (ids) => {
  if (!ids || !ids.length) return;
  const up = db.prepare(`UPDATE stamps SET status='available', reserved_at=NULL WHERE id=? AND status='reserved'`);
  db.transaction(() => { for (const id of ids) up.run(id); })();
};

/**
 * Take a stamp out of circulation (misprint, lost sheet, damaged). Only a stamp that has
 * never been printed on a shipment can be voided: a used stamp keeps its shipment link.
 * Returns true if the stamp was voided.
 */
const voidStamp = (id, reason) => db.prepare(
  `UPDATE stamps SET status='void', used_at=?, reserved_at=NULL, void_reason=?
   WHERE id=? AND status IN ('available','reserved') AND shipment_id IS NULL`)
  .run(new Date().toISOString(), reason || null, id).changes === 1;

/**
 * Put a voided (or stuck reserved) stamp back into the available pool.
 * Refused for any stamp that has ever been attached to a shipment, so a stamp that was
 * printed on an envelope can never come back, whatever its status says.
 * Returns true if the stamp was restored.
 */
const restoreStamp = (id) => {
  const s = db.prepare('SELECT code FROM stamps WHERE id=?').get(id);
  if (!s || ledger.has(s.code)) return false;   // printed once, even if a restore forgot it
  return db.prepare(
    `UPDATE stamps SET status='available', used_at=NULL, reserved_at=NULL, void_reason=NULL
     WHERE id=? AND status IN ('void','reserved') AND shipment_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM shipment_stamps ss WHERE ss.stamp_id = stamps.id)`)
    .run(id).changes === 1;
};

/* ---------------- shipments ---------------- */
const commitShipment = (ship, stampIds) => {
  return db.transaction(() => {
    // Guard: every stamp must still be reserved by us.
    for (const id of stampIds) {
      const s = db.prepare('SELECT status FROM stamps WHERE id=?').get(id);
      if (!s || s.status !== 'reserved') throw new Error(`Stamp ${id} is no longer reserved (status: ${s ? s.status : 'missing'})`);
    }
    const r = db.prepare(
      `INSERT INTO shipments (created_at,marketplace,order_id,recipient_name,recipient_address,
        dest_country,dest_country_code,scope,tracked,tracking_number,product_id,postage_cents,
        source_pdf,source_page,output_pdf,status,notes,return_address_id,envelope_size,return_address_text)
       VALUES (@created_at,@marketplace,@order_id,@recipient_name,@recipient_address,
        @dest_country,@dest_country_code,@scope,@tracked,@tracking_number,@product_id,@postage_cents,
        @source_pdf,@source_page,@output_pdf,@status,@notes,@return_address_id,@envelope_size,@return_address_text)`
    ).run({
      created_at: new Date().toISOString(), status: 'printed', notes: null,
      marketplace: 'Cardmarket', return_address_id: null, envelope_size: null, return_address_text: null, ...ship,
    });
    const shipmentId = r.lastInsertRowid;
    const useStamp = db.prepare(
      `UPDATE stamps SET status='used', used_at=?, shipment_id=? WHERE id=? AND status='reserved'`);
    const link = db.prepare('INSERT INTO shipment_stamps (shipment_id,stamp_id) VALUES (?,?)');
    const now = new Date().toISOString();
    for (const id of stampIds) {
      const u = useStamp.run(now, shipmentId, id);
      if (u.changes !== 1) throw new Error(`Failed to mark stamp ${id} used`);
      link.run(shipmentId, id);
    }
    // Written and fsynced before the transaction commits: if it cannot be written, nothing is
    // recorded. (The other way round a crash could leave a used stamp out of the ledger.)
    const code = db.prepare('SELECT code FROM stamps WHERE id=?');
    ledger.append(stampIds.map(id => ({ code: code.get(id).code, stampId: id, shipmentId })));
    return shipmentId;
  })();
};

/**
 * Void stamps by SD number (chosen after "check old envelopes"): stamps whose code sits in
 * an old envelope file could be printed from that file, so they are taken out of stock. Used stamps
 * are refused (they stay used); void ones stay void. Voided and already-void codes go into the
 * ledger in the same transaction, so no backup restore, re-import or "restore stamp" brings them back.
 * Returns { voided: [codes], alreadyVoid: [codes], refused: [{ code, reason }], unknown: [codes] }.
 */
function voidCodes(codes, reason) {
  if (!Array.isArray(codes) || !codes.length || codes.length > 5000) throw new Error('No stamps to void.');
  const why = String(reason || 'Its SD number is in an old envelope file, so it could be printed again.').slice(0, 200);
  const out = { voided: [], alreadyVoid: [], refused: [], unknown: [] };
  const find = db.prepare(`SELECT s.id, s.status, s.shipment_id,
    EXISTS (SELECT 1 FROM shipment_stamps ss WHERE ss.stamp_id = s.id) AS shipped FROM stamps s WHERE s.code = ?`);
  const up = db.prepare(`UPDATE stamps SET status='void', void_reason=?, reserved_at=NULL, used_at=COALESCE(used_at, ?)
    WHERE id=? AND status IN ('available','reserved')`);
  const now = new Date().toISOString();
  db.transaction(() => {
    for (const raw of codes) {
      const code = normaliseCode(raw);
      const st = code ? find.get(code) : null;
      if (!st) { out.unknown.push(String(raw).slice(0, 40)); continue; }
      if (st.status === 'used' || st.shipment_id || st.shipped) { out.refused.push({ code, reason: 'Already used on a shipment: it stays used.' }); continue; }
      if (st.status === 'void') { out.alreadyVoid.push(code); continue; }
      if (up.run(why, now, st.id).changes === 1) out.voided.push(code);
    }
    // Codes already void are locked too (audit N20): an old file still carries them, so a later
    // "restore stamp" must not put them back. Throws -> nothing is voided.
    ledger.append([...out.voided, ...out.alreadyVoid].map(code => ({ code })));
  })();
  return out;
}

const getStampByCode = (code) => (code ? db.prepare('SELECT id, status FROM stamps WHERE code = ?').get(code) || null : null);

/** True when the used-codes record (the ledger and its copies) lists this code as printed. */
const inLedger = (code) => !!code && ledger.has(code);

/** True when a code belongs to any stamp in the database (any status) or is in the ledger (N11). */
const knownCode = (code) => !!code && (ledger.has(code) || !!db.prepare('SELECT 1 FROM stamps WHERE code = ?').get(code));

/* ---------------- files main made, and what was printed (v0.4.1) ---------------- */

/** Remember a PDF main wrote. */
function recordOutputFile({ path: file, sha256, kind }) {
  db.prepare('INSERT INTO output_files (path, sha256, kind) VALUES (?, ?, ?)').run(String(file), String(sha256), kind || null);
}
/** True when main wrote this exact file (same path, same bytes), or it is a shipment's recorded output. */
function isAppOutput(file, sha256) {
  const made = db.prepare('SELECT 1 FROM output_files WHERE path = ? AND sha256 = ? LIMIT 1').get(String(file), String(sha256));
  if (made) return 'recorded';
  const ship = db.prepare('SELECT 1 FROM shipments WHERE output_pdf = ? LIMIT 1').get(String(file));
  return ship ? 'shipment' : null;
}
/** code -> { printed_at, printer } from data/printed-codes.log (audit N42). */
let printedFromFile = new Map();
function loadPrintedLog() {
  printedFromFile = new Map();
  let text = '';
  try { text = fs.readFileSync(paths.printedLog, 'utf8'); } catch { return; }
  for (const line of text.split('\n')) {
    try { const e = JSON.parse(line); if (e && e.code && !printedFromFile.has(e.code)) printedFromFile.set(e.code, { printed_at: e.at, printer: e.printer || null }); }
    catch { /* a torn last line from a crash: skip it */ }
  }
}

/**
 * Earlier prints of any of these SD numbers, or of these exact bytes: [{ code?, path, printed_at,
 * printer }]. A print that failed does not count; one still 'sending' (the app stopped mid-print)
 * does. Prints restored away by a backup restore still count through data/printed-codes.log.
 */
function earlierPrints(codes, sha256) {
  const list = [...new Set(codes || [])];
  const byCode = list.length ? db.prepare(`SELECT pc.code, pl.path, pl.printed_at, pl.printer FROM printed_codes pc
    JOIN print_log pl ON pl.id = pc.print_id WHERE pl.status <> 'failed' AND pc.code IN (${list.map(() => '?').join(',')})
    ORDER BY pl.printed_at`).all(...list) : [];
  const bySha = db.prepare("SELECT NULL AS code, path, printed_at, printer FROM print_log WHERE status <> 'failed' AND sha256 = ? ORDER BY printed_at").all(String(sha256));
  const seen = new Set(byCode.map(x => x.code));
  const fromFile = list.filter(c => !seen.has(c) && printedFromFile.has(c)).map(c => ({ code: c, path: null, ...printedFromFile.get(c) }));
  return [...byCode, ...fromFile, ...bySha];
}
/** Log one print and the SD numbers it carries, before it is sent (status 'sending'). Returns its id. */
function logPrint({ path: file, sha256, codes, printer, copies = 1, reprint = false, status = 'sending' }) {
  return db.transaction(() => {
    const id = db.prepare('INSERT INTO print_log (path, sha256, printer, copies, reprint, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(String(file), String(sha256), printer || null, copies, reprint ? 1 : 0, status).lastInsertRowid;
    const add = db.prepare('INSERT INTO printed_codes (print_id, code) VALUES (?, ?)');
    for (const c of new Set(codes || [])) add.run(id, c);
    return Number(id);
  })();
}
/** After the printer took it ('sent': its SD numbers also go to data/printed-codes.log) or not ('failed'). */
function markPrint(id, status, error = null) {
  if (status !== 'sent' && status !== 'failed') throw new Error('A print is sent or failed.');
  db.prepare('UPDATE print_log SET status = ?, error = ? WHERE id = ?').run(status, error ? String(error).slice(0, 300) : null, id);
  if (status !== 'sent') return;
  const row = db.prepare('SELECT printed_at, printer FROM print_log WHERE id = ?').get(id);
  const codes = db.prepare('SELECT code FROM printed_codes WHERE print_id = ?').all(id).map(r => r.code);
  if (!codes.length || !row) return;
  const text = codes.map(code => JSON.stringify({ code, at: row.printed_at, printer: row.printer })).join('\n') + '\n';
  const fd = fs.openSync(paths.printedLog, 'a');
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  for (const code of codes) if (!printedFromFile.has(code)) printedFromFile.set(code, { printed_at: row.printed_at, printer: row.printer });
}
const printLog = () => db.prepare('SELECT * FROM print_log ORDER BY id').all();

/** The latest shipment already made for an order id (not cancelled), or null (audit K2); case and spaces ignored (audit N43). */
const shippedOrder = (orderId) => {
  const id = String(orderId ?? '').trim();
  return id ? db.prepare(`SELECT id, created_at FROM shipments WHERE lower(trim(order_id)) = lower(?) AND status <> 'cancelled'
    ORDER BY id DESC LIMIT 1`).get(id) || null : null;
};

/** Mark a shipment as arrived (or clear it). Returns the stored timestamp, or null. */
const setArrived = (id, arrived) => {
  const at = arrived ? new Date().toISOString() : null;
  db.prepare('UPDATE shipments SET arrived_at=? WHERE id=?').run(at, id);
  return at;
};

const searchShipments = (f = {}) => {
  const w = [], p = {};
  if (f.q) {
    w.push(`(recipient_name LIKE @q OR order_id LIKE @q OR tracking_number LIKE @q
             OR recipient_address LIKE @q OR dest_country LIKE @q)`);
    p.q = '%' + f.q + '%';
  }
  if (f.country) { w.push('dest_country_code=@country'); p.country = f.country; }
  if (f.status) { w.push('status=@status'); p.status = f.status; }
  if (f.tracked === 0 || f.tracked === 1) { w.push('tracked=@tracked'); p.tracked = f.tracked; }
  if (f.arrived === 'yes') w.push('arrived_at IS NOT NULL');
  if (f.arrived === 'no') w.push("arrived_at IS NULL AND status<>'cancelled'");
  if (f.arrived === 'cancelled') w.push("status='cancelled'");
  if (f.from) { w.push('created_at>=@from'); p.from = f.from; }
  if (f.to) { w.push('created_at<=@to'); p.to = f.to; }
  return db.prepare(`SELECT * FROM shipments ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
                     ORDER BY id DESC LIMIT ${Math.min(f.limit || 500, 2000)}`).all(p);
};

const getShipment = (id) => {
  const s = db.prepare('SELECT * FROM shipments WHERE id=?').get(id);
  if (!s) return null;
  s.stamps = db.prepare(
    `SELECT st.id, st.code, pr.label FROM shipment_stamps ss
     JOIN stamps st ON st.id=ss.stamp_id LEFT JOIN products pr ON pr.id=st.product_id
     WHERE ss.shipment_id=?`).all(id);
  return s;
};

const updateShipment = (id, fields) => {
  if ('status' in fields && !['printed', 'cancelled'].includes(fields.status)) {
    throw new Error(`Unknown shipment status: ${fields.status}`);
  }
  const allowed = ['tracking_number', 'status', 'notes', 'recipient_name', 'recipient_address', 'arrived_at', 'output_pdf'];
  const sets = Object.keys(fields).filter(k => allowed.includes(k));
  if (!sets.length) return;
  db.prepare(`UPDATE shipments SET ${sets.map(s => s + '=@' + s).join(',')} WHERE id=@id`).run({ id, ...fields });
};

const dashboard = () => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const iso = today.toISOString();
  return {
    today: db.prepare('SELECT COUNT(*) c FROM shipments WHERE created_at>=?').get(iso).c,
    total: db.prepare('SELECT COUNT(*) c FROM shipments').get().c,
    inTransit: db.prepare("SELECT COUNT(*) c FROM shipments WHERE arrived_at IS NULL AND status<>'cancelled'").get().c,
    arrived: db.prepare('SELECT COUNT(*) c FROM shipments WHERE arrived_at IS NOT NULL').get().c,
    available: db.prepare(`SELECT COUNT(*) c FROM stamps s WHERE ${READY}`).get().c,
    unchecked: db.prepare("SELECT COUNT(*) c FROM stamps WHERE status='available' AND crop_verified IS NULL").get().c,
    reserved: db.prepare("SELECT COUNT(*) c FROM stamps WHERE status='reserved'").get().c,
    spendToday: db.prepare('SELECT COALESCE(SUM(postage_cents),0) s FROM shipments WHERE created_at>=?').get(iso).s,
    spendAll: db.prepare('SELECT COALESCE(SUM(postage_cents),0) s FROM shipments').get().s,
    cancelled: db.prepare("SELECT COUNT(*) c FROM shipments WHERE status='cancelled'").get().c,
    recent: db.prepare('SELECT * FROM shipments ORDER BY id DESC LIMIT 10').all(),
    stock: stampSummary(),
  };
};

const listSheets = () => db.prepare(
  `SELECT sh.*, COUNT(s.id) total, SUM(${READY}) available,
          SUM(s.status='available' AND s.crop_verified IS NULL) unchecked,
          SUM(s.status='available' AND IFNULL(s.crop_verified,-1)=0) refused,
          ${BOUGHT} bought_on, (sh.purchase_date IS NULL) bought_on_is_import_day, (${OLD}) old_warning,
          (COUNT(s.id) > 0 AND SUM(s.status IN ('available','reserved')) = 0) used_up
   FROM sheets sh LEFT JOIN stamps s ON s.sheet_id=sh.id GROUP BY sh.id ORDER BY sh.id DESC`).all();

/** The stored file of an imported sheet, by sheet id or stored path; refuses anything else. */
function sheetFile(idOrPath) {
  const row = Number.isInteger(idOrPath)
    ? db.prepare('SELECT stored_path FROM sheets WHERE id=?').get(idOrPath)
    : typeof idOrPath === 'string' ? db.prepare('SELECT stored_path FROM sheets WHERE stored_path=?').get(idOrPath) : null;
  if (!row) throw new Error('That is not an imported stamp sheet.');
  return resolveSheetPath(row.stored_path);
}

/* ---------------- crop check (audit N1) ---------------- */

/** Stamps still waiting for their crop check, grouped by sheet. */
function cropPending() {
  const rows = db.prepare(
    `SELECT s.id, s.sheet_id, s.page_index, s.x, s.y, s.w, s.h, sh.stored_path
     FROM stamps s JOIN sheets sh ON sh.id = s.sheet_id
     WHERE s.crop_verified IS NULL AND s.status IN ('available','reserved')
     ORDER BY s.sheet_id, s.id`).all();
  const bySheet = new Map();
  for (const r of rows) {
    if (!bySheet.has(r.sheet_id)) bySheet.set(r.sheet_id, { sheetId: r.sheet_id, storedPath: r.stored_path, stamps: [] });
    bySheet.get(r.sheet_id).stamps.push({ id: r.id, pageIndex: r.page_index, x: r.x, y: r.y, w: r.w, h: r.h });
  }
  return [...bySheet.values()];
}

/** Record crop check results: [{ id, ok, note }]. Used and void stamps are left alone. */
function setCropVerified(results) {
  if (!Array.isArray(results)) throw new Error('Expected a list of results.');
  const up = db.prepare(
    `UPDATE stamps SET crop_verified=?, crop_note=? WHERE id=? AND status IN ('available','reserved')`);
  let n = 0;
  db.transaction(() => {
    for (const r of results) {
      if (!r || !Number.isInteger(r.id)) continue;
      n += up.run(r.ok === true ? 1 : 0, r.ok === true ? null : String(r.note || 'Refused by the crop check.').slice(0, 500), r.id).changes;
    }
  })();
  return n;
}

/* ---------------- backups ---------------- */

/**
 * Write a consistent copy of the database into data/backups with VACUUM INTO (safe while
 * the app is running, WAL included) and keep the newest BACKUPS_KEPT. Only files this
 * function created (stampnship-*.db) are ever pruned.
 */
const backup = (reason = 'manual') => {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const tag = String(reason).replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'manual';
  const file = path.join(paths.backups, `stampnship-${ts}-${tag}.db`);
  if (fs.existsSync(file)) return file;
  db.prepare('VACUUM INTO ?').run(file);
  const mine = fs.readdirSync(paths.backups)
    .filter(n => /^stampnship-.*\.db$/.test(n)).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - BACKUPS_KEPT))) {
    try { fs.unlinkSync(path.join(paths.backups, old)); } catch {}
  }
  return file;
};

const listBackups = () => fs.readdirSync(paths.backups)
  .filter(n => /^stampnship-.*\.db$/.test(n)).sort().reverse()
  .map(n => ({ name: n, path: path.join(paths.backups, n), bytes: fs.statSync(path.join(paths.backups, n)).size }));

const close = () => { if (db) { db.close(); db = null; } };

/**
 * Restore a backup from data/backups (audit H1): the current database is backed up first,
 * the backup is copied in place, the WAL/SHM files are removed, and the database is opened
 * again, which applies the used-codes ledger so nothing printed since comes back.
 * Returns { restored, savedAs, voided }.
 */
function restoreBackup(name) {
  const found = listBackups().find(b => b.name === name);
  if (!found) throw new Error('That backup was not found.');
  const root = paths.root;
  const savedAs = backup('before-restore');
  const dbFile = paths.dbFile;
  close();
  const tmp = dbFile + '.restoring';
  fs.copyFileSync(found.path, tmp);
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
  fs.renameSync(tmp, dbFile);
  init(root);
  return { restored: name, savedAs: path.basename(savedAs), voided: lastLedgerVoided };
}

module.exports = {
  init, layout, close, backup, listBackups, resolveSheetPath, DB_NAME,
  getPaths: () => paths, raw: () => db, releaseOrphanReservations, lastRecovery: () => lastRecovery,
  cropPending, setCropVerified, restoreBackup, sheetFile, ledgerVoided: () => lastLedgerVoided, SD_CODE_SOURCE,
  getSettings, setSettings, listProducts, updateProduct,
  findSheetByHash, importSheet, listSheets, listStamps, stampSummary, getStamp,
  reserveStamp, reserveStampById, releaseStamps, voidStamp, restoreStamp,
  commitShipment, shippedOrder, knownCode, inLedger, getStampByCode, voidCodes, searchShipments, getShipment, updateShipment, setArrived, dashboard,
  cleanAddress, listAddresses, getAddress, defaultAddress, saveAddress, removeAddress,
  setDefaultAddress, seedReturnAddress, termsStatus, acceptTerms,
  recordOutputFile, isAppOutput, earlierPrints, logPrint, markPrint, printLog,
};
