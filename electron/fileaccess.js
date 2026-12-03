'use strict';
// Which files the renderer may have read (audit S2). The window can ask main to read a PDF only
// if main has seen that file offered to it: chosen in a file picker, picked up by the watched
// folder, dropped on the window (reported by the preload from a real drop event), named in a
// scripted test run, or written by main itself. Only .pdf files, only regular files, size capped.
const fs = require('fs');
const path = require('path');

const MAX_READ_BYTES = 50 * 1024 * 1024;

function createFileAccess({ maxBytes = MAX_READ_BYTES, platform = process.platform } = {}) {
  const allowed = new Set();
  const P = platform === 'win32' ? path.win32 : path;
  const key = (p) => { const r = P.resolve(String(p)); return platform === 'win32' ? r.toLowerCase() : r; };

  /** Let the renderer read these paths from now on. */
  function allow(paths) {
    for (const p of [].concat(paths || [])) if (typeof p === 'string' && p) allowed.add(key(p));
  }

  /** Read [{ path, name, bytes }] for paths the renderer may read; refuses anything else. */
  function readMany(list) {
    if (!Array.isArray(list) || list.length > 500) throw new Error('Too many files at once.');
    return list.map(p => {
      if (typeof p !== 'string' || !/\.pdf$/i.test(p)) throw new Error('Only PDF files can be opened.');
      if (!allowed.has(key(p))) throw new Error(`"${path.basename(p)}" was not chosen, dropped or picked up from the watched folder, so it is not opened.`);
      let st;
      try { st = fs.statSync(p); } catch { throw new Error(`"${path.basename(p)}" is no longer there.`); }
      if (!st.isFile()) throw new Error(`"${path.basename(p)}" is not a file.`);
      if (st.size > maxBytes) throw new Error(`"${path.basename(p)}" is too large to be an envelope or a stamp sheet.`);
      return { path: p, name: path.basename(p), bytes: fs.readFileSync(p) };
    });
  }

  return { allow, readMany, has: (p) => allowed.has(key(p)) };
}

module.exports = { createFileAccess, MAX_READ_BYTES };
