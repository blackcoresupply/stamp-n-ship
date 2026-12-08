'use strict';
// Third-party licence notices shown on the Licences screen.
// The packaged app carries copies in <Resources>/licenses/ (package.json build.extraResources),
// so they sit inside the .app on macOS rather than next to it; a dev run reads the originals.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// id -> where the file is in the source tree, and its name in Resources/licenses/.
const NOTICES = [
  { id: 'stampnship', title: "Stamp'n'Ship", license: 'MIT', src: 'LICENSE', file: 'stampnship-LICENSE.txt' },
  { id: 'electron', title: 'Electron', license: 'MIT', src: 'node_modules/electron/dist/LICENSE', file: 'electron-LICENSE.txt' },
  { id: 'chromium', title: 'Chromium and its components', license: 'various (HTML)',
    src: 'node_modules/electron/dist/LICENSES.chromium.html', file: 'LICENSES.chromium.html' },
  { id: 'pdfjs', title: 'PDF.js (pdfjs-dist)', license: 'Apache-2.0', src: 'node_modules/pdfjs-dist/LICENSE', file: 'pdfjs-LICENSE.txt' },
  { id: 'pdfjs-foxit', title: 'PDF.js standard fonts: Foxit', license: 'BSD-style',
    src: 'node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT', file: 'pdfjs-LICENSE_FOXIT.txt' },
  { id: 'pdfjs-liberation', title: 'PDF.js standard fonts: Liberation', license: 'SIL OFL 1.1',
    src: 'node_modules/pdfjs-dist/standard_fonts/LICENSE_LIBERATION', file: 'pdfjs-LICENSE_LIBERATION.txt' },
  { id: 'pdfjs-cmaps', title: 'PDF.js character maps (Adobe)', license: 'BSD-3-Clause',
    src: 'node_modules/pdfjs-dist/cmaps/LICENSE', file: 'pdfjs-cmaps-LICENSE.txt' },
  { id: 'pdf-lib', title: 'pdf-lib', license: 'MIT', src: 'node_modules/pdf-lib/LICENSE.md', file: 'pdf-lib-LICENSE.txt' },
  { id: 'better-sqlite3', title: 'better-sqlite3', license: 'MIT', src: 'node_modules/better-sqlite3/LICENSE', file: 'better-sqlite3-LICENSE.txt' },
  { id: 'node-addon-api', title: 'node-addon-api', license: 'MIT', src: 'node_modules/node-addon-api/LICENSE.md', file: 'node-addon-api-LICENSE.txt' },
  { id: 'pako', title: 'pako', license: 'MIT AND Zlib', src: 'node_modules/pako/LICENSE', file: 'pako-LICENSE.txt' },
  { id: 'tslib', title: 'tslib', license: '0BSD', src: 'node_modules/tslib/LICENSE.txt', file: 'tslib-LICENSE.txt' },
  { id: 'pdf-lib-standard-fonts', title: '@pdf-lib/standard-fonts', license: 'MIT',
    src: 'node_modules/@pdf-lib/standard-fonts/LICENSE.md', file: 'pdf-lib-standard-fonts-LICENSE.txt' },
  { id: 'pdf-lib-upng', title: '@pdf-lib/upng', license: 'MIT', src: 'node_modules/@pdf-lib/upng/LICENSE', file: 'pdf-lib-upng-LICENSE.txt' },
  // Ships without a licence file; the notice is kept in the repo (build/licenses).
  { id: 'pdf-lib-fontkit', title: '@pdf-lib/fontkit', license: 'MIT', src: 'build/licenses/pdf-lib-fontkit-LICENSE.txt', file: 'pdf-lib-fontkit-LICENSE.txt' },
  // The interface's typeface (renderer/assets/fonts), so main's list covers everything shipped.
  { id: 'archivo', title: 'Archivo typeface', license: 'OFL-1.1',
    src: 'renderer/assets/fonts/OFL-Archivo.txt', file: 'archivo-OFL.txt' },
];

/** Every third-party package that ships in the app, with version and licence (tools/gen-third-party.mjs). */
function thirdParty() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'third-party.json'), 'utf8'));
}

const packaged = () => typeof process.resourcesPath === 'string'
  && fs.existsSync(path.join(process.resourcesPath, 'licenses'));

function pathOf(id) {
  const n = NOTICES.find(x => x.id === id);
  if (!n) throw new Error('Unknown licence.');
  return packaged() ? path.join(process.resourcesPath, 'licenses', n.file) : path.join(ROOT, n.src);
}

/** [{ id, title, license, html, available }] */
function list() {
  return NOTICES.map(n => {
    let available = false;
    try { available = fs.existsSync(pathOf(n.id)); } catch { available = false; }
    return { id: n.id, title: n.title, license: n.license, html: n.file.endsWith('.html'), available };
  });
}

/** The notice's text. The Chromium notice is a large HTML file: open it with licenses:open. */
function read(id) {
  return fs.readFileSync(pathOf(id), 'utf8');
}

module.exports = { NOTICES, list, read, pathOf, thirdParty };
