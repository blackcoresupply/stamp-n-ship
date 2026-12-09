# Changelog

## 0.4.2 (2026-12-09)

- Envelopes without a stamp: make an envelope, or a whole list, with no stamp and add postage
  yourself. The stamp corner stays clear; no stamp is used and nothing goes in Shipments.
- Saved images: keep logos, QR codes and other marks in Settings, Envelope design, each with a
  name, a size (up to 30 mm) and a place: above the return address or lower left. Pick which
  ones go on each envelope; the ones marked "Every envelope" are ticked for you.
- Order number: type an order number on an envelope and it is printed under the return address.
  Switch it off per envelope or in Settings.

## 0.4.1 (2026-12-08)

- Envelope design: add your logo (PNG or JPEG) to the envelopes the app creates, top left
  above the return address, small, medium or large. It never goes under a stamp.
- Fonts: pick a font for the return address and one for the recipient: Helvetica, Times,
  Courier, or a .ttf or .otf font you add. Added fonts print accented letters as typed.

- Bulk envelopes: make many envelopes at once from a CSV file or a list pasted from a
  spreadsheet. Each envelope gets its own stamp through the same path as a single one; a
  problem stops the batch without losing the envelopes already made. One merged print file.
- Print from the app: send the app's PDFs straight to a printer, always at actual size (CUPS on
  macOS, the app's own renderer through Chromium on Windows).
- Tray and paper type: the print window lists the printer's own trays and paper types, picks
  Envelope first and remembers the choice for each printer. On macOS the matching envelope
  size is sent too; on Windows the printer's settings are changed for that print and put back.

## 0.4.0 (2026-12-03)

- Update checks: the app asks once whether it may check daily for a new version; "Check now"
  always works. It reads one file from blackcoresupply.com and sends nothing but its version
  (`docs/UPDATES.md`). It never downloads or installs anything itself.
- Blackcore Supply buttons open named pages only: the site, supplies, tools, the community and
  an update's download page.
- `npm run release` never uploads anywhere and needs no GitHub token.
- Licences lists exactly what the app ships (from 0.3.1).

## 0.3.0 (2026-12-02)

A new interface and a night of safety work. Release notes for users: `docs/RELEASE-0.3.0.md`.

Features
- New interface: a first-run flow (Terms, return address, first stamp sheet), keyboard and
  screen-reader pass, clearer empty, loading and error states.
- Create an envelope in the app (C6, DL, C5 or custom size), stamped and recorded the same way
  as a Cardmarket envelope. Previews never carry a real stamp.
- Return address book: several addresses, one default; the v0.2 name and postcode seed it once.
  Your address on an envelope is recognised against every saved one.
- Reports (postage spent, envelopes per month, by postage and destination) and a CSV export that
  spreadsheet apps open safely.
- Check old envelopes: finds PDFs written by earlier versions that still carry stamps from your
  inventory and lets you void those stamps.
- Same order stamped twice needs an explicit OK. Sheets older than six months and used-up sheets
  are flagged.
- Restore a backup from inside the app. Stamps print at 100% by default (an existing 146% is
  kept, with a one-time notice).
- "by Blackcore Supply" link, the only address the app can open. Third-party licences are inside
  the app, listing exactly what it ships.

Safety: a paid stamp can never be used twice
- C1: output files never embed the stamp sheet. Each stamp is cut to its own cell, proved, and
  checked once by rendering (no ink outside the cell) before it can be used. Pixel-exact at 100%
  on 96 real stamps.
- C2: stamped files are staged in the app's own folder, never in the output folder; staged files
  are settled at launch before any reservation is released.
- C3: Ship & Stamp data is copied once per computer, never again from the stale old database.
- H1, N5-N7, N9: an append-only record of every printed SD number (with copies in the output and
  watched folders) stops a restored backup, a deleted data folder or a re-imported sheet from
  bringing a used stamp back.
- H3, H4: SD numbers are read through the PDF's font encodings and must match the exact real
  format (14 digits, then a digit or capital letter), checked again in the main process.
  Unreadable text is refused, never taken as "no stamp".
- H5: Cardmarket envelopes are stamped in the main process in one call; the finished file must
  hold exactly the reserved stamps. The old path the window could drive is gone.
- H6: once an envelope is recorded its file is never deleted.
- N-series: envelopes that already carry any SD number are refused; print files may carry only
  stamps recorded as used; exposed and hand-voided stamps can be locked in the record; a dry-run
  upgrade tool and an old-output scanner (read-only, no names, codes by their last 4 characters).
- Hardening: sandboxed window that reads only files it was given, cannot navigate and makes no
  network requests; every permission denied; one running copy per data folder; no developer
  tools in packaged builds.

Build
- Electron 45.5, electron-builder 26, better-sqlite3 13 (Node-API, Node 22 or newer).
- `npm run release` builds macOS Apple Silicon, macOS Intel and Windows x64, each with only its
  own SQLite binary and only the runtime files, writes SHA256SUMS.txt and runs
  `npm run verify-release`, which also checks each build holds the v0.3.0 interface and matches
  its commit file for file.
- A data folder brought over from another Mac (another user name) no longer leaves the app
  running with no window. Its output and watched folders pointed into the other user's home, and
  creating them at start-up failed before the window opened. Start-up now moves a folder this user
  cannot use to this computer's default and says so once; no step after the database opens can
  stop the window. Envelopes made before keep their old path and say so if the file is not here.
  The upgrade dry run reports such folders from the real settings.
- macOS apps are ad-hoc signed (not notarised by Apple). The first 0.3.0 build had no sealed
  signature, so Finder and Launchpad would not open it on Apple Silicon; `verify-release` now runs
  `codesign --verify --deep --strict` on each app in `dist/` and inside each mounted .dmg. On a Mac
  that downloaded the app, the first open still needs right-click, Open.

## 0.2.0 (2026-12-01)

Renamed from Ship & Stamp to **Stamp'n'Ship**.

Upgrade
- First launch copies Ship & Stamp data (database via `VACUUM INTO`, sheets, settings) into
  the new data folder. The old folder is left byte-for-byte untouched, with a note. Stored
  sheet paths are re-pointed. The default watched folder is renamed with its contents.
- If the copy fails, the app stops with an explanation instead of starting on an empty
  database (which would have blocked every later retry).

Safety
- Fixed: a used stamp could be voided, which cut its shipment link, then restored to
  available and printed again. Void and restore now refuse any stamp with shipment history.
- Fixed: a stamped PDF was written before the shipment was recorded, so a failed record left
  a printable stamp on disk while the stamp stayed reusable. PDFs are now staged to a hidden
  temp file, the shipment is committed, then the file is moved into place (or discarded).
- Fixed: a stamped envelope dropped back into the app was read as a stamp sheet (its stamp's
  anchor text survives, the SD numbers do not line up), and because stamps without an SD
  number bypass the uniqueness index, confirming the import would have put a used stamp back
  into inventory. Routing now only counts stamps with a readable SD number, and stamps
  without one are never imported.
- Fixed: output files with the same name overwrote earlier shipments' PDFs.
- Fixed: the import wizard's Yes/No buttons ignored clicks until the stamp preview finished
  rendering.
- New validation before printing: postage value must cover the postage type, a tracked type
  needs a tracked stamp, stamp scope must match the destination, stamps may not overlap each
  other, output page size must match the envelope. Placement is checked for every queued
  envelope, not only the one being previewed.
- Envelopes that already carry a stamp now need an explicit OK instead of a warning.
- Automatic database backups at launch and after every batch, newest 30 kept; manual backup
  in Settings.

Features
- Several stamps per envelope: add or remove stamps in the preview; drag moves the group.
- Out of stock: a higher weight tier of the same product is used, after your OK.
- Optional, off by default: combine stamps by value to reach a price (always needs your OK).
- Country picker in the preview for envelopes whose country was not recognised.
- Cancel / un-cancel a shipment; cancelled shipments leave the in-transit count.
- First-launch prompt for the return address.
- Keyboard: up/down through the queue, Delete removes, Cmd/Ctrl+Enter generates.
- Settings inputs are range-checked.
- App icon. `dist:mac`, `dist:win`, `dist:linux` scripts.

Development
- `npm run test:ui` drives the real interface end to end (import with per-group
  confirmation, postmark detection, queueing, stand-in approval, generation, database checks)
  against a throwaway data folder. Runs in CI under xvfb.
- `npm run test:migrate` covers the upgrade, including data still only in the WAL.
- Stamp-sheet fixtures are now generated in JavaScript (`tools/make-stamp-fixtures.mjs`),
  including a 24-stamp mixed sheet. PyMuPDF is no longer needed.
- `layoutStamps()` is the single placement function shared by preview and output.
- pdf.js standard font data is configured, so the test output is free of font warnings.

## 0.1.0 (2026-10-30)

First public release.

- Import La Poste Mon Timbre en Ligne sheets, with a confirmation step per product group.
- Mixed sheets split into groups; tracked status read from the COURRIER SUIVI postmark.
- Duplicate protection: unique SD code, unique sheet cell, SHA-256 file check, atomic
  reservation, transactional commit, orphaned reservations released at startup.
- Cardmarket envelope parsing for C6 and C5 sizes and both sender layouts.
- Stamp placement preview with drag, keep-out zones and collision checks.
- Batch generation: one PDF per envelope plus a merged print file.
- Watched inbox folders with content-based routing.
- Searchable shipment log, tracking export, copy order + tracking.
- Arrival tracking (in transit / arrived) on the Shipments tab and dashboard.
- Seeded La Poste 2026 postage catalogue, editable in Settings.
- Test suite running on synthetic fixtures only.
