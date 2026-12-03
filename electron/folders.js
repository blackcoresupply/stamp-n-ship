'use strict';
// The output and watched folders are stored as absolute paths. A data folder brought over from
// another Mac (another user name) keeps paths this user cannot create, and creating them at
// start-up used to throw before the window opened (0.3.0 release fix). Such a folder is moved
// to this Mac's default; shipments keep their old absolute paths.
const fs = require('fs');
const path = require('path');

/** True when dir is a folder this user can write to, or can be created. create:false never creates anything. */
function folderUsable(dir, { create = true } = {}) {
  if (!dir || typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
  try {
    if (fs.existsSync(dir)) {
      if (!fs.statSync(dir).isDirectory()) return false;
      fs.accessSync(dir, fs.constants.W_OK);
      return true;
    }
    if (create) { fs.mkdirSync(dir, { recursive: true }); return true; }
    // Read-only check: the nearest folder that exists must be writable, so the rest could be made.
    let up = path.dirname(dir);
    while (!fs.existsSync(up) && path.dirname(up) !== up) up = path.dirname(up);
    if (!fs.statSync(up).isDirectory()) return false;
    fs.accessSync(up, fs.constants.W_OK);
    return true;
  } catch { return false; }
}

const LABEL = { output_dir: 'Output folder', watch_dir: 'Watched folder' };

/**
 * settings: the stored settings; defaults: { output_dir, watch_dir } for this Mac.
 * Returns { changes, moves }: the settings to store and [{ key, label, from, to }] for the user.
 * An empty setting is left alone (start-up fills it in). A default that is not usable either is
 * not switched to; the move is reported with to: null so the window can say so.
 */
function repointUnusableFolders(settings, defaults, usable = folderUsable) {
  const changes = {}, moves = [];
  for (const key of ['output_dir', 'watch_dir']) {
    const from = settings[key];
    if (!from || usable(from)) continue;
    const to = defaults[key] && usable(defaults[key]) ? defaults[key] : null;
    if (to) changes[key] = to;
    moves.push({ key, label: LABEL[key], from, to });
  }
  return { changes, moves };
}

module.exports = { folderUsable, repointUnusableFolders };
