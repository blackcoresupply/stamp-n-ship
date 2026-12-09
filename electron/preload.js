'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Files really dropped on the window are reported to main here, in the isolated preload, so main
// lets the page read exactly those (audit S2). The page itself cannot fake this message.
window.addEventListener('drop', (e) => {
  if (!e.isTrusted || !e.dataTransfer) return;
  const paths = [...e.dataTransfer.files].map(f => { try { return webUtils.getPathForFile(f); } catch { return null; } })
    .filter(Boolean);
  if (paths.length) ipcRenderer.send('file:dropped', paths);
}, true);

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a).then(r => {
  if (!r.ok) throw new Error(r.error);
  return r.data;
});

contextBridge.exposeInMainWorld('api', {
  onAutotest: (cb) => ipcRenderer.on('autotest', (_e, spec, opts) => cb(spec, opts || {})),
  onWatched:  (cb) => ipcRenderer.on('watched', (_e, files) => cb(files)),
  // v0.4 update checks (docs/IPC.md, docs/UPDATES.md). onUpdates fires after every check.
  updates: {
    status:     () => call('updates:status'),
    setConsent: (yes) => call('updates:setConsent', yes),
    check:      () => call('updates:check'),
  },
  onUpdates:  (cb) => ipcRenderer.on('updates', (_e, status) => cb(status)),
  // v0.4.1 bulk envelopes (docs/IPC.md): parse a CSV or a spreadsheet paste, check, then make them.
  // v0.4.1 printing (docs/IPC.md): only PDFs in the output folder, always at actual size.
  print: {
    printers: () => call('print:printers'),
    files:    (paths, opts) => call('print:files', paths, opts),
    media:    (printer) => call('print:media', printer),
  },
  autotestPrintGeometry: (file) => call('autotest:printGeometry', file),
  // Envelope design (docs/IPC.md): the user's logo and fonts. Main shows the file pickers.
  design: {
    info:       () => call('design:info'),
    addImage:    (which) => call('design:addImage', which),
    updateImage: (id, patch) => call('design:updateImage', id, patch),
    removeImage: (id) => call('design:removeImage', id),
    addFont:    (which) => call('design:addFont', which),
    removeFont: (id) => call('design:removeFont', id),
  },
  bulk: {
    parse:   (textOrBytes) => call('bulk:parse', textOrBytes),
    preview: (rows, opts) => call('bulk:preview', rows, opts),
    create:  (rows, opts) => call('bulk:create', rows, opts),
  },
  watchDirs:    () => call('watch:dirs'),
  watchRestart: () => call('watch:restart'),
  watchReveal:  () => call('watch:reveal'),
  markDone:  (p, kind) => call('watch:done', p, kind),
  pickEnvelopes:   () => call('dialog:pickEnvelopes'),
  pickStampFiles:  () => call('dialog:pickStampFiles'),
  pickDir:         () => call('dialog:pickDir'),
  // Output / watched folder: main shows the picker and saves it (audit N35). Returns the settings, or null.
  chooseFolder:    (kind) => call('settings:chooseFolder', kind),
  readMany:        (paths) => call('file:readMany', paths),
  // Electron >=32 requires webUtils to resolve a dropped File to a path.
  pathForFile:     (file) => { try { return webUtils.getPathForFile(file); } catch { return null; } },

  stageSheet:      (name, bytes) => call('sheet:stage', name, bytes),
  commitSheet:     (payload) => call('sheet:commit', payload),
  sheetBytes:      (p) => call('sheet:bytes', p),

  writeOutput:     (filename, bytes, open) => call('output:write', filename, bytes, open),
  revealOutput:    (p) => call('output:reveal', p),
  openOutput:      (p) => call('output:open', p),
  copy:            (t) => call('clipboard:write', t),

  settings:        () => call('db:settings'),
  setSettings:     (o) => call('db:setSettings', o),
  products:        () => call('db:products'),
  updateProduct:   (id, f) => call('db:updateProduct', id, f),
  stamps:          (f) => call('db:stamps', f),
  stampSummary:    () => call('db:stampSummary'),
  getStamp:        (id) => call('db:getStamp', id),
  reserveStamp:    (pid) => call('db:reserveStamp', pid),
  reserveStampById:(id) => call('db:reserveStampById', id),
  releaseStamps:   (ids) => call('db:releaseStamps', ids),
  voidStamp:       (id, r) => call('db:voidStamp', id, r),
  restoreStamp:    (id) => call('db:restoreStamp', id),
  shipments:       (f) => call('db:shipments', f),
  shipment:        (id) => call('db:shipment', id),
  updateShipment:  (id, f) => call('db:updateShipment', id, f),
  setArrived:      (id, v) => call('db:setArrived', id, v),
  dashboard:       () => call('db:dashboard'),
  sheets:          () => call('db:sheets'),
  paths:           () => call('app:paths'),
  countries:       () => call('app:countries'),
  info:            () => call('app:info'),
  backupNow:       (reason) => call('backup:now', reason),
  backups:         () => call('backup:list'),
  revealBackups:   () => call('backup:reveal'),
  restoreBackup:   (name) => call('backup:restore', name),

  // v0.3.0
  addresses: {
    list:       () => call('addresses:list'),
    save:       (addr) => call('addresses:save', addr),
    remove:     (id) => call('addresses:remove', id),
    setDefault: (id) => call('addresses:setDefault', id),
  },
  envelope: {
    sizes:   () => call('envelope:sizes'),
    preview: (spec) => call('envelope:preview', spec),
    create:  (spec) => call('envelope:create', spec),
    stampA:  (spec) => call('envelope:stampA', spec),
  },
  site: {
    open: (target = 'home') => call('site:open', target),
  },
  terms: {
    status: () => call('terms:status'),
    accept: (version) => call('terms:accept', version),
  },
  crop: {
    pending: () => call('crop:pending'),
    setVerified: (results) => call('crop:setVerified', results),
  },
  exposed: {
    check: () => call('exposed:check'),
    voidCodes: (codes, reason) => call('exposed:void', codes, reason),
  },
  reports: {
    summary: (opts) => call('reports:summary', opts),
    exportCsv: (opts) => call('reports:exportCsv', opts),
  },
  licenses: {
    list: () => call('licenses:list'),
    thirdParty: () => call('licenses:thirdParty'),
    read: (id) => call('licenses:read', id),
    open: (id) => call('licenses:open', id),
  },

  autotestDone:    (result) => ipcRenderer.send('autotest:done', result),
  autotestShot:    (name) => call('autotest:shot', name),
});
