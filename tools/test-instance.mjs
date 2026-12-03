// Audit N23: only one app per data folder. A second launch must quit before it opens the
// database, so it can never run the start-up clean-up on the first one's data. Needs a GUI
// session like test:ui (windows stay hidden). Throwaway data folder only.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const electron = require('electron');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-instance-'));
let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const env = { ...process.env, SS_USER_DATA: path.join(TMP, 'userData'), SS_HIDE_WINDOW: '1', SS_NO_WATCH: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const args = [ROOT, ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])];

function launch() {
  const child = spawn(electron, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.log = '';
  child.stdout.on('data', d => { child.log += d; });
  child.stderr.on('data', d => { child.log += d; });
  child.done = new Promise(r => child.on('exit', code => r(code)));
  return child;
}
const waitFor = (child, re, ms) => new Promise((resolve) => {
  const t0 = Date.now();
  const tick = setInterval(() => {
    if (re.test(child.log)) { clearInterval(tick); resolve(true); }
    else if (Date.now() - t0 > ms) { clearInterval(tick); resolve(false); }
  }, 100);
});

const first = launch();
const up = await waitFor(first, /\[backup\]/, 30000);
check('the first instance starts', up, up ? '' : first.log.slice(-400));

// An envelope "being made" by the first instance: a staged file with no shipment yet. A second
// start-up running its clean-up would delete it.
const staging = path.join(env.SS_USER_DATA, 'data', 'staging');
fs.mkdirSync(staging, { recursive: true });
const staged = path.join(staging, 'in-flight.partial');
fs.writeFileSync(staged, '%PDF-1.7 in flight');
fs.writeFileSync(path.join(staging, 'in-flight.json'), JSON.stringify({ final: path.join(TMP, 'x.pdf') }));

const t0 = Date.now();
const second = launch();
const code = await Promise.race([second.done, new Promise(r => setTimeout(() => r('timeout'), 15000))]);
check('a second launch on the same data folder quits at once', code === 0 && Date.now() - t0 < 15000, `exit ${code} after ${Date.now() - t0} ms`);
check('... saying why', /\[instance\] Stamp'n'Ship is already running/.test(second.log));
check('... without opening the database or cleaning up (the staged file is still there)',
  fs.existsSync(staged) && !/\[output\] staged files/.test(second.log) && !/\[db\]/.test(second.log));
check('the first instance is still running', first.exitCode === null);

first.kill('SIGTERM');
await Promise.race([first.done, new Promise(r => setTimeout(r, 5000))]);
if (first.exitCode === null) first.kill('SIGKILL');
fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
