// Runs a script with Electron's bundled Node (so better-sqlite3 matches Electron's ABI).
// Same as `ELECTRON_RUN_AS_NODE=1 electron <script>`, but works on Windows too, where npm
// scripts run under cmd.exe and the POSIX `VAR=value cmd` form fails.
//
//   node tools/electron-node.mjs tools/test-flow.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('electron');            // path to the binary

const [script, ...rest] = process.argv.slice(2);
if (!script) {
  console.error('usage: node tools/electron-node.mjs <script> [args...]');
  process.exit(2);
}
const child = spawn(electron, [script, ...rest], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
child.on('error', (e) => { console.error('could not start Electron:', e.message); process.exit(1); });
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
