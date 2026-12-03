# Stamp'n'Ship

*Formerly Ship & Stamp.*

A desktop app for small trading-card sellers who ship with French postage. It takes the
printable envelopes a marketplace generates (Cardmarket today), or makes an envelope for
you, puts an online stamp you bought yourself in the top-right corner, gives you a
print-ready PDF, and logs the shipment with its tracking number.

Use postage you bought yourself, for your own letters. Each stamp can be used once.
At 100% (the default) the stamp is placed at its original size.

Your stamp inventory lives on one computer only. Import each stamp sheet on one computer and
never on a second one: the app cannot see what another computer has printed, so the same stamps
would be offered on both.

It is built to make one mistake impossible: **using the same paid stamp twice.**

Everything runs on your computer. No accounts, no cloud, no tracking. Your stamps, your
customers' addresses and your shipment history stay in a local SQLite database.

> Not affiliated with, endorsed by or connected to Cardmarket or any postal service. The app
> is not approved by any postal service. Postage prices in the app are a convenience and may
> be out of date. Check them yourself.

## Privacy

The buyers' names and addresses in the envelopes you export from Cardmarket stay on your
computer. The app reads them, prints them on the envelope and keeps them in its local
database; it sends nothing about them to any server, ours or anyone else's. Its only own
network request is the update check (from v0.4): only if you allow the daily check, or press
"Check now", it reads one small file from blackcoresupply.com, sending nothing but its version
(see [docs/UPDATES.md](docs/UPDATES.md)). The Blackcore Supply buttons open pages in your browser.
(Checked on macOS. The Windows build has not yet been watched for outgoing requests; until it
has, this promise is made for macOS only.)
The envelopes it prints carry only your return address, the recipient and the stamp.

## Who it is for

- You sell on Cardmarket (or another marketplace that gives you a PDF envelope).
- You ship from **France** and buy your postage online as printable stamp sheets (the A4
  PDF you download after buying).
- You print your own envelopes.

Other countries' postage, other marketplaces and other stamp formats are not supported
yet, but the code is structured so they can be added (see *Contributing*).

## Status

Version 0.3. Version 0.2 was used in production by its author on macOS (Apple Silicon). The test
suite, including a scripted run of the real interface, passes on macOS; the Windows build has
been built and checked but not yet tried by hand on a Windows machine. Reports welcome.

### Upgrading from Ship & Stamp

On first launch Stamp'n'Ship **copies** your Ship & Stamp data (database, stamp sheets,
settings) into its own folder and tells you how many stamps and shipments came across.
Nothing is moved or deleted: the old folder stays where it was, with a note saying it has
been copied. If your watched folder was still the default `Downloads/Ship & Stamp`, it is
renamed to `Downloads/Stamp'n'Ship` with everything inside it. Your output folder is left
as it is, because past shipments link to the PDFs in it.

Quit the old app before opening the new one, and do not open Ship & Stamp again afterwards:
its inventory is frozen at the time of the copy and would offer stamps you have since used.
If the copy fails, the new app says so and quits without creating an empty database, so the
next launch simply tries again.

The copy happens **once per computer**. It leaves a marker in the old folder, and if the
Stamp'n'Ship data is later deleted the old data is not copied again (that would bring back
every stamp used since as unused). Restore a Stamp'n'Ship backup instead.

## Download

Ready-to-install builds for macOS (Apple Silicon and Intel) and Windows are on
[blackcoresupply.com/downloads](https://blackcoresupply.com/downloads/). Install steps and
known limits are in [docs/RELEASE-0.3.0.md](docs/RELEASE-0.3.0.md).

## Build from source

You need [Node.js](https://nodejs.org) 22 or newer and git.

    git clone https://github.com/blackcoresupply/stamp-n-ship.git
    cd stamp-n-ship
    npm install
    npm start

The SQLite module (better-sqlite3 13) ships ready-made Node-API binaries for macOS, Windows
and Linux, so no compiler is needed; `npm install` still tries a rebuild for Electron and
skips it quietly if there is no toolchain.

To build a standalone macOS app: `npm run dist:mac`; for Windows (also from a Mac):
`npm run dist:win`. `npm run release` builds everything for a release (macOS arm64 and x64,
Windows x64), checks each build's native module is for its own platform, and writes
`dist/SHA256SUMS.txt` (check with `shasum -a 256 -c SHA256SUMS.txt` in `dist/`). Each build carries only its own platform's SQLite binary. The results in
`dist/` are not notarised or code-signed with a developer identity (the macOS app is ad-hoc
signed), so the first launch needs right-click, Open, Open on macOS, and More info, Run anyway on
Windows.

**First thing to do:** enter your name and postcode exactly as they appear in the return
address on your envelopes (the app asks on first launch; also in Settings). That is how it
tells your address apart from the customer's. It still works without it, but less reliably
on some layouts.

Data lives in the standard per-user app data folder
(`~/Library/Application Support/StampNShip/data/` on macOS): the database
`stampnship.db`, the imported stamp sheets in `sheets/`, and automatic backups in
`backups/`.

## Watched folders (the fast way)

The app creates this tree in your Downloads folder and watches it:

    Downloads/Stamp'n'Ship/
      1 - Stamps to import/      the stamp sheets you bought online
      2 - Envelopes to stamp/    Cardmarket envelopes
      Done/
        Stamps imported/
        Envelopes stamped/

Drop a file in either inbox and the app picks it up, even if it is in the background.
Anything dropped while it was closed is collected at next launch. Files move to **Done**
only once the app has finished with them. Nothing is ever deleted.

The app looks at a file's contents, not its folder, so a stamp sheet dropped among
envelopes still goes to inventory. The same applies to files dragged onto the window and
to the file pickers. Change or disable the watched folder in Settings.

## The workflow

1. **Get stamps in.** Drop the A4 stamp sheet you downloaded into `1 - Stamps to import`, drag it
   onto the window, or use **Stamp inventory > Import stamps**. The app finds every stamp on
   the sheet, reads each SD number, and asks you to confirm the postage type before
   anything is imported.
2. **Get envelopes in.** Drop them into `2 - Envelopes to stamp`, onto the window, or via
   **Add envelopes**. Multi-page files are split one shipment per page. Each envelope is
   parsed for recipient, postcode, city and country, matched to a postage type, and
   assigned a specific unused stamp.
3. **Check the preview.** Drag the stamps if you want them elsewhere. Red outlines are
   keep-out zones; a stamp turns red if it would cover printed content, overlap another
   stamp or run off the page. Change the postage type or the country here if needed, and
   add or remove stamps. The table under the envelope shows what is on it and what it needs.
4. **Generate & print** (Cmd/Ctrl+Enter). Writes one PDF per envelope plus one merged file
   for the batch, opens it, marks every stamp used, logs the shipments and backs up the
   database. Up/down arrows move through the queue; Delete removes an envelope.
5. **Shipments.** Search by recipient, order ID, tracking number or city. *Copy order +
   tracking* puts the batch on the clipboard as `order_id<TAB>tracking`, ready to paste into
   Cardmarket. Tick **Arrived** when a parcel lands to see what is still in transit. *Cancel*
   marks an order that never went out; its stamp stays used.

### What blocks an envelope

An envelope is only printed when nothing is in doubt. It is blocked, with the reason shown,
when the country is unknown or outside the EU, no stamp is available, the postage on it is
worth less than the postage type it needs, a tracked type has no tracked stamp, a domestic
stamp is on an international envelope (or the reverse), or the placement is bad.

Some envelopes need your explicit OK (a tick box in the preview) before they print:

- the envelope already carries a stamp or graphic
- the postage it needs is out of stock and a **higher weight tier of the same product** was
  used instead (always valid postage, but it costs more; the extra is shown)
- the stamps were **combined** to reach the price (only if you switch that on, see below)

### Combining stamps

Off by default. With *Combine stamps when out of stock* on in Settings, an envelope whose
postage type has run out is given the cheapest set of in-stock stamps of the same scope
whose values add up to its price, up to *Most stamps per envelope*. **Whether the postal
service accepts several online stamps on one letter in place of a single higher tier has
not been verified.** Check before relying on it. You can also add a second stamp to any
envelope by hand from the preview.

## How a stamp can never be used twice

- `UNIQUE` index on the SD code. Importing a sheet that shares a code with an existing
  stamp skips that stamp and tells you. Codes are normalised (pieces joined, spaces removed,
  upper case) and must match the exact SD format, checked again in the main process, so the
  same stamp cannot come in twice under two spellings. A stamp without a valid SD number is
  never imported, so nothing can slip past that index (for example a stamp cut from a printed
  envelope, which is routed as an envelope anyway).
- `UNIQUE` index on sheet + page + cell.
- Re-importing a file already imported is refused by SHA-256.
- Assigning a stamp moves it `available > reserved` in one atomic SQL update, so two
  shipments can never claim the same one.
- Finalising moves `reserved > used` inside a transaction that also writes the shipment.
  If any stamp is no longer reserved, everything rolls back and no shipment is recorded.
- Closing the app or clearing the queue releases anything still reserved. Reservations
  stranded by a crash are released at next launch, but only after the staged files are dealt
  with (below), so a stamp never returns to stock while a printable copy of it exists.
- A stamp can only be voided or restored if it has never been on a shipment, checked against
  the shipment history, so a printed stamp can never return to the pool.
- Every printed SD number also goes into an append-only `data/used-codes.log`, flushed to disk
  before the shipment is recorded, with hidden copies in the output and watched folders.
  Restoring an older backup (in the app or by hand), deleting the data folder, or importing a
  sheet again voids any stamp in that record the database does not have as used.
- A stamped PDF only appears in the output folder after its shipment is recorded. It is
  staged in the app's own `data/staging/` folder first (never in the output folder) and
  deleted if recording fails. At launch, before reservations are released, a staged file
  whose shipment was recorded is moved into place; any other is deleted, as are hidden
  `.partial` files left in the output folder by earlier versions. Once a shipment is recorded
  its file is never deleted: if it cannot be moved into the output folder (a locked file, after
  retries) it stays in staging and moves at the next launch. Output files never overwrite an
  existing file.
- Envelopes created in the app (v0.3.0) go through the same path, in the main process in one
  function: reserve, build, stamp, validate, stage, record, finalise. A failure before the
  record releases the stamp and deletes the staged file. Their preview never reserves a stamp
  and shows a dashed STAMP box instead of a real one, so a printed preview is not postage.

## Backups

The database is copied (SQLite `VACUUM INTO`, consistent even while the app runs) at every
launch and after every printed batch, into `data/backups/`. The newest 30 are kept.
Settings > Backups has *Back up now*, *Open backups folder* and *Restore*. Restore from inside
the app: it backs up the current database first, puts the chosen backup in place (removing
the stale WAL/SHM files) and reopens it.

Every printed stamp's SD number is also written to `data/used-codes.log` (append-only,
flushed to disk before the shipment is recorded). A backup does not contain stamps printed
after it was taken; when one is restored, or copied over `data/stampnship.db` by hand, or a
sheet is imported again, any stamp in that log that the database does not have as used is
voided with the reason "printed before a backup was restored". So a restore can never bring a
used stamp back. The record is also kept as a hidden `.stampnship-used-codes.log` in the
output folder and in the watched folder, so it survives even if the whole data folder is
deleted: importing the same sheet again then brings its printed stamps back as void. Stamps
printed before v0.3 are added to the record at the first v0.3 launch. Never delete or edit
these files.

The stamp sheet PDFs in `data/sheets/` are needed to print stamps, so back that folder up too.

## The import confirmation

Nothing enters inventory until you say what it is. For each group of stamps on a sheet
the app shows a rendered crop of the first stamp exactly as it will print, what it read off
the stamps (product name, weight limit, destination, tracked postmark, count, unique SD
numbers), its best match from the postage catalogue with price, and **Yes / No**. No opens
the full list of postage types. Then cost per stamp, an optional supplier note, and Import.

It warns you when a sheet holds more than one kind of stamp, when the grid spacing does
not match the known stamp sheet geometry, and when the same SD number appears twice. Stamps
with no readable SD number are left out.

### Mixed sheets

One online purchase can come back as a single A4 holding more than one product, for
example untracked stamps on the top half and tracked below. The app splits the sheet into
groups and confirms each one separately.

Tracked status comes from the round COURRIER SUIVI postmark. It is vector artwork and not
in the text layer, so the app rasterises the page once and measures ink where the postmark
belongs (55-76% across the stamp, 22-56% down). On real sheets untracked stamps read 0.000
and tracked ones about 0.25, against a 0.05 threshold. If the page cannot be rasterised the
app says the tracked status is a guess.

Untracked stamps also carry an SD number. It is an anti-fraud serial, not a tracking
number. Only stamps filed as a tracked product produce a tracking number.

## How stamps are detected

Every supported online stamp prints the same one-line credit at a fixed offset inside its
63.1 x 33.5 mm cell (see `docs/NOTES.md`). That line is the anchor: one hit = one stamp. The SD number is read
from the text layer, not OCR, so it is exact.

Scope comes from the printed product name first ("Lettre verte" = domestic, "Lettre
internationale" = international), because FRANCE also appears on domestic stamps as the
country of issue. Weight comes from the printed "Max Ng".

Stamps are not split into separate files. The sheet PDF is stored once and each stamp is a
database row pointing at its region. Composition cuts the sheet's content down to that one stamp and embeds it as vector
content with pdf-lib: nothing is resized, rotated, recoloured or re-encoded, nothing is
drawn over it, and the file carries no trace of the other stamps on the sheet: the sheet page
is never embedded, only a one-stamp page proved to hold nothing outside the stamp. Every
stamp is also checked once, right after import, by rendering its cut with every clip removed:
if any ink lands outside the stamp, it is refused and never offered. A stamp that cannot be
proved clean is refused with a message, never printed. At 100% the
stamp on the envelope matches the sheet pixel for pixel (`npm run test:pixels`, 600 dpi).

## Envelope formats

Cardmarket generates **C6 (162 x 114 mm)** and **C5 (229 x 162 mm)** envelopes, in two
layouts: sender top-left with recipient centre-right, or the sender squeezed into two small
lines directly above the recipient. Both sizes and both layouts are handled. Placement is
measured from the page edges, so the stamp lands in the same place on either size.

The app can also create an envelope itself (v0.3.0): **C6 162 x 114, DL 220 x 110,
C5 229 x 162 mm** or a custom landscape size from 140 x 90 to 324 x 229 mm. Return address
top-left (pick one of several saved addresses), recipient below the stamp and clear of the
bottom 15 mm kept clear for the postal sorting codes, at most 38 characters a line. The PDF has a
real text layer, so it reads back like a Cardmarket envelope. The return address book is
also what tells your address from the customer's on Cardmarket envelopes: every saved
address is matched, not just one.

Do not open and re-save envelopes in macOS Preview before importing. It destroys the text
layer the app reads the address from.

## Postage catalogue

French postal rates effective 1 Jan 2026 are seeded into the database: the online rates
for domestic, the online rate for international tracked, and the counter rate for
international untracked. **Check them before relying on them for accounting.** Edit any
price in Settings > Postage catalogue.

Destinations outside the EU are flagged counter-only (customs paperwork) and are never
stamped automatically.

## Placement

Default: top-right corner, 100% scale (the stamp's own size, 63.1 x 33.5 mm), 2.0 mm from
the right edge, 1.3 mm from the top. Any other scale in Settings enlarges or shrinks the
printed stamp: at 146% it prints 92.1 x 48.9 mm. An install upgraded from an earlier version
keeps the scale it already had. All adjustable in Settings; dragging in the preview
moves all of an envelope's stamps together. Preview and output use the same layout
function (`layoutStamps` in `renderer/lib/compose.js`), so what you see is what prints.

## Tests

    npm test

or separately:

    npm run test:pdf     # stamp detection, classification, envelope parsing, composition,
                         # placement, postage arithmetic
    npm run test:crop    # cutting one stamp out of a sheet: nothing of the others is left
    npm run test:pixels  # at 100% the stamp on the envelope matches the sheet pixel for
                         # pixel (600 dpi), mode A and mode B
    npm run test:flow    # inventory, reservations, anti-reuse, void/restore, cancel,
                         # backups, search, arrival tracking
    npm run test:migrate # the Ship & Stamp -> Stamp'n'Ship data copy
    npm run test:addresses # return address book, v0.2 upgrade seed, terms, sender
                         # matching with several addresses
    npm run test:modeb   # envelopes created in the app: every size, preview, create,
                         # no stamp ever used twice, failures give the stamp back,
                         # nothing of Blackcore Supply printed on them
    npm run test:site    # the Blackcore Supply link opens nothing else
    npm run test:instance # a second launch on the same data quits at once (needs a display)
    npm run test:ui      # drives the real interface end to end (needs a display;
                         # on Linux: xvfb-run -a npm run test:ui)

By default the tests run only on synthetic fixtures in `tools/fixtures/`, so they give the
same result on every machine and never touch real customer data:

- three stamp sheets at the real calibrated geometry, with made-up SD numbers: domestic
  Lettre Verte 20 g, international 100 g, and a 24-stamp mixed sheet (12 untracked, 12 with
  a drawn postmark ring) - `tools/make-stamp-fixtures.mjs`
- nine envelopes with invented recipients across C6/C5, both layouts and nine countries -
  `tools/make-envelope-fixtures.mjs`

`npm run fixtures` regenerates both.

To check the parser against your own files, run with `SS_REAL_FILES=1` plus your return
address. Real sheets and envelopes are then picked up from your Downloads folder:

    SS_REAL_FILES=1 SS_SENDER_NAME="Your Name" SS_SENDER_POSTCODE="75001" npm run test:pdf

Other tools:

- `node tools/inspect.mjs <file.pdf>` dumps a PDF's text items with coordinates.
- `node tools/scan-old-outputs.mjs --db <copy of the database> <folder>` lists envelope PDFs that
  still carry SD numbers of stamps you have not used (every envelope written before v0.3 hides
  its whole stamp sheet), codes by their last 4 characters only. Read-only.
- `node tools/electron-node.mjs tools/dry-run-upgrade.mjs <copy of the app folder>` rehearses the
  first v0.3 launch on a copy of real data, in a temporary folder it deletes afterwards (its
  settings are pointed at temporary folders first), and prints counts only.
- `node tools/sd-shape.mjs <sheet.pdf>` shows the shape of every SD number on a sheet (D for a
  digit, L for a letter) and the pieces it was read from, without showing any number.
- `node tools/check-crop.mjs [--pixels] [--text] <sheet.pdf>` runs the app's crop check on every
  stamp of any sheet file and prints, per stamp, whether it is verified, the SD numbers in a test
  envelope made from it (decoded through the fonts' ToUnicode maps and encodings, expect one, its
  own), text it could not decode, and anything of the cut lying outside the stamp. `--pixels`
  also compares the stamp as placed at 100% with the sheet at 600 dpi (expect 0 pixels
  differing); `--text` shows how the first stamp's text decodes (long numbers masked). Exits
  non-zero unless every stamp passes. Read-only: writes nothing, touches no database.
- `npm run test:ui` wraps the scripted interface run. Under the hood:
  `SS_USER_DATA=<tmp> SS_AUTOTEST="<sheet.pdf>,<sheet.pdf>::<env.pdf>,<env.pdf>" SS_AUTOTEST_EXIT=1 npx electron .`
  `SS_USER_DATA` keeps it away from your real data; add `SS_AUTOTEST_SHOTS=<folder>` for
  screenshots of each screen. Never run `SS_AUTOTEST` without `SS_USER_DATA`: it would
  import and print into your real inventory.

## Debugging

    npm start                    # renderer errors are printed to the terminal
    SS_DEVTOOLS=1 npm start      # opens devtools
    SS_WATCH_DEBUG=1 npm start   # logs every watched-folder scan

Errors are also shown in the app as a red message at the bottom.

## Project layout

    electron/      main process (CommonJS)
      main.js        window, IPC, startup
      db.js          SQLite schema, migrations, inventory, shipments, return
                     addresses, terms acceptance, backups
      modeb.js       creating an envelope in the app (reserve -> commit -> finalise)
      output.js      output folder: stage, finalise, discard
      site.js        the Blackcore Supply link rules, terms version
      legacy.js      one-time copy of Ship & Stamp data
      postage.js     postage catalogue, country names, EU list
      watcher.js     watched-folder inboxes
      preload.js     the API exposed to the renderer (v0.3.0 calls: docs/IPC.md)
    renderer/      user interface (ES modules)
      app.js         all views
      lib/           PDF reading, stamp detection, envelope parsing, composition,
                     postage arithmetic (combine.js), envelope builder (makeenvelope.js)
    tools/         tests, fixtures, fixture generators, PDF inspector
    build/         app icon (icon.svg source, icon.png used by electron-builder)

Stack: Electron 45, better-sqlite3 (WAL), pdf-lib for writing PDFs, pdf.js for reading
and preview.

## Known limitations

- Weight is not printed on Cardmarket envelopes, so the app cannot know it. It defaults to
  the 20 g tier; change the postage type per shipment in the preview for heavier orders.
- Two full-size stamps anchored top-right reach into the return address. The validator
  catches it and blocks the shipment rather than printing over it.
- Combining stamps by value is built but off by default and unverified against the postal service's rules.
- No marketplace API integration. Tracking numbers are copied out manually.
- No developer code signing or notarisation. The macOS build is ad-hoc signed only, so the first
  launch on a Mac that downloaded it needs right-click, Open.

## Contributing

Issues and pull requests are welcome. Useful areas:

- support for other countries' online postage (new stamp-sheet detector plus catalogue)
- other marketplaces' envelope formats
- testing and packaging on Windows and Linux

Please run `npm test` before opening a pull request, and **never commit real envelopes or
stamp sheets**: they contain customer addresses and valid paid postage. Add a synthetic
fixture instead. `.gitignore` blocks the default stamp sheet and Cardmarket filenames as a
safety net.

## License

[MIT](LICENSE)
