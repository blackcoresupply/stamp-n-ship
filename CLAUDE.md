# Working on Stamp'n'Ship

Guidance for anyone (person or coding agent) changing this codebase. Read README.md for what
the app does and docs/NOTES.md for the measured facts the detection code depends on.

## The one rule

**A paid stamp must never be usable twice.** Every change that touches stamps, shipments or
output files is judged against that first. The guarantees are listed in README.md under
"How a stamp can never be used twice". If a change weakens one, it is wrong, however
convenient. When in doubt, block the envelope and say why rather than guess.

## Real data

The app's live data is in the per-user app data folder (`~/Library/Application Support/StampNShip/data/`
on macOS; the pre-rename copy is in `.../ShipAndStamp/data/`). It holds paid postage and
customers' addresses.

- Never run the app, a test or a script against it without taking a copy first
  (`cp -R ".../StampNShip/data" ~/stampnship-data-backup-$(date +%F)`).
- Tests use throwaway folders. `SS_AUTOTEST` must only ever run with `SS_USER_DATA` set
  (`npm run test:ui` does this). Without it, it imports and prints into the real inventory.
- Never commit real La Poste sheets (`Etiquette_Mtel_*.pdf`), Cardmarket envelopes
  (`envelope-*.pdf`), databases or anything from `tools/out/`. Make a synthetic fixture.
- Database changes are additive only: new columns go through `addColumns()` in
  `electron/db.js` (checks `PRAGMA table_info`, then `ALTER TABLE ... ADD COLUMN`). Never drop,
  rebuild or rewrite tables that hold user data.

## Commands

    npm ci                 # needs a C/C++ toolchain: better-sqlite3 is rebuilt for Electron
    npm start
    npm test               # test:pdf + test:flow + test:migrate, fixtures only
    npm run test:ui        # real interface, scripted (Linux: xvfb-run -a npm run test:ui)
    npm run fixtures       # regenerate synthetic sheets and envelopes
    npm run dist           # unsigned macOS app + dmg in dist/
    npm run dist:win       # Windows x64 folder + NSIS installer (cross-builds on a Mac)
    npm run dist:all       # both

Run `npm test` and `npm run test:ui` before calling anything done. `test:flow`,
`test:migrate` load better-sqlite3 built for Electron, so they run under Electron's Node
via `tools/electron-node.mjs` (works on Windows, unlike `VAR=1 cmd` in npm scripts).
`test:ui` keeps the window hidden; `SHOW_WINDOW=1` to watch it.

`dist:win` on a Mac swaps node_modules' better-sqlite3 for the Windows build, then
rebuilds it for this machine. If a cross-build fails half way, run
`npx electron-rebuild -f -w better-sqlite3` before testing again.

On Node 23+, `npm ci` fails compiling better-sqlite3 for the system Node. Use
`npm ci --ignore-scripts && node node_modules/electron/install.js && npx electron-rebuild -f -w better-sqlite3`,
or install with Node 22 LTS.

Debug switches: `SS_DEVTOOLS=1`, `SS_WATCH_DEBUG=1`, `SS_AUTOTEST_SHOTS=<dir>` (screenshots
during the scripted run). Renderer console output is forwarded to the terminal.

## Layout and conventions

- `electron/` is CommonJS (main process). `renderer/` and `tools/` are ES modules via their own
  `package.json`. The renderer has no bundler: it imports `node_modules` files by relative
  path and loads pdf-lib as a global script.
- The renderer reaches the system only through `window.api` (`electron/preload.js`). Add an
  IPC channel in `main.js` with `handle()`, expose it in `preload.js`.
- `renderer/lib/` is pure logic that also runs under Node for the tests. Keep DOM and canvas
  use out of it except where already guarded (`detectSeals`, `rasterisePage`).
- Placement goes through `layoutStamps()` only, so preview and output cannot disagree.
- Output PDFs are written with `output:stage` -> commit shipment -> `output:finalize`
  (or `output:discard`). Do not write a stamped PDF any other way.
- UI copy is plain and direct. Prices in euros with two decimals.

## Gotchas

- Re-saving an envelope in macOS Preview destroys its text layer; the parser then finds no
  address. The app's own output keeps it.
- When driving the UI remotely on macOS, an occluded window can return a stale screenshot.
  Trust the forwarded renderer log, or use `npm run test:ui` with `SS_AUTOTEST_SHOTS`.
- pdf.js detaches buffers it is given; `loadPdf()` always passes a copy.
- Tracked status is not in the stamp's text. It is measured from ink in the postmark window
  (`SEAL_PROBE`), which needs a canvas: Node tests inject readings, `test:ui` measures for real.
