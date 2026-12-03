// Run the app's crop check under Node, the way the renderer does at start-up and after an
// import: a stand-in for window.api backed by the database module, and @napi-rs/canvas.
import fs from 'node:fs';
import * as lib from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { loadPdf } from '../renderer/lib/pdfx.js';
import { runPendingCropChecks } from '../renderer/lib/cropcheck.js';

export const nodeCropDeps = { lib, loadPdf, createCanvas };

export function checkPendingCrops(db) {
  const api = {
    crop: { pending: async () => db.cropPending(), setVerified: async (r) => db.setCropVerified(r) },
    sheetBytes: async (p) => fs.readFileSync(db.resolveSheetPath(p)),
  };
  return runPendingCropChecks(api, nodeCropDeps);
}
