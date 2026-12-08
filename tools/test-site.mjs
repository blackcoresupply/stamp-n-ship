// The Blackcore Supply links (v0.4): named targets, a tool's /downloads/#<id> entry and the
// update's download page; nothing else, and never a tracking parameter. Plain Node.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { siteTarget, SITE_ORIGIN, TARGETS, TARGET_NAMES } = require('../electron/site.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const PAGE = 'https://blackcoresupply.com/downloads/#stamp-n-ship';

const allowed = [
  ['home', 'https://blackcoresupply.com/'],
  ['supplies', 'https://blackcoresupply.com/#shop'],
  ['tools', 'https://blackcoresupply.com/downloads/'],
  ['community', 'https://www.reddit.com/r/blackcoresupply/'],
  ['update', PAGE],
  ['/downloads/#stamp-n-ship', 'https://blackcoresupply.com/downloads/#stamp-n-ship'],
  ['https://blackcoresupply.com/downloads/#inkdial', 'https://blackcoresupply.com/downloads/#inkdial'],
  ['https://blackcoresupply.com/', 'https://blackcoresupply.com/'],
  ['https://www.reddit.com/r/blackcoresupply/', 'https://www.reddit.com/r/blackcoresupply/'],
];
for (const [input, want] of allowed) {
  const got = siteTarget(input, { updatePage: PAGE });
  check(`opens ${JSON.stringify(input)}`, got === want, String(got));
}
check('the named targets are exactly home, supplies, tools, community and update',
  JSON.stringify(TARGET_NAMES) === JSON.stringify(['home', 'supplies', 'tools', 'community', 'update']));

const refused = [
  undefined, '', '/', '/tools/stamp-n-ship', '/legal/terms.html', 'https://blackcoresupply.com', 'https://blackcoresupply.com/privacy',
  'HOME', 'shop', 'reddit', 'constructor', '__proto__', 'toString', 'hasOwnProperty',
  'http://blackcoresupply.com/', 'https://www.blackcoresupply.com/', 'https://shop.blackcoresupply.com/',
  'https://blackcoresupply.com.evil.example/', 'https://evil.example/', 'https://blackcoresupply.com@evil.example/',
  'https://user:pw@blackcoresupply.com/', 'https://blackcoresupply.com:8443/', '//evil.example/x',
  'https://www.reddit.com/r/other/', 'https://www.reddit.com/r/blackcoresupply/?utm_source=app', 'https://reddit.com/r/blackcoresupply/',
  '/?utm_source=app', '/#section', '/../etc/passwd', 'javascript:alert(1)', 'file:///etc/passwd', 'mailto:x@example.com',
  '/x'.repeat(150), 42, {}, ['home'],
  '/downloads/#a b', '/downloads/#x?y', '/other/#tool', '/downloads/#', '/downloads/#UPPER',
  '/downloads#tool', '/downloads/#tool#again', '/downloads/?ref=app#tool', '/downloads/#' + 'a'.repeat(41),
  '/downloads/#tool/../x', 'https://evil.example/downloads/#tool',
];
for (const input of refused) {
  const got = siteTarget(input, { updatePage: PAGE });
  check(`refuses ${JSON.stringify(input === undefined ? 'undefined' : input).slice(0, 60)}`, got instanceof Error, String(got));
}
for (const page of [null, '', 'https://evil.example/', 'http://blackcoresupply.com/downloads/', 'https://blackcoresupply.com/downloads/?ref=app',
  'https://www.reddit.com/r/blackcoresupply/']) {
  check(`'update' refuses a download page off blackcoresupply.com: ${JSON.stringify(page)}`, siteTarget('update', { updatePage: page }) instanceof Error);
}
check('the origin is exactly the one in the brief', SITE_ORIGIN === 'https://blackcoresupply.com');
check('no target carries a query string or tracking', Object.values(TARGETS).every(u => !u.includes('?')));
check('every target is https on blackcoresupply.com, except the community page on www.reddit.com',
  Object.entries(TARGETS).every(([k, u]) => u.startsWith(k === 'community' ? 'https://www.reddit.com/r/blackcoresupply/' : 'https://blackcoresupply.com/')));

/* the window sends nothing: spellchecker off, network blocked (static checks on main.js) */
import fs from 'node:fs';
const mainSrc = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
check('the spellchecker is off in the window (no dictionary downloads)', /spellcheck:\s*false/.test(mainSrc)
  && mainSrc.includes('setSpellCheckerEnabled(false)'));
check('the window session cancels every http(s)/ws request', /onBeforeRequest\(\{ urls: \['http:\/\/\*\/\*', 'https:\/\/\*\/\*'/.test(mainSrc)
  && mainSrc.includes('cancel: true'));

/* licence notices: every file exists and is packed into Resources/licenses */
const { NOTICES, list } = require('../electron/licenses.js');
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
check('every licence notice is found', list().every(n => n.available), list().filter(n => !n.available).map(n => n.id).join(' '));
check('the Chromium, Electron and pdf.js font/cmap notices are listed',
  ['electron', 'chromium', 'pdfjs', 'pdfjs-foxit', 'pdfjs-liberation', 'pdfjs-cmaps'].every(id => NOTICES.some(n => n.id === id)));
check('every notice is copied into the app (build.extraResources)', NOTICES.every(n =>
  (pkg.build.extraResources || []).some(r => r.from === n.src && r.to === 'licenses/' + n.file)));
check('N25: main lists the Archivo typeface, so its list covers everything shipped',
  NOTICES.some(n => n.id === 'archivo' && n.license === 'OFL-1.1'));
check('the licence holder is Blackcore Supply', pkg.author === 'Blackcore Supply'
  && fs.readFileSync(new URL('../LICENSE', import.meta.url), 'utf8').includes('Copyright (c) 2026 Blackcore Supply'));

/* audit S2: the window reads only files it was given; S3: window hardening (static) */
{
  const os = await import('node:os');
  const path = await import('node:path');
  const { createFileAccess } = require('../electron/fileaccess.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-fa-'));
  const ok = path.join(dir, 'envelope-1.pdf'), other = path.join(dir, 'secret.pdf'), txt = path.join(dir, 'notes.txt');
  for (const f of [ok, other, txt]) fs.writeFileSync(f, '%PDF-1.4');
  const fa = createFileAccess({ maxBytes: 100 });
  const refuses = (list) => { try { fa.readMany(list); return false; } catch { return true; } };
  fa.allow([ok, txt]);
  check('S2: a file that was offered is read', fa.readMany([ok])[0].bytes.length === 8);
  check('S2: any other file is refused', refuses([other]) && refuses(['/etc/passwd']) && refuses([path.join(dir, '..', path.basename(dir), 'secret.pdf')]));
  check('S2: only PDFs, even if offered', refuses([txt]));
  check('S2: a folder or a missing file is refused', (fa.allow([dir + '.pdf']), refuses([dir + '.pdf'])));
  fs.writeFileSync(ok, Buffer.alloc(200));
  check('S2: an oversized file is refused', refuses([ok]));
  check('S2: not a list, or a huge list, is refused', refuses('x') && refuses(new Array(501).fill(ok)));
  const win = createFileAccess({ platform: 'win32' });
  win.allow(['C:\\Users\\Alex\\Downloads\\x.pdf']);
  check('W2-style: on Windows the case of a path does not matter', win.has('c:\\users\\alex\\downloads\\X.PDF'));
  fs.rmSync(dir, { recursive: true, force: true });

  check('S3: the renderer is sandboxed, without webviews', /sandbox:\s*true/.test(mainSrc) && /webviewTag:\s*false/.test(mainSrc));
  check('S3: navigation only to the exact index.html', mainSrc.includes("url.split('#')[0] === home") && mainSrc.includes('e.preventDefault()'));
  check('S3: webviews blocked and every permission request denied', mainSrc.includes("'will-attach-webview'")
    && mainSrc.includes('setPermissionRequestHandler((_wc, _perm, cb) => cb(false))') && mainSrc.includes('setPermissionCheckHandler(() => false)'));
  check('S2: sheet bytes only for imported sheets, file reads only through the allowlist',
    mainSrc.includes("handle('sheet:bytes', (idOrPath) => fs.readFileSync(db.sheetFile(idOrPath)))")
    && mainSrc.includes("handle('file:readMany', (list) => fileAccess.readMany(list))"));
  check('L1: spellchecker languages cleared and dictionary downloads pointed nowhere',
    mainSrc.includes('setSpellCheckerLanguages([])') && mainSrc.includes("setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/')"));
  const preloadSrc = fs.readFileSync(new URL('../electron/preload.js', import.meta.url), 'utf8');
  check('S2: dropped files are reported from the preload, real drops only', preloadSrc.includes("window.addEventListener('drop'")
    && preloadSrc.includes('e.isTrusted') && preloadSrc.includes("ipcRenderer.send('file:dropped'"));
}

/* audit W2: inbox membership on Windows ignores case; P3: renderer console only when debugging */
{
  const { isInside } = require('../electron/watcher.js');
  check('W2: a file in the inbox counts whatever the case of the path on Windows',
    isInside('C:\\Users\\Alex\\Downloads\\Stamp\'n\'Ship\\2 - Envelopes to stamp', 'c:\\users\\alex\\downloads\\stamp\'n\'ship\\2 - envelopes to stamp\\envelope-1.pdf', 'win32'));
  check('W2: ... but not a file next to it or above it', !isInside('/a/inbox', '/a/inbox-other/x.pdf', 'linux') && !isInside('/a/inbox', '/a/x.pdf', 'linux') && !isInside('/a/inbox', '/a/inbox', 'linux'));
  check('W2: case still matters on macOS and Linux paths as given', !isInside('/a/Inbox', '/a/inbox/x.pdf', 'linux'));
  check('P3: renderer console is forwarded only with SS_DEVTOOLS or in a scripted run',
    /if \(process\.env\.SS_DEVTOOLS \|\| process\.env\.SS_AUTOTEST\) \{\n(    \/\/[^\n]*\n)*    win\.webContents\.on\('console-message'/.test(mainSrc)
    && (mainSrc.match(/on\('console-message'/g) || []).length === 1);
}

check('K4: the watched folder starts only after the Terms are accepted, and accepting starts it',
  mainSrc.includes('if (!db.termsStatus(TERMS_VERSION).accepted) { watchDirs = null; return; }')
  && /handle\('terms:accept'[^\n]*startWatching\(\)/.test(mainSrc));

{
  const preload = fs.readFileSync(new URL('../electron/preload.js', import.meta.url), 'utf8');
  check('N12: the old two-step path is not reachable from the window',
    !/handle\('(output:stage|output:finalize|output:discard|db:commitShipment)'/.test(mainSrc)
    && !/'(output:stage|output:finalize|output:discard|db:commitShipment)'/.test(preload));
  check('N13: the console-message handler reads the event fields', mainSrc.includes('e.lineNumber') && mainSrc.includes('e.sourceId'));
}

{
  // N19: the shipped third-party list matches the current lockfile, and each package has a notice
  const { thirdParty } = await import('./gen-third-party.mjs');
  const committed = JSON.parse(fs.readFileSync(new URL('../electron/third-party.json', import.meta.url), 'utf8'));
  check('N19: electron/third-party.json matches package-lock.json (run node tools/gen-third-party.mjs if not)',
    JSON.stringify(committed) === JSON.stringify(thirdParty()));
  check('N19: no excluded package is listed (@napi-rs)', !committed.some(p => p.name.startsWith('@napi-rs/')));
  const ids = { 'better-sqlite3': 'better-sqlite3', 'pdf-lib': 'pdf-lib', 'pdfjs-dist': 'pdfjs', 'node-addon-api': 'node-addon-api',
    pako: 'pako', tslib: 'tslib', '@pdf-lib/standard-fonts': 'pdf-lib-standard-fonts', '@pdf-lib/upng': 'pdf-lib-upng', '@pdf-lib/fontkit': 'pdf-lib-fontkit' };
  check('N19: every shipped package has its licence notice in the app', committed.every(p => NOTICES.some(n => n.id === ids[p.name])),
    committed.filter(p => !NOTICES.some(n => n.id === ids[p.name])).map(p => p.name).join(' '));
  // N27: and the other way: every notice is a shipped package or a component of one that ships.
  const components = new Set(['stampnship', 'electron', 'chromium', 'pdfjs-foxit', 'pdfjs-liberation', 'pdfjs-cmaps', 'archivo']);
  const shippedIds = new Set(committed.map(p => ids[p.name]));
  const stray = NOTICES.filter(n => !shippedIds.has(n.id) && !components.has(n.id)).map(n => n.id);
  check('N27: every licence notice is for something the app ships', !stray.length, stray.join(' '));
  check('N27: no notice is listed twice', new Set(NOTICES.map(n => n.id)).size === NOTICES.length);
  const legalSrc = fs.readFileSync(new URL('../renderer/ui/legal.js', import.meta.url), 'utf8');
  check('N27: the Licences screen lists only main\'s notices (no generated list appended)',
    !legalSrc.includes('notices.js') && !fs.existsSync(new URL('../renderer/assets/licences/notices.js', import.meta.url))
    && legalSrc.includes('api.licenses.list()'));
}

{
  // 0.3.0 release fix: an unsealed signature made Finder and Launchpad refuse the app on Apple Silicon.
  const mac = pkg.build.mac || {};
  check('macOS builds are ad-hoc signed by electron-builder (identity "-"), after the afterPack hook',
    mac.identity === '-' && pkg.build.afterPack === 'build/after-pack.cjs');
  check('ad-hoc builds leave hardened runtime off (it would need disable-library-validation)', mac.hardenedRuntime === false);
  // v0.4: npm run release never uploads (electron-builder treats an npm "release" script as publish).
  const releaseSrc = fs.readFileSync(new URL('./release.mjs', import.meta.url), 'utf8');
  check('builds never publish: build.publish is null and release.mjs passes --publish never',
    'publish' in pkg.build && pkg.build.publish === null && releaseSrc.includes("'--publish', 'never'"));
  const verify = fs.readFileSync(new URL('./verify-release.mjs', import.meta.url), 'utf8');
  check('verify-release checks each mac app and each dmg with codesign --verify --deep --strict',
    verify.includes("'--verify', '--deep', '--strict'") && verify.includes("'attach', '-nobrowse', '-readonly'"));
}

{
  // 0.3.0 release fix: a folder from another Mac made start-up throw before the window opened.
  const ready = mainSrc.slice(mainSrc.indexOf('app.whenReady()'), mainSrc.indexOf('function startupStep'));
  const afterInit = ready.slice(ready.indexOf('paths = db.init(userData)'), ready.indexOf('createWindow()'));
  check('start-up after the database opens runs only through startupStep, so the window always opens',
    afterInit.length > 0 && !/fs\.mkdirSync|db\.setSettings|legacy\./.test(afterInit.replace(/startupStep\([^\n]*\n?/g, '')));
  check('start-up moves folders this user cannot use (folders.repointUnusableFolders), and a failure before the window is shown',
    mainSrc.includes('folders.repointUnusableFolders(') && /\}\)\.catch\(\(e\) => \{[\s\S]{0,200}showErrorBox/.test(mainSrc));
}

{
  // v0.4 update checks: the app's only own request is the update feed, from electron/updates.js.
  const dir = new URL('../electron/', import.meta.url);
  const requesters = fs.readdirSync(dir).filter(f => f.endsWith('.js'))
    .filter(f => /require\(['"](https?|net|tls|undici)['"]\)|\bnet\.(request|fetch)\b|\bfetch\(|electron'\)\.net\b/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
  check('v0.4: only electron/updates.js makes a web request', JSON.stringify(requesters) === JSON.stringify(['updates.js']), requesters.join(' '));
  check('v0.4: the window session still cancels every web request (no exception for the feed)',
    /onBeforeRequest\(\{ urls: \['http:\/\/\*\/\*', 'https:\/\/\*\/\*'/.test(mainSrc) && !/onBeforeRequest[\s\S]{0,300}updates\.json/.test(mainSrc));
  check('v0.4: the window cannot set update consent through the settings call',
    /UPDATE_KEYS = \['update_consent', 'update_state', 'output_dir', 'watch_dir'\]/.test(mainSrc) && mainSrc.includes('!UPDATE_KEYS.includes(k)'));
  check('v0.4.1 (audit N35): output and watched folders change only through main\'s picker (settings:chooseFolder)',
    /handle\('settings:chooseFolder'/.test(mainSrc) && /UPDATE_KEYS = \[[^\]]*'output_dir', 'watch_dir'\]/.test(mainSrc));
  check('v0.4: a scripted run never reaches the network for updates',
    /process\.env\.SS_AUTOTEST \? async \(\) => \{ throw/.test(mainSrc));
}

check('the scripted old-envelopes folder works only in a scripted run with a throwaway data folder',
  mainSrc.includes('process.env.SS_AUTOTEST && process.env.SS_USER_DATA && process.env.SS_AUTOTEST_EXPOSED_DIR'));

check('N23: the single-instance lock is taken before the database is opened, and a second launch exits',
  mainSrc.indexOf('app.requestSingleInstanceLock()') > 0
  && mainSrc.indexOf('app.requestSingleInstanceLock()') < mainSrc.indexOf('db.init(')
  && mainSrc.indexOf('app.requestSingleInstanceLock()') < mainSrc.indexOf('app.whenReady()')
  && /if \(!IS_PRIMARY\) \{[\s\S]{0,200}app\.exit\(0\)/.test(mainSrc) && mainSrc.includes("app.on('second-instance'"));
check('X4: packaged builds have no developer tools and no reload menu unless SS_DEVTOOLS',
  mainSrc.includes('const DEVTOOLS = !app.isPackaged || !!process.env.SS_DEVTOOLS') && mainSrc.includes('devTools: DEVTOOLS')
  && mainSrc.includes('Menu.setApplicationMenu(null)') && !/role: '(reload|forceReload|toggleDevTools|viewMenu)'/.test(mainSrc));
check('N18: a CSV must be text, never PDF bytes', mainSrc.includes("That is not a CSV file, so it was not written."));

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
