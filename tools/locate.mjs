// Finds the inputs the tests need.
//
// By default the suite runs only on the synthetic fixtures in tools/fixtures/, so it gives
// the same result on every machine and never touches real customer data.
// Set SS_REAL_FILES=1 to also run it against real La Poste sheets and Cardmarket envelopes
// found in your Downloads folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const USE_REAL = process.env.SS_REAL_FILES === '1';

function walk(dir, depth, hit, out = []) {
  if (depth < 0) return out;
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of names) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth - 1, hit, out);
    else if (hit(e.name)) out.push(p);
  }
  return out;
}

/** The domestic fixture sheet, or a real La Poste sheet when SS_REAL_FILES=1. */
export function findStampSheet() {
  if (USE_REAL) {
    const real = walk(DOWNLOADS, 3, n => /^Etiquette_Mtel.*\.pdf$/i.test(n));
    if (real.length) return { path: real[0], real: true };
  }
  return { path: path.join(FIX, 'fixture-domestic-verte-suivie-20g.pdf'), real: false };
}

export const internationalFixture = () =>
  path.join(FIX, 'fixture-international-suivie-100g.pdf');

/** Envelope fixtures, or real Cardmarket envelopes when SS_REAL_FILES=1. */
export function findEnvelopes(limit = 8) {
  let all = [];
  if (USE_REAL) all = walk(DOWNLOADS, 2, n => /^envelope-\d+-\d+\.pdf$/i.test(n));
  if (!all.length) all = walk(path.join(FIX, 'envelopes'), 0, n => /^fixture-envelope-\d+-\d+\.pdf$/i.test(n));
  const seen = new Set();
  return all.filter(p => !seen.has(path.basename(p)) && seen.add(path.basename(p)))
            .sort().slice(0, limit);
}

/** Where tests write their output PDFs. Git-ignored. */
export const OUT_DIR = fileURLToPath(new URL('./out/', import.meta.url));
