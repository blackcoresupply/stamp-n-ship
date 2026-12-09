'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, session, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const watcher = require('./watcher');
const legacy = require('./legacy');
const folders = require('./folders');
const { createUpdates, fetchFeed } = require('./updates');
const { createOutput } = require('./output');
const { createModeB } = require('./modeb');
const { createDesign } = require('./design');
const bulk = require('./bulk');
const printing = require('./print');
const { createChromiumPrinter } = require('./printwin');
const printMedia = require('./printmedia');
const { execFile } = require('child_process');
const { createModeA } = require('./modea');
const { siteTarget, TERMS_VERSION } = require('./site');
const licenses = require('./licenses');
const { createFileAccess } = require('./fileaccess');
const reports = require('./reports');
const { scanOldOutputs, createExposedGuard } = require('./oldoutputs');
const exposedGuard = createExposedGuard();
const { pathToFileURL } = require('url');
const fileAccess = createFileAccess();
const INDEX_HTML = path.join(__dirname, '..', 'renderer', 'index.html');

const APP_TITLE = "Stamp'n'Ship";

// Fix the data directory name so the dev run and the packaged app share one database.
app.setName('StampNShip');
// Tests and the scripted UI run point the app at a throwaway data folder.
if (process.env.SS_USER_DATA) app.setPath('userData', path.resolve(process.env.SS_USER_DATA));

// One app per data folder (audit N23). A second launch (a double-click, or `npm start` while the
// packaged app runs) would run the start-up clean-up on the first one's data: delete its staged
// envelope and free its reserved stamp. It quits here, before the database is opened, and the
// first window comes to the front instead.
const IS_PRIMARY = app.requestSingleInstanceLock();
if (!IS_PRIMARY) {
  console.log('[instance] Stamp\'n\'Ship is already running with this data folder: bringing it to the front and quitting.');
  app.exit(0);
}
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!process.env.SS_HIDE_WINDOW) win.show();
  win.focus();
});

// Packaged builds have no developer tools and no reload (audit X4); SS_DEVTOOLS=1 brings them back.
const DEVTOOLS = !app.isPackaged || !!process.env.SS_DEVTOOLS;
function setMenu() {
  if (DEVTOOLS) return;                       // dev runs keep Electron's default menu
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' },
      { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' },                     // copy and paste in text fields
    { role: 'windowMenu' },
  ]));
}

let win = null;
let paths = null;
let watchDirs = null;
let migration = null;     // report from the one-time Ship & Stamp -> Stamp'n'Ship copy
// What start-up changed or could not do, for the window: folders moved to this Mac's defaults,
// and steps that failed (start-up goes on and the window opens regardless).
const startup = { folders: [], errors: [] };

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 1100, minHeight: 700,
    title: APP_TITLE,
    backgroundColor: '#12141a',
    // Scripted runs can keep the window off screen: SS_HIDE_WINDOW=1.
    show: !(process.env.SS_AUTOTEST && process.env.SS_HIDE_WINDOW),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Off: on Windows the spellchecker downloads dictionaries from a Google server, and
      // the app promises to send nothing anywhere.
      spellcheck: false,
      // The renderer runs sandboxed (audit S3); the preload only uses Electron's own modules.
      sandbox: true,
      webviewTag: false,
      devTools: DEVTOOLS,
    },
  });
  win.loadFile(INDEX_HTML);

  // The window only ever shows the app itself. A link to Blackcore Supply's site opens in
  // the user's browser; every other navigation or new window is refused.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openSite(url).catch(e => console.error('[site]', e.message));
    return { action: 'deny' };
  });
  // Only the app's own page may be shown (audit S3): another local file would get the preload's
  // api. Web addresses go to the user's browser through the site rule; everything else is refused.
  const home = pathToFileURL(INDEX_HTML).href;
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] === home) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) openSite(url).catch(err => console.error('[site]', err.message));
  });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  // Renderer console in the terminal only when debugging or in a scripted test run (audit P3):
  // a stray console.log of a queue row would otherwise print customers' addresses.
  if (process.env.SS_DEVTOOLS || process.env.SS_AUTOTEST) {
    // Electron 35+ puts the details on the event (audit N13); older positional arguments as fallback.
    win.webContents.on('console-message', (e, level, message, line, src) => {
      const lvl = e && e.level !== undefined ? e.level : level;
      const msg = e && e.message !== undefined ? e.message : message;
      const ln = e && e.lineNumber !== undefined ? e.lineNumber : line;
      const from = e && e.sourceId !== undefined ? e.sourceId : src;
      console.log(`[renderer:${lvl}] ${msg}  (${from}:${ln})`);
    });
  }
  win.webContents.on('render-process-gone', (_e, d) => console.error('[renderer gone]', d));
  // Start-up timing (tools/perf.mjs): SS_STARTUP_PROBE=1 logs when the window has loaded, then quits.
  if (process.env.SS_STARTUP_PROBE) {
    win.webContents.once('did-finish-load', () => {
      console.log(`[startup] window loaded ${performance.now().toFixed(0)} ms after the process started`);
      setTimeout(() => app.quit(), 100);
    });
  }
  if (process.env.SS_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });

  // Test hook: SS_AUTOTEST=<stampSheet.pdf>::<envelope.pdf>,<envelope.pdf>
  if (process.env.SS_AUTOTEST) {
    fileAccess.allow(process.env.SS_AUTOTEST.split(/::|,/).filter(Boolean));
    win.webContents.on('did-finish-load', () =>
      win.webContents.send('autotest', process.env.SS_AUTOTEST, { framesReportOnly: !!process.env.SS_AUTOTEST_FRAMES_REPORT_ONLY }));
  }
}

// The window never reaches the network: no spellchecker dictionaries, no remote content.
// (The Blackcore link is opened in the user's own browser by shell.openExternal.)
function lockDownSession() {
  const ses = session.defaultSession;
  ses.setSpellCheckerEnabled(false);
  // Belt and braces for Windows (audit L1): no dictionary languages, and a download address that
  // goes nowhere, in case something turns the spellchecker back on.
  try { ses.setSpellCheckerLanguages([]); } catch { /* not on macOS, which uses the system checker */ }
  try { ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); } catch { /* idem */ }
  // No camera, microphone, notifications, location or anything else (audit S3).
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] },
    (details, cb) => { console.error('[network] blocked', details.url); cb({ cancel: true }); });
}

app.whenReady().then(() => {
  if (!IS_PRIMARY) return;
  setMenu();
  lockDownSession();
  const userData = app.getPath('userData');
  // Never migrate into a test run's throwaway folder.
  if (!process.env.SS_USER_DATA) {
    try {
      migration = legacy.migrateDataDir({ appData: app.getPath('appData'), layout: db.layout(userData) });
      if (migration && migration.refused) {
        console.log('[migrate] refused: already copied on', migration.copiedAt);
        dialog.showMessageBoxSync({ type: 'warning', title: APP_TITLE,
          message: 'Ship & Stamp data is not copied a second time.', detail: migration.message });
      } else if (migration) console.log('[migrate] copied Ship & Stamp data:', JSON.stringify(migration));
    } catch (e) {
      console.error('[migrate] failed', e);
      // Starting now would create an empty database, and the copy would never be retried.
      // Stop instead: the old data is untouched and the next launch tries again.
      if (!fs.existsSync(db.layout(userData).dbFile)) {
        dialog.showMessageBoxSync({
          type: 'error', title: APP_TITLE,
          message: "Your Ship & Stamp data could not be copied to Stamp'n'Ship.",
          detail: `Nothing was changed or lost: the old data is still in\n${path.join(app.getPath('appData'), legacy.LEGACY_DIR)}\n\n`
            + `Reason: ${e.message || e}\n\nQuit Ship & Stamp if it is running, then open Stamp'n'Ship again.`,
        });
        app.exit(1);
        return;
      }
      migration = { error: String(e.message || e) };
    }
  }
  paths = db.init(userData);

  // Nothing after the database is open may stop the window from opening (0.3.0 release fix:
  // a folder from another Mac made mkdirSync throw here and the app ran with no window).
  startupStep('folders', () => settleFolders(userData));
  // A scripted run must never pop open a PDF viewer.
  if (process.env.SS_AUTOTEST) startupStep('scripted run', () => db.setSettings({ open_pdf_after_generate: '0' }));
  startupStep('output folder', () => fs.mkdirSync(db.getSettings().output_dir, { recursive: true }));
  startupStep('backup', () => console.log('[backup]', db.backup('startup')));

  createWindow();
  startupStep('watched folder', () => startWatching());
  startupStep('updates', () => startUpdates());
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((e) => {
  // Only reached when the database itself cannot be opened: say so rather than run with no window.
  console.error('[startup] failed', e);
  dialog.showErrorBox(APP_TITLE, `${APP_TITLE} could not start.\n\n${e && e.message ? e.message : e}`);
  app.exit(1);
});

/* ---- updates (v0.4, docs/UPDATES.md) ---- */
let updates = null;
/** Scripted runs only: the feed is a local file (SS_AUTOTEST_UPDATES_FEED), never the network. */
const autotestFeed = () => (process.env.SS_AUTOTEST && process.env.SS_USER_DATA && process.env.SS_AUTOTEST_UPDATES_FEED) || null;
function updatesStore() {
  return {
    load() {
      const s = db.getSettings();
      let state = {};
      try { state = JSON.parse(s.update_state || '{}') || {}; } catch { state = {}; }
      return { ...state, consent: s.update_consent === '1' ? true : s.update_consent === '0' ? false : null };
    },
    save({ consent, ...state }) {
      db.setSettings({ update_consent: consent === true ? '1' : consent === false ? '0' : '', update_state: JSON.stringify(state) });
    },
  };
}
function getUpdates() {
  if (updates) return updates;
  const feedFile = autotestFeed();
  const userAgent = `StampNShip/${app.getVersion()}`;
  updates = createUpdates({
    currentVersion: app.getVersion(),
    store: updatesStore(),
    fetchText: feedFile ? async () => fs.readFileSync(feedFile, 'utf8')
      // A scripted run never reaches the network, even when no local feed is given.
      : process.env.SS_AUTOTEST ? async () => { throw Object.assign(new Error('offline (scripted run)'), { offline: true }); }
      : (url) => fetchFeed(url, { userAgent }),
    onChange: (st) => { if (win && !win.isDestroyed()) win.webContents.send('updates', st); },
  });
  return updates;
}
/** The daily check runs only with the user's yes (updates.setConsent); start() does nothing without it. */
function startUpdates() { getUpdates().start(); }
handle('updates:status', () => getUpdates().status());
handle('updates:setConsent', (value) => getUpdates().setConsent(value));
handle('updates:check', () => getUpdates().check());

/** Run one start-up step; a failure is logged and shown in the window, never fatal. */
function startupStep(name, fn) {
  try { fn(); }
  catch (e) {
    console.error(`[startup] ${name} failed`, e);
    startup.errors.push({ step: name, message: String(e && e.message ? e.message : e) });
  }
}

/**
 * Output and watched folders: fill in defaults, rename the old default inbox, and move any folder
 * this user cannot use (a data folder from another Mac keeps that Mac's paths) to this Mac's
 * default. Shipments keep their old absolute paths.
 */
function settleFolders(userData) {
  const test = !!process.env.SS_USER_DATA;
  const defaults = {
    output_dir: test ? path.join(userData, 'output') : path.join(app.getPath('documents'), `${APP_TITLE} Output`),
    watch_dir: test ? path.join(userData, 'watch') : path.join(app.getPath('home'), 'Downloads', legacy.WATCH_NAME),
  };
  const s = db.getSettings();
  if (!s.output_dir) db.setSettings({ output_dir: defaults.output_dir });
  if (!test) {
    const wd = legacy.migrateWatchDir({ home: app.getPath('home'), current: s.watch_dir });
    if (wd !== s.watch_dir) db.setSettings({ watch_dir: wd });
  } else if (!s.watch_dir || process.env.SS_NO_WATCH) {
    db.setSettings({ watch_enabled: '0' });
  }
  // Scripted runs only: start from settings brought over from another Mac (test:ui).
  if (process.env.SS_AUTOTEST && test && process.env.SS_AUTOTEST_FOREIGN_FOLDERS) {
    db.setSettings({ output_dir: '/Users/someone-else-sns-test/Documents/Ship & Stamp Output',
      watch_dir: '/Users/someone-else-sns-test/Downloads/Ship & Stamp' });
  }
  const { changes, moves } = folders.repointUnusableFolders(db.getSettings(), defaults);
  if (moves.length) {
    console.log('[startup] folders not usable on this computer:', JSON.stringify(moves.map(m => ({ key: m.key, moved: !!m.to }))));
    db.setSettings({ ...changes, folders_moved_note: JSON.stringify({ at: new Date().toISOString(), moves }) });
  }
  startup.folders = moves;
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin' || process.env.SS_AUTOTEST) app.quit(); });
app.on('before-quit', () => watcher.stop());

// Scripted runs can ask for screenshots: SS_AUTOTEST_SHOTS=<folder>.
handle('autotest:shot', async (name) => {
  const dir = process.env.SS_AUTOTEST_SHOTS;
  if (!process.env.SS_AUTOTEST || !dir || !win) return null;
  fs.mkdirSync(dir, { recursive: true });
  const img = await win.webContents.capturePage();
  const out = path.join(dir, `${String(name).replace(/[^\w-]/g, '_')}.png`);
  fs.writeFileSync(out, img.toPNG());
  return out;
});

// The scripted UI run reports its result and closes the app with a matching exit code.
ipcMain.on('autotest:done', (_e, result) => {
  console.log('[autotest] result', JSON.stringify(result));
  if (process.env.SS_AUTOTEST_EXIT) app.exit(result && result.ok ? 0 : 1);
});

function startWatching() {
  watcher.stop();
  const s = db.getSettings();
  if (s.watch_enabled !== '1' || !s.watch_dir) { watchDirs = null; return; }
  // Nothing is picked up before the Terms are accepted (audit K4); accepting starts it.
  if (!db.termsStatus(TERMS_VERSION).accepted) { watchDirs = null; return; }
  try {
    watchDirs = watcher.ensureTree(s.watch_dir);
    watcher.start(watchDirs, (files) => {
      console.log('[watch] picked up', files.length, 'file(s)');
      fileAccess.allow(files);
      if (win && !win.isDestroyed()) win.webContents.send('watched', files);
      else console.log('[watch] no window to notify');
    });
    console.log('[watch]', s.watch_dir);
  } catch (e) { console.error('[watch] failed', e); watchDirs = null; }
}

/* ------------------------------------------------------------------ */
/* IPC helpers                                                         */
/* ------------------------------------------------------------------ */
const ok = (data) => ({ ok: true, data });
const err = (e) => ({ ok: false, error: String(e && e.message ? e.message : e) });

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return ok(await fn(...args)); }
    catch (e) { console.error(channel, e); return err(e); }
  });
}

/* ---- file access ---- */
handle('dialog:pickEnvelopes', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Select envelope PDFs',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled) return [];
  fileAccess.allow(r.filePaths);
  return fileAccess.readMany(r.filePaths);
});

handle('dialog:pickStampFiles', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Select La Poste stamp sheet(s) or individual stamp PDFs',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled) return [];
  fileAccess.allow(r.filePaths);
  return fileAccess.readMany(r.filePaths);
});

// Move the output or watched folder: main shows the picker and saves the answer (audit N35).
handle('settings:chooseFolder', async (kind) => {
  if (kind !== 'output' && kind !== 'watch') throw new Error('Unknown folder.');
  const r = await dialog.showOpenDialog(win, { title: kind === 'output' ? 'Choose the output folder' : 'Choose the watched folder',
    properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  db.setSettings(kind === 'output' ? { output_dir: r.filePaths[0] } : { watch_dir: r.filePaths[0] });
  if (kind === 'watch') startWatching();
  return settingsWithAddresses(db.getSettings());
});
handle('dialog:pickDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// Paths come from the renderer as strings; only files main has seen offered are read (S2).
handle('file:readMany', (list) => fileAccess.readMany(list));
// A real drop on the window, reported by the preload (not reachable from the page itself).
ipcMain.on('file:dropped', (_e, paths) => {
  if (Array.isArray(paths)) fileAccess.allow(paths.filter(p => typeof p === 'string' && /\.pdf$/i.test(p)));
});

/* ---- stamp sheet storage ---- */
handle('sheet:stage', (name, bytes) => {
  const buf = Buffer.from(bytes);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const existing = db.findSheetByHash(sha);
  return { sha256: sha, alreadyImported: !!existing, existing: existing || null };
});

handle('sheet:commit', (payload) => {
  const buf = Buffer.from(payload.bytes);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (db.findSheetByHash(sha)) throw new Error('This exact sheet has already been imported.');
  const stored = path.join(paths.sheets, `${sha.slice(0, 16)}.pdf`);
  fs.writeFileSync(stored, buf);
  return db.importSheet({
    filename: payload.filename, storedPath: stored, sha256: sha,
    pageCount: payload.pageCount, layout: payload.layout,
    supplier: payload.supplier, purchaseDate: payload.purchaseDate,
    notes: payload.notes, stamps: payload.stamps,
  });
});

// Only imported stamp sheets, by sheet id or by their stored path (audit S2).
handle('sheet:bytes', (idOrPath) => fs.readFileSync(db.sheetFile(idOrPath)));

/* ---- old envelopes that still carry unused stamps (audit N11) ---- */
// The folder comes only from the system dialog, never from the window. Files are only read.
// Scripted test runs only (SS_AUTOTEST with SS_USER_DATA): the folder comes from
// SS_AUTOTEST_EXPOSED_DIR instead of the picker. Never active in a normal run.
const autotestExposedDir = () => (process.env.SS_AUTOTEST && process.env.SS_USER_DATA && process.env.SS_AUTOTEST_EXPOSED_DIR) || null;
handle('exposed:check', async () => {
  const scripted = autotestExposedDir();
  const r = scripted ? { canceled: false, filePaths: [scripted] }
    : await dialog.showOpenDialog(win, { title: 'Choose a folder of old envelopes to check', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const statusOf = (code) => (db.raw().prepare('SELECT status FROM stamps WHERE code = ?').get(code) || {}).status || null;
  const res = await scanOldOutputs(r.filePaths[0], statusOf, (c) => db.inLedger(c));
  // The window gets the list, not read access to those files: they hold whole sheets (N22).
  // Voidable: the exposed stamps, and hand-voided ones still to be locked (N20).
  exposedGuard.remember([...res.exposed, ...res.lockable]);
  return { folder: r.filePaths[0], ...res };
});
// Only codes the last check found exposed can be voided from the window (audit N22).
handle('exposed:void', (codes, reason) => {
  const { allowed, refused } = exposedGuard.pick(codes);
  if (!allowed.length) throw new Error('Check the folder again before voiding: these stamps were not in the last check.');
  const r = db.voidCodes(allowed, reason);
  return { ...r, notInLastCheck: refused };
});

/* ---- reports and CSV export ---- */
handle('reports:summary', (opts) => reports.summary(db.raw(), opts || {}));
// Asks where to save, then writes the CSV there. Returns { path, rows }, or null if cancelled.
handle('reports:exportCsv', async (opts) => {
  const o = opts || {};
  const { csv, rows } = reports.shipmentsCsv(db.raw(), { from: o.from, to: o.to, includeCodes: o.includeCodes === true });
  const name = `shipments${o.from ? '-' + o.from : ''}${o.to ? '-to-' + o.to : ''}.csv`;
  const r = await dialog.showSaveDialog(win, {
    title: 'Export shipments', defaultPath: path.join(db.getSettings().output_dir || app.getPath('documents'), name),
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, csv, 'utf8');
  return { path: r.filePath, rows };
});

/* ---- licences (third-party notices for the Licences screen) ---- */
handle('licenses:list', () => licenses.list());
handle('licenses:thirdParty', () => licenses.thirdParty());
handle('licenses:read', (id) => licenses.read(id));
handle('licenses:open', async (id) => {
  const e = await shell.openPath(licenses.pathOf(id));
  if (e) throw new Error(e);
  return true;
});

/* ---- output ---- */
/** Remember a PDF main just wrote, by path and hash: only these can be printed (audit N35). */
function recordOutput(file, kind) {
  try {
    const real = fs.realpathSync(file);
    db.recordOutputFile({ path: real, sha256: crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex'), kind });
  } catch (e) { console.error('[output] could not record', path.basename(String(file)), e.message); }
}
const output = createOutput(() => db.getSettings().output_dir, () => db.getPaths().staging);

// Plain write, for the merged batch file (copies of envelopes whose stamps are already
// recorded as used, each carrying only its own stamp) and the CSV export.
// Never overwrites: an earlier file with the same name is kept.
// Only for the merged batch file (.pdf) and CSV (audit N18): a PDF written here may carry only
// SD numbers of stamps already recorded as used, and no text that cannot be checked.
handle('output:write', async (filename, bytes, open) => {
  if (typeof filename !== 'string' || !/\.(pdf|csv)$/i.test(filename)) throw new Error('Only PDF and CSV files are written here.');
  if (/\.csv$/i.test(filename)) {
    // A CSV is text: never PDF bytes under another name, nothing binary (audit N18).
    const head = Buffer.from(bytes).subarray(0, 1024).toString('latin1').replace(/^\uFEFF|^\xEF\xBB\xBF/, '');
    if (/^\s*%PDF/.test(head) || Buffer.from(bytes).includes(0)) throw new Error('That is not a CSV file, so it was not written.');
  }
  if (/\.pdf$/i.test(filename)) await modeA().checkPrintFile(bytes);
  const out = output.write(filename, bytes);
  fileAccess.allow(out);
  if (/\.pdf$/i.test(filename)) recordOutput(out, 'print-file');
  if (open) shell.openPath(out);
  return out;
});

// Stamped envelopes are written in two steps so a printable stamp never exists on disk
// without a shipment record: stage to a hidden temp file, commit the shipment, then
// finalise (rename into place) or discard if the commit failed.
// Envelopes being made right now (staged and not yet finalised or discarded, or a mode B create
// in progress). A backup restore is refused while there are any (audit N9).
const inFlight = new Set();
// The old two-step path (output:stage, db:commitShipment, output:finalize, output:discard) is
// no longer reachable from the window (audit N12): stamped envelopes are only written by
// envelope:stampA (mode A) and envelope:create (mode B), each one call in main.

const isOutputFile = (p) => typeof p === 'string' && /\.(pdf|csv)$/i.test(p) && fs.existsSync(p);
handle('output:reveal', (p) => { if (isOutputFile(p)) shell.showItemInFolder(p); });
handle('output:open', async (p) => {
  // Shipments keep their absolute path: one made on another Mac points at that Mac's folder.
  if (!isOutputFile(p)) throw new Error(`This file is not on this computer (it may have been made on another Mac): ${path.basename(String(p))}`);
  const e = await shell.openPath(p);
  if (e) throw new Error(e);
  return true;
});
handle('clipboard:write', (t) => { clipboard.writeText(String(t)); return true; });

/* ---- database passthroughs ---- */
handle('watch:dirs', () => (watchDirs ? { ...watchDirs, enabled: true } : { enabled: false }));
handle('watch:restart', () => { startWatching(); return watchDirs || null; });
handle('watch:reveal', () => { if (watchDirs) shell.openPath(watchDirs.root); });
handle('watch:done', (filePath, kind) => (watchDirs ? watcher.moveToDone(watchDirs, filePath, kind) : null));

// Settings carry the return address book too, so the Cardmarket parser in the renderer can
// tell any of the user's addresses from the recipient (renderer/lib/envelope.js).
const settingsWithAddresses = (s) => ({ ...s, return_addresses: db.listAddresses() });
handle('db:settings', () => settingsWithAddresses(db.getSettings()));
// Update consent and the cached feed change only through updates:* (the window cannot set them here).
// The output and watched folders change only through settings:chooseFolder, main's own folder
// picker (audit N35): the window cannot point them anywhere by itself.
const UPDATE_KEYS = ['update_consent', 'update_state', 'output_dir', 'watch_dir'];
handle('db:setSettings', (o) => {
  const r = db.setSettings(Object.fromEntries(Object.entries(o || {}).filter(([k]) => !UPDATE_KEYS.includes(k))));
  if ('watch_dir' in o || 'watch_enabled' in o) startWatching();
  return settingsWithAddresses(r);
});

/* ---- return addresses ---- */
handle('addresses:list', () => db.listAddresses());
handle('addresses:save', (addr) => db.saveAddress(addr));
handle('addresses:remove', (id) => db.removeAddress(Number(id)));
handle('addresses:setDefault', (id) => db.setDefaultAddress(Number(id)));

/* ---- envelope design: the user's logo and fonts (electron/design.js) ---- */
// Files live next to the database, in data/design. Main shows the picker, so the page never names a path.
const design = createDesign(path.join(db.layout(app.getPath('userData')).data, 'design'));
// 0.4.1 kept one logo; it becomes the first image of the library, with its size and on/off setting.
try { design.migrateLogo(db.getSettings()); } catch (e) { console.error('[design] logo migration failed', e.message); }
async function pickOne(title, name, extensions) {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [{ name, extensions }] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
}
handle('design:info', () => design.info());
// A scripted run (throwaway data only) takes the repo's own test files instead of showing a picker.
const scriptedFile = (which) => (process.env.SS_AUTOTEST && process.env.SS_USER_DATA && which === 'fixture');
handle('design:addImage', async (which) => {
  const f = scriptedFile(which) ? path.join(__dirname, '..', 'build', 'icon.png') : await pickOne('Choose an image (logo, QR code)', 'Images', ['png', 'jpg', 'jpeg']);
  return f ? design.addImage(f) : null;
});
handle('design:updateImage', (id, patch) => design.updateImage(String(id), patch && typeof patch === 'object' ? patch : {}));
handle('design:removeImage', (id) => design.removeImage(String(id)));
handle('design:addFont', async (which) => {
  const f = scriptedFile(which) ? path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf')
    : await pickOne('Choose a font file', 'Fonts', ['ttf', 'otf']);
  return f ? design.addFont(f) : null;
});
handle('design:removeFont', (id) => {
  const info = design.removeFont(String(id));
  // An address block that used the removed font goes back to Helvetica.
  const s = db.getSettings(), back = {};
  for (const k of ['font_sender', 'font_recipient']) if (s[k] === `file:${id}`) back[k] = 'Helvetica';
  if (Object.keys(back).length) db.setSettings(back);
  return info;
});

/* ---- create an envelope (mode B) ---- */
const modeB = createModeB({ db, output, design });
handle('envelope:sizes', () => modeB.sizes());
handle('envelope:preview', (spec) => modeB.preview(spec));
let modeAInstance = null;
const modeA = () => (modeAInstance ||= createModeA({ db, output }));
// Mode A in one call (audit H5): compose, validate, check codes, stage, record, finalise.
handle('envelope:stampA', async (spec) => {
  const token = Symbol('stampA');
  inFlight.add(token);
  try { const r = await modeA().stampEnvelope(spec); fileAccess.allow(r.outputPath); recordOutput(r.outputPath, 'envelope'); return r; }
  finally { inFlight.delete(token); }
});
handle('envelope:create', async (spec) => {
  const token = Symbol('create');
  inFlight.add(token);
  try { const r = await modeB.create(spec); fileAccess.allow(r.outputPath); recordOutput(r.outputPath, 'envelope'); return r; }
  finally { inFlight.delete(token); }
});

/* ---- bulk envelopes (v0.4.1, docs/IPC.md) ---- */
// Many mode B envelopes from a CSV or a spreadsheet paste. Each row goes through modeB.create.
let bulkInstance = null, bulkRunning = false;
const bulkMaker = () => (bulkInstance ||= bulk.createBulk({
  modeB, db, output, checkPrintFile: (bytes) => modeA().checkPrintFile(bytes), pdflib: require('pdf-lib') }));
handle('bulk:parse', (input) => bulk.parse(input instanceof Uint8Array || typeof input === 'string' ? input : new Uint8Array(input || [])));
handle('bulk:preview', (rows, opts) => bulkMaker().preview(rows, opts || {}));
handle('bulk:create', async (rows, opts) => {
  if (bulkRunning) throw new Error('A batch is already being made.');
  bulkRunning = true;
  const token = Symbol('bulk');
  inFlight.add(token);
  try {
    const r = await bulkMaker().create(rows, opts || {});
    for (const x of r.results) if (x.ok) { fileAccess.allow(x.outputPath); recordOutput(x.outputPath, 'envelope'); }
    if (r.mergedPath) { fileAccess.allow(r.mergedPath); recordOutput(r.mergedPath, 'print-file'); }
    return r;
  } finally { inFlight.delete(token); bulkRunning = false; }
});

/* ---- printing (v0.4.1, electron/print.js) ---- */
// Scripted runs see one fake printer and never send a job, so a test never prints on paper.
const SCRIPTED_PRINTER = 'Scripted test printer';
let chromiumPrinter = null;
const chromium = () => (chromiumPrinter ||= createChromiumPrinter({
  BrowserWindow, pageFile: path.join(__dirname, '..', 'renderer', 'print.html') }));
async function listPrinters() {
  if (process.env.SS_AUTOTEST) return [{ name: SCRIPTED_PRINTER, displayName: SCRIPTED_PRINTER, isDefault: true }];
  if (!win || win.isDestroyed()) return [];
  return printing.listPrinters(await win.webContents.getPrintersAsync());
}
const runLp = (args) => new Promise((resolve, reject) => {
  execFile('lp', args, { timeout: 30000 }, (err, stdout, stderr) => {
    if (err) reject(new Error(`The printer did not take the job: ${String(stderr || err.message).trim().slice(0, 200)}`));
    else resolve(String(stdout));
  });
});
handle('print:printers', () => listPrinters());

// Tray, paper type and paper size (electron/printmedia.js). Read once per printer per session.
const SCRIPTED_MEDIA = { trays: { keys: ['InputSlot'], def: 'Auto', choices: [{ value: 'Auto', label: 'Auto Select' }, { value: 'Rear', label: 'Rear Paper Feeder' }] },
  types: { keys: ['MediaType'], def: 'Plain', choices: [{ value: 'Plain', label: 'Plain paper' }, { value: 'Envelope', label: 'Envelope' }] },
  sizes: [{ value: 'EnvC6', label: 'Envelope C6', w: 323.2, h: 459.2 }] };
const mediaCache = new Map();
const runFile = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 30000, windowsHide: true, ...opts }, (err, stdout, stderr) => {
    if (err) reject(new Error(String(stderr || err.message).trim().slice(0, 300))); else resolve(String(stdout));
  });
});
async function readMedia(printer) {
  if (process.env.SS_AUTOTEST) return SCRIPTED_MEDIA;
  if (process.platform === 'win32') {
    const json = await runFile('powershell.exe', printMedia.psArgs(printMedia.WIN_CAPS_SCRIPT), { env: { ...process.env, SNS_PRINTER: printer } });
    return printMedia.mediaFromWindows(json);
  }
  const ppd = path.join('/etc/cups/ppd', `${path.basename(printer)}.ppd`);
  try { return printMedia.mediaFromOptions(printMedia.parsePpd(fs.readFileSync(ppd, 'latin1'))); } catch { /* no readable PPD */ }
  return printMedia.mediaFromOptions(printMedia.parseLpoptions(await runFile('lpoptions', ['-p', printer, '-l'])));
}
async function mediaFor(printer) {
  if (!mediaCache.has(printer)) {
    try { mediaCache.set(printer, await readMedia(printer)); }
    catch (e) { console.error('print:media', e.message); return { trays: null, types: null, sizes: [] }; }
  }
  return mediaCache.get(printer);
}
const savedMedia = () => { try { return JSON.parse(db.getSettings().printer_media || '{}') || {}; } catch { return {}; } };
handle('print:media', async (printer) => {
  const p = String(printer || '');
  if (!(await listPrinters()).some(x => x.name === p)) throw new Error(`Printer not found: ${p.slice(0, 80)}`);
  return { ...printMedia.forWindow(await mediaFor(p)), saved: savedMedia()[p] || null };
});

/** The PDF page size shared by every file's first page, or null when they differ. */
async function sharedPageSize(paths) {
  const pdflib = require('pdf-lib');
  let size = null;
  for (const f of paths) {
    const d = await pdflib.PDFDocument.load(fs.readFileSync(f), { updateMetadata: false });
    const { width, height } = d.getPage(0).getSize();
    if (size && (Math.abs(size.w - width) > 1 || Math.abs(size.h - height) > 1)) return null;
    size = { w: width, h: height };
  }
  return size;
}

// Windows: the printer's PrintTicket is changed for the job and put back after. The original is saved
// first, with the printer's name, so a crash mid-print is put right at the next launch.
const ticketBackup = () => path.join(db.layout(app.getPath('userData')).data, 'print-ticket-backup');
async function restoreTicket() {
  const meta = `${ticketBackup()}.json`;
  if (!fs.existsSync(meta)) return;
  const { printer } = JSON.parse(fs.readFileSync(meta, 'utf8'));
  await runFile('powershell.exe', printMedia.psArgs(printMedia.WIN_RESTORE_SCRIPT), { env: { ...process.env, SNS_PRINTER: printer, SNS_SAVE: `${ticketBackup()}.xml` } });
  fs.rmSync(meta, { force: true }); fs.rmSync(`${ticketBackup()}.xml`, { force: true });
}
async function withTicket(printer, features, fn) {
  if (!Object.keys(features).length) return fn();
  await restoreTicket();
  fs.writeFileSync(`${ticketBackup()}.json`, JSON.stringify({ printer }));
  try {
    await runFile('powershell.exe', printMedia.psArgs(printMedia.WIN_APPLY_SCRIPT),
      { env: { ...process.env, SNS_PRINTER: printer, SNS_SAVE: `${ticketBackup()}.xml`, SNS_FEATURES: JSON.stringify(features) } });
  } catch (e) {
    await restoreTicket().catch(() => {});
    throw new Error(`Could not set the tray or paper type: ${e.message}`);
  }
  try { return await fn(); } finally { await restoreTicket().catch(e => console.error('print: restoring the printer settings failed', e.message)); }
}
if (process.platform === 'win32') app.whenReady().then(() => restoreTicket()).catch(e => console.error('print: restoring the printer settings failed', e.message));
const isAppOutput = (real, sha, given) => !!(db.isAppOutput(real, sha) || db.isAppOutput(given, sha));
// One print at a time (audit N41): a second request waits, so two cannot both pass the
// "printed before" check.
let printChain = Promise.resolve();
const oneAtATime = (fn) => { const run = printChain.then(fn, fn); printChain = run.catch(() => {}); return run; };
handle('print:files', (paths, opts) => oneAtATime(() => printFiles(paths, opts)));
async function printFiles(paths, opts) {
  const o = opts || {};
  // Only files this app made, one copy, only used stamps, and no stamp printed before without an
  // explicit reprint (audits N35, N36): electron/print.js planPrint.
  const { files, options, alreadyPrinted } = await printing.planPrint(paths, o, {
    printers: await listPrinters(), isMade: isAppOutput,
    codesIn: (bytes) => modeA().checkPrintFile(bytes), earlierPrints: db.earlierPrints });
  const method = printing.methodFor(process.platform);
  // Tray and paper type: only the printer's own choices; the paper size matching the envelope (CUPS).
  const media = await mediaFor(options.printer);
  const choice = { tray: o.tray || '', type: o.type || '' };
  const winJob = method === 'chromium' ? printMedia.winFeatures(media, choice) : null;
  const size = method === 'cups' ? await sharedPageSize(files.map(f => f.path)) : null;
  const mediaArgs = method === 'cups'
    ? printMedia.lpMediaArgs(media, { ...choice, pageSize: size ? printMedia.matchPageSize(media.sizes, size.w, size.h) : null })
    : [];
  const remember = () => db.setSettings({ printer_media: JSON.stringify({ ...savedMedia(), [options.printer]: choice }) });
  const reprint = alreadyPrinted.length > 0;
  const plan = { method, printer: options.printer, copies: options.copies, files: files.length, tray: choice.tray, type: choice.type };
  if (reprint && o.reprint !== true) return { ...plan, sent: false, alreadyPrinted };
  // Logged before it is sent (audit N41); marked sent, or failed with the reason.
  const log = (f) => db.logPrint({ path: f.path, sha256: f.sha256, codes: f.codes, printer: options.printer, copies: options.copies, reprint });
  const sendAll = async (ids, send) => {
    try { const r = await send(); ids.forEach(id => db.markPrint(id, 'sent')); return r; }
    catch (e) { ids.forEach(id => db.markPrint(id, 'failed', e.message)); throw e; }
  };
  // Scripted runs never send a job; the print is still logged so the reprint rule can be tested.
  const lp = () => printing.lpArgs({ ...options, media: mediaArgs, files: files.map(f => f.path) });
  if (process.env.SS_AUTOTEST) {
    await sendAll(files.map(log), async () => null);
    remember();
    return { ...plan, sent: false, reprint, lpArgs: method === 'cups' ? lp() : null, winFeatures: winJob };
  }
  if (method === 'cups') {
    const job = await sendAll(files.map(log), async () => printing.lpJobId(await runLp(lp())));
    remember();
    return { ...plan, sent: true, reprint, job };
  }
  await withTicket(options.printer, winJob, async () => {
    for (const f of files) await sendAll([log(f)], () => chromium().printFile(f.path, { deviceName: options.printer, copies: options.copies }));
  });
  remember();
  return { ...plan, sent: true, reprint };
}
// Scripted runs only: the Windows print path into a PDF, so test:ui can measure its page size.
handle('autotest:printGeometry', async (file) => {
  if (!process.env.SS_AUTOTEST || !process.env.SS_USER_DATA) throw new Error('Scripted runs only.');
  const [{ path: real }] = printing.printableFiles([file], isAppOutput);
  const pdflib = require('pdf-lib');
  const src = await pdflib.PDFDocument.load(fs.readFileSync(real), { updateMetadata: false });
  const jobs = await chromium().printToPdf(real);
  const printed = [];
  for (const j of jobs) {
    const d = await pdflib.PDFDocument.load(j.bytes);
    for (const p of d.getPages()) printed.push(p.getSize());
  }
  return { source: src.getPages().map(p => p.getSize()), printed, drawnPx: jobs.map(j => j.size.px) };
});

/* ---- Blackcore Supply link ---- */
async function openSite(input) {
  // Named targets only (v0.4): home, supplies, tools, community, update, /downloads/#<tool>.
  const url = siteTarget(input, { updatePage: getUpdates().status().page });
  if (url instanceof Error) throw url;
  // A scripted run checks the address but never opens a browser.
  if (process.env.SS_AUTOTEST) return { url, opened: false };
  await shell.openExternal(url);
  return { url, opened: true };
}
handle('site:open', (p) => openSite(p));

/* ---- terms ---- */
handle('terms:status', () => db.termsStatus(TERMS_VERSION));
handle('terms:accept', (version) => { const r = db.acceptTerms(version, TERMS_VERSION); startWatching(); return r; });
handle('db:products', () => db.listProducts());
handle('db:updateProduct', (id, f) => db.updateProduct(id, f));
handle('db:stamps', (f) => db.listStamps(f));
handle('db:stampSummary', () => db.stampSummary());
// Crop check (audit N1): the renderer renders each stamp's cut and reports; main only stores
// the result. A stamp is reservable only once it has passed.
handle('crop:pending', () => db.cropPending());
handle('crop:setVerified', (results) => db.setCropVerified(results));
handle('db:getStamp', (id) => db.getStamp(id));
handle('db:reserveStamp', (pid) => db.reserveStamp(pid));
handle('db:reserveStampById', (id) => db.reserveStampById(id));
handle('db:releaseStamps', (ids) => db.releaseStamps(ids));
handle('db:voidStamp', (id, r) => db.voidStamp(id, r));
handle('db:restoreStamp', (id) => db.restoreStamp(id));
handle('db:shipments', (f) => db.searchShipments(f));
handle('db:shipment', (id) => db.getShipment(id));
handle('db:updateShipment', (id, f) => db.updateShipment(id, f));
handle('db:setArrived', (id, v) => db.setArrived(id, v));
handle('db:dashboard', () => db.dashboard());
handle('db:sheets', () => db.listSheets());
handle('app:countries', () => {
  const { COUNTRIES, EU } = require('./postage');
  return { countries: COUNTRIES, eu: [...EU] };
});
handle('app:paths', () => ({ ...paths, output_dir: db.getSettings().output_dir }));
handle('app:info', () => ({
  name: APP_TITLE, version: app.getVersion(), platform: process.platform,
  migration, startup, autotest: !!process.env.SS_AUTOTEST,
}));
handle('db:shipmentStamps', (id) => db.getShipment(id));
handle('backup:now', (reason) => db.backup(reason === 'batch' ? 'batch' : 'manual'));
handle('backup:list', () => db.listBackups());
// Restore in the app, not by copying files (audit H1): the used-codes ledger is applied, so a
// stamp printed after the backup was taken stays used. The window reloads afterwards so no
// screen keeps stamps from before the restore.
handle('backup:restore', (name) => {
  if (typeof name !== 'string' || !/^stampnship-[\w-]+\.db$/.test(name)) throw new Error('That backup was not found.');
  if (inFlight.size) throw new Error('Envelopes are being made right now. Wait until they are done, then restore.');
  const r = db.restoreBackup(name);
  paths = db.getPaths();
  setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.reload(); }, 300);
  return r;
});
handle('backup:reveal', () => shell.openPath(paths.backups));
