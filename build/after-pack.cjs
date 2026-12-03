// electron-builder afterPack hook: keep only the SQLite binary for the build's own platform and
// architecture (better-sqlite3 ships prebuilds for every platform). `npm run release` builds each
// target with a files list naming only its own binary (so the asar index lists nothing else);
// for plain `npm run dist:*` builds this removes the others from disk.
const fs = require('fs');
const path = require('path');

const ARCH = { 1: 'x64', 3: 'arm64', 0: 'ia32', 2: 'armv7l' };

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName;           // 'darwin' | 'win32' | 'linux'
  const arch = ARCH[context.arch];
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const dir = path.join(resources, 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds');
  if (!fs.existsSync(dir)) throw new Error('after-pack: no better-sqlite3 prebuilds in the build: SQLite would not load');
  const keep = `${platform}-${arch}.node`;
  for (const f of fs.readdirSync(dir)) {
    if (f !== keep) { fs.rmSync(path.join(dir, f), { force: true }); console.log(`  • after-pack: removed ${f} (building ${keep})`); }
  }
  if (!fs.existsSync(path.join(dir, keep))) throw new Error(`after-pack: ${keep} is missing from the build`);
};
