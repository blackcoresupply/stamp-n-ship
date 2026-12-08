// Check what the release builds in dist/ actually ship:
//   npm run verify-release                 (this checkout's dist/)
//   node tools/verify-release.mjs --dist <folder>
// For each build (macOS arm64, macOS x64, Windows x64) it lists app.asar and fails if the app
// carries anything but electron/, renderer/, node_modules/ and package.json at its top level, or,
// anywhere, tools, fixtures, docs, tests, databases, real stamp sheets (Etiquette_Mtel*) or
// Cardmarket envelopes (envelope-*). It checks there is exactly one native SQLite binary, for the
// build's own platform and architecture, both in the asar index and on disk (`file`), and that
// SHA256SUMS.txt matches the installers. It also checks each build is the right code (audit N26):
// the v0.3.0 interface files are there, and every file under electron/ and renderer/ in the asar
// is byte-identical to the commit SHA256SUMS.txt names (git blob hashes, both ways), so a build
// from another branch or from uncommitted changes fails. A file the commit's package.json ships
// through build.extraResources into licenses/ (the Archivo licence) is not in the asar: it counts
// as present only when that copy under Resources/licenses/ has the commit's exact bytes.
// Each macOS app, in dist/ and inside each .dmg (mounted read-only), must pass
// `codesign --verify --deep --strict`: an app whose signature does not seal its resources is
// refused by Finder and Launchpad on Apple Silicon even though its binary starts from a shell.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
// --dist <folder> checks another checkout's dist/ (its commit is looked up in that checkout).
const distArg = process.argv.indexOf('--dist');
const DIST = distArg > 0 ? path.resolve(process.argv[distArg + 1])
  : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const BUILDS = [
  { label: 'macOS arm64', dir: 'mac-arm64', res: "Stamp'n'Ship.app/Contents/Resources", native: 'darwin-arm64.node', file: /^Mach-O 64-bit bundle arm64/ },
  { label: 'macOS x64', dir: 'mac', res: "Stamp'n'Ship.app/Contents/Resources", native: 'darwin-x64.node', file: /^Mach-O 64-bit bundle x86_64/ },
  { label: 'Windows x64', dir: 'win-unpacked', res: 'resources', native: 'win32-x64.node', file: /^PE32\+ executable \(DLL\).*x86-64.*Windows/ },
];
const TOP = new Set(['electron', 'renderer', 'node_modules', 'package.json']);
const FORBIDDEN = [
  [/^\/(tools|docs|test|tests|fixtures|dist|build|\.claude)(\/|$)/, 'development folder'],
  [/\/fixtures\//, 'test fixtures'],
  [/\.(db|db-wal|db-shm|sqlite)$/i, 'database file'],
  [/Etiquette_Mtel[^/]*$/i, 'real stamp sheet'],
  [/\/envelope-\d+[^/]*\.pdf$/i, 'Cardmarket envelope'],
  [/\/CLAUDE\.md$/, 'project notes'],
  [/\/used-codes\.log$|\.stampnship-used-codes\.log$/, 'used-codes record'],
  [/\/printed-codes\.log$/, 'printed-codes record'],
];

// Files only the v0.3.0 interface has (the developer branch's old UI lacks them).
const REQUIRED = ['/renderer/ui/chrome.js', '/renderer/ui/legal.js'];
const ROOT = path.join(DIST, '..');
const SUMS = path.join(DIST, 'SHA256SUMS.txt');

let failures = 0;
const fail = (m) => { console.log(`FAIL ${m}`); failures++; };
const ok = (m) => console.log(`ok   ${m}`);

/** The commit SHA256SUMS.txt says the builds come from, and git's blob hash of every tracked app file in it. */
function builtFrom() {
  if (!fs.existsSync(SUMS)) return null;
  const m = fs.readFileSync(SUMS, 'utf8').match(/built from commit (\S+)( WITH UNCOMMITTED CHANGES)?/);
  if (!m) { fail('SHA256SUMS.txt does not name the commit the builds come from'); return null; }
  if (m[2]) { fail(`built from commit ${m[1]} WITH UNCOMMITTED CHANGES: rebuild from a clean tree`); return null; }
  let out;
  try { out = execFileSync('git', ['-C', ROOT, 'ls-tree', '--full-tree', '-r', m[1], '--', 'electron', 'renderer']).toString(); }
  catch { fail(`commit ${m[1]} from SHA256SUMS.txt is not in this checkout`); return null; }
  const blobs = new Map();
  for (const line of out.split('\n').filter(Boolean)) {
    const [meta, file] = line.split('\t');
    blobs.set('/' + file, meta.split(' ')[2]);
  }
  return { commit: m[1], blobs, licenceCopies: licenceCopies(m[1]) };
}

/** '/<from>' -> '<to>' for the commit's extraResources entries that copy an app file into licenses/. */
function licenceCopies(commit) {
  let extra = [];
  try { extra = JSON.parse(execFileSync('git', ['-C', ROOT, 'show', `${commit}:package.json`]).toString()).build?.extraResources || []; }
  catch { fail(`cannot read package.json from commit ${commit}`); }
  return new Map(extra
    .filter(x => x && typeof x.from === 'string' && typeof x.to === 'string'
      && /^(electron|renderer)\//.test(x.from) && /^licenses\/[^/]+$/.test(x.to))
    .map(x => ['/' + x.from, x.to]));
}

/** True when an app file missing from the asar ships as a licence copy in Resources with the commit's bytes. */
function shippedAsLicence(file, res, source) {
  const to = source.licenceCopies.get(file);
  if (!to) return false;
  const copy = path.join(res, ...to.split('/'));
  return fs.existsSync(copy) && gitBlob(fs.readFileSync(copy)) === source.blobs.get(file);
}
const gitBlob = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/** Every file under electron/ and renderer/ in the asar matches the commit, and none is missing. */
function sameAsCommit(b, archive, res, entries, source) {
  const files = entries.filter(e => /^\/(electron|renderer)\//.test(e) && !('files' in asar.statFile(archive, e.slice(1))));
  const differ = [], extra = [];
  for (const e of files) {
    const want = source.blobs.get(e);
    if (!want) extra.push(e);
    else if (gitBlob(asar.extractFile(archive, e.slice(1))) !== want) differ.push(e);
  }
  const have = new Set(files);
  const absent = [...source.blobs.keys()].filter(f => !have.has(f));
  const asLicence = absent.filter(f => shippedAsLicence(f, res, source));
  const missing = absent.filter(f => !asLicence.includes(f));
  const problems = [...differ.map(f => `differs: ${f}`), ...extra.map(f => `not in the commit: ${f}`), ...missing.map(f => `missing: ${f}`)];
  if (problems.length) { fail(`${b.label}: app files do not match commit ${source.commit} (${problems.length})`); problems.slice(0, 10).forEach(x => console.log('       ' + x)); }
  else ok(`${b.label}: ${files.length} app files identical to commit ${source.commit}`
    + (asLicence.length ? `, plus ${asLicence.map(f => path.basename(f)).join(', ')} identical in Resources/licenses` : ''));
}

const source = builtFrom();
for (const b of BUILDS) {
  const res = path.join(DIST, b.dir, b.res);
  const archive = path.join(res, 'app.asar');
  if (!fs.existsSync(archive)) { fail(`${b.label}: ${path.relative(DIST, archive)} not found (run npm run release first)`); continue; }
  const entries = asar.listPackage(archive).map(e => e.replace(/\\/g, '/'));
  const top = [...new Set(entries.map(e => e.split('/')[1]).filter(Boolean))];
  const extraTop = top.filter(t => !TOP.has(t));
  if (extraTop.length) fail(`${b.label}: unexpected at the top of the app: ${extraTop.join(', ')}`); else ok(`${b.label}: top level is ${top.sort().join(', ')}`);
  const bad = [];
  for (const e of entries) for (const [re, why] of FORBIDDEN) if (re.test(e)) bad.push(`${why}: ${e}`);
  if (bad.length) { fail(`${b.label}: ${bad.length} forbidden entr${bad.length === 1 ? 'y' : 'ies'}`); bad.slice(0, 10).forEach(x => console.log('       ' + x)); }
  else ok(`${b.label}: no tools, fixtures, docs, tests, databases, sheets or envelopes (${entries.length} entries)`);
  const absent = REQUIRED.filter(f => !entries.includes(f));
  if (absent.length) fail(`${b.label}: not the v0.3.0 interface, missing ${absent.join(', ')}`);
  else ok(`${b.label}: v0.3.0 interface present (${REQUIRED.join(', ')})`);
  if (source) sameAsCommit(b, archive, res, entries, source);
  const natives = entries.filter(e => e.endsWith('.node'));
  if (natives.length !== 1 || !natives[0].endsWith(`/better-sqlite3/prebuilds/${b.native}`)) fail(`${b.label}: native modules in the index: ${natives.join(', ') || 'none'}`);
  else ok(`${b.label}: one native module in the index, ${b.native}`);
  const unpacked = path.join(res, 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds');
  const onDisk = fs.existsSync(unpacked) ? fs.readdirSync(unpacked) : [];
  if (onDisk.length !== 1 || onDisk[0] !== b.native) fail(`${b.label}: native modules on disk: ${onDisk.join(', ') || 'none'}`);
  else {
    const what = execFileSync('file', ['-b', path.join(unpacked, b.native)]).toString().trim();
    if (b.file.test(what)) ok(`${b.label}: ${b.native} is ${what}`); else fail(`${b.label}: ${b.native} is ${what}`);
  }
}

/** codesign --verify --deep --strict on one .app; returns the problem, or null. */
function signatureProblem(app) {
  try { execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: ['ignore', 'ignore', 'pipe'] }); return null; }
  catch (e) { return (e.stderr?.toString() || e.message).trim().split('\n').slice(-2).join(' / '); }
}

/** Every .app at the top of a folder (a build folder or a mounted dmg). */
const appsIn = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.app')).map(f => path.join(dir, f)) : [];

function checkSignature(label, app) {
  const problem = signatureProblem(app);
  if (problem) fail(`${label}: signature does not verify (codesign --verify --deep --strict): ${problem}`);
  else ok(`${label}: signature verifies (codesign --verify --deep --strict)`);
}

for (const b of BUILDS.filter(x => x.res.endsWith('Contents/Resources'))) {
  const app = path.join(DIST, b.dir, b.res.split('/')[0]);
  if (fs.existsSync(app)) checkSignature(`${b.label} app`, app);
}
for (const dmg of fs.existsSync(DIST) ? fs.readdirSync(DIST).filter(f => f.endsWith('.dmg')).sort() : []) {
  const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-dmg-'));
  try {
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, path.join(DIST, dmg)], { stdio: 'ignore' });
  } catch (e) { fail(`${dmg}: could not be mounted to check its app (${e.message.split('\n')[0]})`); fs.rmdirSync(mount); continue; }
  try {
    const apps = appsIn(mount);
    if (apps.length !== 1) fail(`${dmg}: holds ${apps.length} apps, expected 1`);
    for (const app of apps) checkSignature(`${dmg}: ${path.basename(app)}`, app);
  } finally {
    try { execFileSync('hdiutil', ['detach', mount, '-quiet'], { stdio: 'ignore' }); } catch { execFileSync('hdiutil', ['detach', mount, '-force', '-quiet'], { stdio: 'ignore' }); }
    try { fs.rmdirSync(mount); } catch { /* still mounted or not empty: leave it, never delete inside it */ }
  }
}

const sums = SUMS;
if (!fs.existsSync(sums)) fail('SHA256SUMS.txt not found');
else {
  for (const line of fs.readFileSync(sums, 'utf8').split('\n').filter(l => /^[0-9a-f]{64}  /.test(l))) {
    const [sha, name] = [line.slice(0, 64), line.slice(66)];
    const f = path.join(DIST, name);
    if (!fs.existsSync(f)) { fail(`${name}: listed in SHA256SUMS.txt but missing`); continue; }
    const got = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    if (got === sha) ok(`${name}: checksum matches`); else fail(`${name}: checksum does not match`);
  }
}
console.log(failures ? `\n${failures} problem(s): do not publish these files.` : '\nRelease files verified.');
process.exit(failures ? 1 : 0);
