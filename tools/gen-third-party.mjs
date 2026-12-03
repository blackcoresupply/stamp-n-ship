// The third-party packages that ship inside the app, from package-lock.json: every production
// dependency (dev ones are build tools), minus what the build leaves out (package.json
// build.files: @napi-rs). Writes electron/third-party.json for the Licences screen
// (api.licenses.thirdParty). test:site fails when the file no longer matches the lockfile.
//   node tools/gen-third-party.mjs          write the file
//   node tools/gen-third-party.mjs --check  exit 1 if it is out of date
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'electron', 'third-party.json');
const EXCLUDED = /^@napi-rs\//;

export function thirdParty() {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const seen = new Map();
  for (const [key, p] of Object.entries(lock.packages || {})) {
    if (!key.startsWith('node_modules/') || p.dev || p.devOptional) continue;
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (EXCLUDED.test(name)) continue;
    const id = `${name}@${p.version}`;
    if (!seen.has(id)) seen.set(id, { name, version: p.version, license: p.license || 'see package' });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = JSON.stringify(thirdParty(), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    const ok = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
    console.log(ok ? 'third-party.json is up to date' : 'third-party.json is out of date: run node tools/gen-third-party.mjs');
    process.exit(ok ? 0 : 1);
  }
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${thirdParty().length} packages`);
}
