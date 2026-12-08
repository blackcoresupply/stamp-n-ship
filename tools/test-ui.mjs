// Drives the real Electron interface end to end against a throwaway data folder:
// import a stamp sheet through the confirmation wizard, queue envelopes, generate, and check
// the database afterwards. Uses the synthetic fixtures only.
//
//   npm run test:ui            (on Linux without a display: xvfb-run -a npm run test:ui)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { findEnvelopes } from './locate.mjs';
import { PDFDocument } from 'pdf-lib';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const electron = require('electron');            // path to the binary
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-ui-'));
// The mixed sheet exercises the postmark detection and per-group confirmation; the
// international one gives the EU envelopes something to draw from.
const SHEETS = ['fixture-mixed-24.pdf', 'fixture-international-suivie-100g.pdf']
  .map(f => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url)));
const ENVS = findEnvelopes(9);

// For "Check old envelopes": one envelope as v0.2 wrote it, the whole mixed sheet embedded (so its
// unused stamps are exposed), in a folder the app scans instead of opening a picker.
const EXPOSED_DIR = path.join(TMP, 'old-outputs');
fs.mkdirSync(EXPOSED_DIR, { recursive: true });
{
  const out = await PDFDocument.load(fs.readFileSync(ENVS[0]));
  const sheet = await PDFDocument.load(fs.readFileSync(SHEETS[0]));
  const emb = await out.embedPage(sheet.getPage(0), { left: 21, bottom: 709.27, right: 199.74, top: 804.19 });
  out.getPage(0).drawPage(emb, { x: 280, y: 200, width: 178.74, height: 94.92 });
  fs.writeFileSync(path.join(EXPOSED_DIR, '1000000001-Old_Output.pdf'), await out.save());
}

const env = {
  ...process.env,
  SS_USER_DATA: path.join(TMP, 'userData'),
  SS_AUTOTEST: `${SHEETS.join(',')}::${ENVS.join(',')}`,
  SS_AUTOTEST_EXIT: '1',
  // CI runners (xvfb, no GPU) cannot pace frames: report frame numbers there, do not fail on them.
  ...(process.env.CI ? { SS_AUTOTEST_FRAMES_REPORT_ONLY: '1' } : {}),
  SS_NO_WATCH: '1',
  SS_AUTOTEST_EXPOSED_DIR: EXPOSED_DIR,
  // Start from output and watched folders of another Mac's user (0.3.0 release fix): the window
  // must still open, and both settings move into the throwaway folder.
  SS_AUTOTEST_FOREIGN_FOLDERS: '1',
  // v0.4 update checks read this synthetic feed instead of the network (scripted runs only).
  SS_AUTOTEST_UPDATES_FEED: path.join(ROOT, 'tools', 'fixtures', 'updates', 'updates-0.5.0.json'),
  // Hidden by default so a test run never takes over the screen; SHOW_WINDOW=1 to watch it.
  ...(process.env.SHOW_WINDOW ? {} : { SS_HIDE_WINDOW: '1' }),
  ...(process.env.SHOTS ? { SS_AUTOTEST_SHOTS: process.env.SHOTS } : {}),
  ELECTRON_ENABLE_LOGGING: '1',
};
delete env.ELECTRON_RUN_AS_NODE;
fs.mkdirSync(env.SS_USER_DATA, { recursive: true });

// Output goes to a temp folder, never the user's Documents.
const args = [ROOT];
if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu');
const child = spawn(electron, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
const onData = (d) => { const t = d.toString(); log += t; for (const l of t.split('\n')) if (/\[autotest\]|\[renderer:3\]|Error/.test(l)) console.log(l); };
child.stdout.on('data', onData); child.stderr.on('data', onData);

// The whole scripted run must finish within this time (slower CI runners need more than a Mac):
// 300 s by default, SS_UI_TIMEOUT_MS=<milliseconds> to change it.
const DEFAULT_TIMEOUT_MS = 300000;
const TIMEOUT_MS = Number.parseInt(process.env.SS_UI_TIMEOUT_MS, 10) > 0 ? Number.parseInt(process.env.SS_UI_TIMEOUT_MS, 10) : DEFAULT_TIMEOUT_MS;
const timer = setTimeout(() => { console.log(`TIMEOUT after ${TIMEOUT_MS / 1000} s (set SS_UI_TIMEOUT_MS to allow longer)`); child.kill('SIGKILL'); }, TIMEOUT_MS);
child.on('exit', (code) => {
  clearTimeout(timer);
  const ok = code === 0 && /\[autotest\] result .*"ok":true/.test(log);
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(ok ? '\nUI TEST PASSED' : `\nUI TEST FAILED (exit ${code})`);
  process.exit(ok ? 0 : 1);
});
