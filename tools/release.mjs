// Build every release artifact and a checksum file:
//   npm run release
// macOS arm64 and x64 (dmg + app folder), Windows x64 (NSIS installer + folder), then checks
// every native module in each build is for that build's platform and architecture, and writes
// dist/SHA256SUMS.txt (sha256  file, then the sizes as # comments). Artifacts are named
// stamp-n-ship-<version>-<os>-<arch>.<ext> (package.json build.artifactName).
// macOS apps are ad-hoc signed (build.mac.identity "-", after the afterPack hook), not notarised;
// Windows is unsigned. Building the dmg needs macOS (hdiutil).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// SNS_DIST=<folder> builds elsewhere (an external disk when the internal one is full).
const DIST = process.env.SNS_DIST ? path.resolve(process.env.SNS_DIST) : path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const builder = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');

// Each target gets a config whose files list names only its own SQLite binary: electron-builder
// merges platform-level `files` with the top-level list unpredictably (audit R2/R3), and its
// ${platform} macro means the build machine, not the target.
function configFor(prebuild) {
  const cfg = JSON.parse(JSON.stringify(pkg.build));
  cfg.files = [...pkg.build.files, '!node_modules/better-sqlite3/prebuilds/*.node', `node_modules/better-sqlite3/prebuilds/${prebuild}`];
  for (const k of ['mac', 'win', 'linux']) if (cfg[k]) delete cfg[k].files;
  cfg.directories = { ...(cfg.directories || {}), output: DIST };
  const file = path.join(ROOT, 'dist-config-' + prebuild.replace(/\W/g, '_') + '.json');
  fs.writeFileSync(file, JSON.stringify(cfg));
  return file;
}

function run(args, prebuild) {
  const cfg = configFor(prebuild);
  // Never upload: build.publish is null, and --publish never also stops electron-builder treating
  // the npm "release" script as a request to publish to GitHub (it needs no token).
  args = [...args, '--publish', 'never', '--config', cfg];
  console.log(`\n> electron-builder ${args.join(' ')}`);
  const r = spawnSync(builder, args, { cwd: ROOT, stdio: 'inherit' });
  fs.rmSync(cfg, { force: true });
  if (r.status !== 0) { console.error(`electron-builder ${args.join(' ')} failed`); process.exit(r.status || 1); }
}

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() && !e.isSymbolicLink() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

/** Every .node file under dir must match `want` (a regex on `file`'s output). */
function checkNative(dir, want, label) {
  const nodes = walk(dir).filter(f => f.endsWith('.node'));
  if (!nodes.length) throw new Error(`${label}: no native module found in ${dir}`);
  for (const f of nodes) {
    const what = execFileSync('file', ['-b', f]).toString().trim();
    const ok = want.test(what);
    console.log(`${ok ? 'ok ' : 'BAD'} ${label}: ${path.relative(DIST, f)}: ${what}`);
    if (!ok) throw new Error(`${label} carries a native module for another platform: ${f}`);
  }
}

// Which code the artifacts are built from: the commit, and a loud note if the tree is not clean.
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT }).toString().trim(); } catch { return ''; } };
const commit = git('rev-parse', '--short', 'HEAD') || 'unknown';
const dirty = git('status', '--porcelain') !== '';
if (dirty) console.warn('\nWARNING: building from uncommitted changes; SHA256SUMS.txt will say so.\n');

fs.rmSync(DIST, { recursive: true, force: true });
run(['--mac', '--arm64'], 'darwin-arm64.node');
run(['--mac', '--x64'], 'darwin-x64.node');
run(['--win', '--x64'], 'win32-x64.node');

checkNative(path.join(DIST, 'mac-arm64'), /^Mach-O 64-bit bundle arm64/, 'macOS arm64');
checkNative(path.join(DIST, 'mac'), /^Mach-O 64-bit bundle x86_64/, 'macOS x64');
checkNative(path.join(DIST, 'win-unpacked'), /^PE32\+ executable \(DLL\).*x86-64.*Windows/, 'Windows x64');

const artifacts = fs.readdirSync(DIST).filter(f => new RegExp(`^stamp-n-ship-${pkg.version.replace(/\./g, '\\.')}-(mac|win)-(arm64|x64)\\.(dmg|exe)$`).test(f)).sort();
const want = ['mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe'].map(s => `stamp-n-ship-${pkg.version}-${s}`);
const missing = want.filter(w => !artifacts.includes(w));
if (missing.length) { console.error('missing artifacts:', missing.join(', ')); process.exit(1); }
const sums = artifacts.map(f => {
  const buf = fs.readFileSync(path.join(DIST, f));
  return { f, sha: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length };
});
const text = sums.map(s => `${s.sha}  ${s.f}`).join('\n') + '\n\n'
  + `# Stamp'n'Ship ${pkg.version}, built from commit ${commit}${dirty ? ' WITH UNCOMMITTED CHANGES' : ''}\n`
  + `# sizes in bytes\n` + sums.map(s => `# ${s.f}  ${s.size}`).join('\n') + '\n';
fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), text);
console.log('\n' + text);
console.log('Check with: shasum -a 256 -c SHA256SUMS.txt (run in dist/)');

// What the builds ship, checked from the archives themselves.
const v = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'verify-release.mjs')], { cwd: ROOT, stdio: 'inherit' });
if (v.status !== 0) process.exit(v.status || 1);
