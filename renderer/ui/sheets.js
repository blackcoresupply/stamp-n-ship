// Stamp sheets: which ones are used up (tell the user to discard the file) and which are old
// (La Poste online stamps last 6 months from purchase). Uses the developer's calls when they exist,
// otherwise works it out from api.sheets() and api.stamps().
import { S, toast, plural } from './core.js';
import { runPendingCropChecks, domCanvas } from '../lib/cropcheck.js';
import { loadPdf } from '../lib/pdfx.js';

/**
 * Every stamp's cut is checked once before it can be used (audit N1, docs/IPC.md). Run at start-up and
 * right after every import, before stamps are assigned. Shows progress in a toast while it works.
 */
export async function checkCrops() {
  const r = await runPendingCropChecks(api, { lib: window.PDFLib, loadPdf, createCanvas: domCanvas },
    (done, total) => { if (total > 3 && done < total) toast(`Checking stamps: ${done} of ${total}`); });
  if (r.failed) toast(`${plural(r.failed, 'stamp')} could not be cut cleanly from their sheet and will not be used. Keep that sheet and tell us.`, true);
  return r;
}

const SIX_MONTHS_MS = 182 * 24 * 3600 * 1000;
// Kept in the settings table (a plain key) so it survives a new profile; audit-2 N3.
const ACK_SETTING = 'used_sheets_ack';

/** When a sheet's stamps stop being usable: the developer's expires_at, else 6 months from purchase or import. */
export function sheetExpiry(sheet) {
  if (sheet.expires_at) return new Date(sheet.expires_at);
  const from = sheet.bought_on || sheet.purchase_date || sheet.imported_at;
  return from ? new Date(new Date(from).getTime() + SIX_MONTHS_MS) : null;
}

/** Refresh S.sheets, S.staleSheets (ids past 6 months with stamps left) and S.usedUpSheets. */
export async function loadSheets() {
  const sheets = await api.sheets();
  const now = Date.now();
  S.sheets = sheets;
  // The developer's flags (old_warning, used_up) when present; worked out here for older builds.
  const isOld = (s) => (s.old_warning != null ? s.old_warning === 1 : !!(sheetExpiry(s) && sheetExpiry(s).getTime() < now));
  S.staleSheets = new Set(sheets.filter(s => (s.available || 0) > 0 && isOld(s)).map(s => s.id));
  S.usedUpSheets = await usedUpSheets(sheets);
  return sheets;
}

async function usedUpSheets(sheets) {
  if (sheets.some(s => s.used_up != null)) return sheets.filter(s => s.used_up === 1);
  const candidates = sheets.filter(s => (s.total || 0) > 0 && !(s.available || 0));
  if (!candidates.length) return [];
  const done = new Map();
  for (const status of ['used', 'void']) {
    for (const st of await api.stamps({ status })) done.set(st.sheet_id, (done.get(st.sheet_id) || 0) + 1);
  }
  return candidates.filter(s => done.get(s.id) === s.total);
}

const acknowledged = () => new Set(String(S.settings[ACK_SETTING] || '').split(',').filter(Boolean).map(Number));
/** Used-up sheets the user has not yet said they discarded. */
export const sheetsToDiscard = () => (S.usedUpSheets || []).filter(s => !acknowledged().has(s.id));
export async function acknowledgeDiscarded(ids) {
  const all = acknowledged();
  ids.forEach(id => all.add(id));
  S.settings = await api.setSettings({ [ACK_SETTING]: [...all].join(',') });
}

/** True when any of these stamps comes from a sheet over 6 months old. */
export const fromStaleSheet = (stamps) => stamps.some(st => S.staleSheets && S.staleSheets.has(st.sheet_id));
