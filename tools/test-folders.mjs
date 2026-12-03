// A data folder brought over from another Mac keeps that Mac's output and watched folders
// (/Users/<someone-else>/...). Start-up must move them to this computer's defaults, never throw
// on them, and keep every shipment recorded (0.3.0 release fix).
//   node tools/electron-node.mjs tools/test-folders.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { folderUsable, repointUnusableFolders } = require('../electron/folders.js');
const { recoverStaged } = require('../electron/output.js');
const db = require('../electron/db.js');

let fails = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-folders-'));
const FOREIGN = '/Users/someone-else-sns-test';
const foreignOut = `${FOREIGN}/Documents/Ship & Stamp Output`, foreignWatch = `${FOREIGN}/Downloads/Ship & Stamp`;
const root = typeof process.getuid === 'function' && process.getuid() === 0;

try {
  /* folderUsable */
  check('a folder that exists and is writable is usable', folderUsable(TMP));
  const later = path.join(TMP, 'a', 'b');
  check('a folder that can be made is usable, and the read-only check makes nothing',
    folderUsable(later, { create: false }) && !fs.existsSync(later));
  check('the start-up check makes it', folderUsable(later) && fs.existsSync(later));
  check('a relative path or nothing is not usable', !folderUsable('Documents/x') && !folderUsable('') && !folderUsable(null));
  fs.writeFileSync(path.join(TMP, 'file'), 'x');
  check('a file is not a folder', !folderUsable(path.join(TMP, 'file')));
  if (!root) {
    check('another user\'s home folder is not usable (read-only check)', !folderUsable(foreignOut, { create: false }));
    check('another user\'s home folder is not usable, and nothing is created', !folderUsable(foreignOut) && !fs.existsSync(FOREIGN));
  }

  /* repointUnusableFolders */
  const defaults = { output_dir: path.join(TMP, 'Output'), watch_dir: path.join(TMP, 'Downloads', "Stamp'n'Ship") };
  const usable = (d) => !d.startsWith(FOREIGN);
  {
    const r = repointUnusableFolders({ output_dir: foreignOut, watch_dir: foreignWatch }, defaults, usable);
    check('both folders from another Mac move to this computer\'s defaults',
      r.changes.output_dir === defaults.output_dir && r.changes.watch_dir === defaults.watch_dir && r.moves.length === 2);
    check('each move says which folder, from where and to where',
      r.moves.every(m => m.label && m.from.startsWith(FOREIGN) && m.to && m.to.startsWith(TMP)));
  }
  {
    const mine = path.join(TMP, 'mine');
    const r = repointUnusableFolders({ output_dir: mine, watch_dir: '' }, defaults, usable);
    check('a usable folder and an empty setting are left alone', !Object.keys(r.changes).length && !r.moves.length);
  }
  {
    const r = repointUnusableFolders({ output_dir: foreignOut }, { output_dir: `${FOREIGN}/x` }, usable);
    check('when the default cannot be used either, nothing is switched and the move says so',
      !Object.keys(r.changes).length && r.moves.length === 1 && r.moves[0].to === null);
  }

  /* staged-file recovery: a recorded envelope whose folder is on the other Mac */
  if (!root) {
    const staging = path.join(TMP, 'staging'), mineOut = path.join(TMP, 'own-output');
    fs.mkdirSync(staging); fs.mkdirSync(mineOut);
    const final = path.join(foreignOut, 'envelope-1.pdf');
    fs.writeFileSync(path.join(staging, 'id1.json'), JSON.stringify({ final }));
    fs.writeFileSync(path.join(staging, 'id1.partial'), '%PDF recorded');
    const moved = [];
    let r, threw = null;
    try {
      r = recoverStaged({ stagingDir: staging, outputDirs: [foreignOut, mineOut],
        isCommitted: (p) => p === final, onMoved: (from, to) => moved.push([from, to]) });
    } catch (e) { threw = e; }
    const dest = path.join(mineOut, 'envelope-1.pdf');
    check('recovery does not throw on an output folder from another Mac', !threw, threw ? threw.message : '');
    check('the recorded envelope goes to an output folder on this computer, and its shipment follows',
      r && r.recovered[0] === dest && fs.existsSync(dest) && moved.length === 1 && moved[0][0] === final && moved[0][1] === dest);
    check('the staging folder is left empty', fs.readdirSync(staging).length === 0);
  }

  /* db.init on a data folder whose settings name another Mac's folders */
  if (!root) {
    const userData = path.join(TMP, 'userData');
    db.init(userData);
    db.setSettings({ output_dir: foreignOut, watch_dir: foreignWatch });
    db.close();
    let threw = null;
    try { db.init(userData); } catch (e) { threw = e; }
    check('the database opens with output and watched folders from another Mac', !threw, threw ? threw.message : '');
    const r = repointUnusableFolders(db.getSettings(), defaults);
    db.setSettings(r.changes);
    const s = db.getSettings();
    check('start-up\'s check moves both settings to this computer\'s defaults',
      s.output_dir === defaults.output_dir && s.watch_dir === defaults.watch_dir && fs.existsSync(defaults.output_dir));
    check('nothing was created in the other user\'s home', !fs.existsSync(FOREIGN));
    db.close();
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nfolders: all passed');
process.exit(fails ? 1 : 0);
