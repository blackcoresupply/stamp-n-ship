# v0.3.0 renderer API

What `window.api` offers for the v0.3.0 features (`electron/preload.js`). Every call returns a
promise; on failure it rejects with an `Error` whose message is a plain sentence fit to show
the user. The older calls (`api.settings()`, `api.stampSummary()`, ...) are unchanged.

## Return addresses: `api.addresses`

An address: `{ id, label, name, line1, line2, postcode, city, country_code, is_default, created_at }`.

| Call | Does | Returns |
|---|---|---|
| `list()` | all addresses, default first | `[address]` |
| `save(addr)` | insert (no `id`) or update (with `id`). Pass `is_default: true` to make it the default. The first address saved is the default. | the saved address |
| `remove(id)` | delete. If it was the default, the oldest remaining one becomes the default. | `true`, or `false` if not found |
| `setDefault(id)` | make it the default | `[address]` |

`save` rejects with a sentence when: no name, street, postcode or city; a French postcode
is not 5 digits; country is not a 2-letter code; a field is too long (label 40, name 60,
street lines 60, postcode 12, city 50). `label` falls back to the name.

An upgraded v0.2 install has one address seeded from the old settings, with **empty street
and city**. Mode B refuses it until it is completed, with a message saying so: worth showing
a "complete this address" prompt on the Return addresses screen when `line1` or `city` is
empty.

`api.settings()` (and `api.setSettings()`) now also return `return_addresses`, the same list.
The Cardmarket parser reads it from `S.settings`, so **re-fetch `S.settings = await
api.settings()` after any address change**, or mode A keeps matching the old list.
`sender_name` / `sender_postcode` are kept equal to the default address automatically.

## Create an envelope (mode B): `api.envelope`

A spec:

```js
{
  size: 'C6' | 'DL' | 'C5' | 'custom',
  widthMm, heightMm,              // custom only: landscape, 140 x 90 up to 324 x 229
  recipient: { name, line1, line2, postcode, city, countryCode },   // countryCode 'FR', 'DE', ...
  returnAddressId,                // optional: default address if omitted
  productId,                      // optional: default domestic/international product from Settings
  acceptUpgrade,                  // optional: true once the user OKs a dearer stand-in stamp
  orderId, marketplace, notes,    // optional, stored on the shipment
}
```

| Call | Does | Returns |
|---|---|---|
| `sizes()` | presets and custom limits | `{ presets: [{ id, label, widthMm, heightMm }], custom: { minWidthMm, minHeightMm, maxWidthMm, maxHeightMm } }` |
| `preview(spec)` | builds the envelope with a dashed STAMP box where the stamp goes. **Reserves nothing.** Never rejects for user mistakes. | see below |
| `create(spec)` | reserve, build, stamp, validate, stage, record the shipment, finalise | `{ shipmentId, outputPath, kept, stamp: { id, code, productId, label }, trackingNumber, upgraded, changedText }` |

`preview` returns:

```js
{
  bytes,              // Uint8Array PDF (null if the size is invalid or there is no return address)
  pageWidth, pageHeight,          // points
  size,               // { id, widthMm, heightMm } or null
  ready,              // true when create(spec) would go through
  problems,           // [sentence]: show them; create is refused while there are any
  product,            // { id, label, price_cents, tracked, scope } the postage chosen
  available,          // stamps of that product in stock
  upgrade,            // null, or { id, label, price_cents, extra_cents } when out of stock
  changedText,        // true if letters outside the PDF font were simplified (Ł -> L)
}
```

- Show `problems` under the form; enable the Create button only when `ready`.
- Out of stock with `upgrade` set: show "use X instead, €N more" with a confirm control, then
  send `acceptUpgrade: true` in both `preview` and `create`.
- `create` rejects with the same sentences if anything changed in between (stock gone, address
  deleted). Nothing is recorded and no file is written when it rejects.
- Disable the button while `create` is running: two clicks make two envelopes (two stamps,
  never one stamp twice).
- `kept: true` means the PDF could not be moved into the output folder after the shipment was
  recorded (a locked file, mostly on Windows, after retries): it is safe in the app's staging
  folder at `outputPath` and moves to the output folder at the next launch. Say so, and do not
  offer to print the envelope again. `api.envelope.stampA` (mode A) returns `kept` the same way.
- `create` does not open the PDF. Call `api.openOutput(outputPath)` when
  `settings.open_pdf_after_generate === '1'`, as mode A does.
- Render the preview the same way as mode A's (pdf.js on `bytes`).

## Blackcore Supply buttons: `api.site.open(target = 'home')` (v0.4)

Opens a page in the user's browser. `target` is one of:

| target | opens |
|---|---|
| `'home'` | `https://blackcoresupply.com/` |
| `'supplies'` | `https://blackcoresupply.com/#shop` |
| `'tools'` | `https://blackcoresupply.com/downloads/` |
| `'community'` | `https://www.reddit.com/r/blackcoresupply/` |
| `'update'` | the download page from the last update check (`api.updates.status().page`); rejects with "There is no download page yet: check for updates first." before any check |
| `'/downloads/#<id>'` | a tool's entry on the downloads page, `<id>` matching `^[a-z0-9-]{1,40}$` (the "More tools" panel) |

Anything else rejects, including the free-form paths 0.3 accepted (`'/'`, `'/tools/...'`): use
`'home'` instead of `'/'`. Returns `{ url, opened }` (`opened` is false in scripted test runs).
A link in the window opens only when its address is exactly one of these pages; every other
navigation is refused, so use buttons and `api.site.open`, not plain links.

## Terms: `api.terms`

| Call | Returns |
|---|---|
| `status()` | `{ acceptedVersion, acceptedAt, currentVersion, accepted }` (`accepted` is true when the accepted version is the current one) |
| `accept(version)` | the new status. Rejects unless `version === currentVersion`. |

Show the first-launch Terms screen while `accepted` is false. `currentVersion` is
`TERMS_VERSION` in `electron/site.js`; bump it when the Terms text changes in a way users must
accept again.

## Stamp size notice (setting `scale_notice_ack_pct`)

Postal terms and local law may forbid changing a stamp. The app keeps 100% as the default and
still lets the user pick another size; when they do, the UI shows a notice and lets them go on.

Show the notice when `settings.stamp_scale_pct !== '100'` and
`settings.scale_notice_ack_pct !== settings.stamp_scale_pct`. When the user goes ahead, save
`api.setSettings({ scale_notice_ack_pct: settings.stamp_scale_pct })`. An install upgraded with
146% saved has `scale_notice_ack_pct` empty, so it sees the notice once after the upgrade.

## Licences: `api.licenses`

| Call | Returns |
|---|---|
| `list()` | `[{ id, title, license, html, available }]`: Stamp'n'Ship, Electron, Chromium, PDF.js and its standard fonts (Foxit, Liberation) and cmaps, pdf-lib and its fonts and PNG decoder, better-sqlite3, node-addon-api, pako, tslib, the Archivo typeface |
| `read(id)` | the notice text. `chromium` is a large HTML file: prefer `open` for it |
| `open(id)` | opens the notice file in the system's default viewer (a local file, no network) |

The packaged app carries these files inside the app (`Resources/licenses/`).

## No network from the window

The window's spellchecker is off and its session cancels every http(s)/ws request, so nothing
the renderer does can reach a server. `api.site.open` hands Blackcore pages to the user's
browser instead. The app's only own request is the update check, made by the main process
(`api.updates`, below), never by the window. Do not load fonts, images or scripts from the web in the UI: they will fail.

## Crop check: `api.crop` (audit N1)

Every stamp's cut is checked once before it can be used: the renderer builds the stamp's
one-stamp page, removes every clip, renders it at 150 dpi and refuses the stamp if any ink
lands outside its cell (`renderer/lib/cropcheck.js`). Main stores the result per stamp;
**only stamps that passed can be reserved**, in both mode A and mode B.

| Call | Returns |
|---|---|
| `pending()` | `[{ sheetId, storedPath, stamps: [{ id, pageIndex, x, y, w, h }] }]`: stamps not checked yet |
| `setVerified([{ id, ok, note }])` | number of stamps updated (used and void stamps are left alone) |

The UI must run the check **at start-up and right after every import**, before assigning
stamps:

```js
import { runPendingCropChecks, domCanvas } from './lib/cropcheck.js';
const r = await runPendingCropChecks(api, { lib: window.PDFLib, loadPdf, createCanvas: domCanvas },
  (done, total) => { /* optional progress */ });
if (r.failed) toast(`${r.failed} stamp(s) could not be cut cleanly from their sheet and will not be used.`, true);
```

It takes about 35 ms per stamp. Stamps imported before v0.3 are checked on the first launch.
`api.stampSummary()` rows now have `available` (passed, ready to use), `unchecked` (waiting)
and `refused`; `api.sheets()` rows the same. Show refused stamps as unusable, with the
stored `crop_note` from `api.stamps()` rows, and suggest keeping the sheet and reporting it.

## Restoring a backup: `api.restoreBackup(name)`

`name` is a `name` from `api.backups()`. Main backs up the current database first, restores the
chosen one, applies the used-codes ledger (stamps printed after that backup stay void) and
reloads the window about 300 ms after answering. Returns `{ restored, savedAs, voided }`: show
"Restored <restored>. <voided> stamp(s) printed after that backup stay used. Your previous data
was saved as <savedAs>." Ask for confirmation first and refuse while envelopes are queued.
Main itself refuses ("Envelopes are being made right now...") while any envelope is staged and
not yet finalised or discarded, or a mode B create is running.

## Stamps without a usable SD number

`detectStamps` cells carry `codeIssue`: `null`, `'missing'` (no SD number found) or
`'unrecognised'` (a number of a shape never seen on a real stamp). Such stamps are never
imported; main also refuses them and returns them in `skipped` with `issue` and a sentence. For
`'unrecognised'` show: "This stamp's code doesn't look like any stamp code we have seen, so it
was not imported. Please tell us so we can check."

## Stamp a marketplace envelope in one call: `api.envelope.stampA(spec)` (audit H5)

Mode A's generation now runs in main like mode B. Switch `renderer/ui/shipment-a.js` to it:
reserve stamps as today, then for each ready envelope call

```js
const r = await api.envelope.stampA({
  envelopeBytes,            // Uint8Array of the marketplace PDF (as read with api.readMany)
  pageIndex,                // page of that file
  stampIds,                 // the stamps reserved for this envelope (1 to 6)
  offset,                   // the preview drag offset { dx, dy } in points, or null
  keepOut,                  // analysis.safeRects: printed text the stamp must not cover
  filename,                 // output file name, e.g. `${orderId}-${name}.pdf`
  shipment: { order_id, marketplace, recipient_name, recipient_address, dest_country,
              dest_country_code, scope, product_id, source_pdf, source_page, notes },
});
// -> { shipmentId, outputPath, kept, stampRects, trackingNumber }
```

Main reads the sheets from its own records (never bytes from the renderer), composes with the
saved placement plus `offset`, checks the stamps are on the page, apart and clear of `keepOut`,
checks the postage (scope, value, tracked), decodes the finished PDF and requires exactly the
reserved stamps' SD numbers in it, then stages, records the shipment (tracking number from the
tracked stamps) and finalises (`kept` as in mode B). It rejects with a sentence; then nothing is
recorded or written and the stamps stay reserved, so the row can be fixed or its stamps released
as today. Approvals (already stamped, dearer stand-in, combined stamps) stay in the UI: only
call `stampA` for rows the user has cleared.

`api.stageOutput`, `api.finalizeOutput`, `api.discardOutput` and `api.commitShipment` are gone
(audit N12): `stampA` and `envelope.create` are the only ways to write a stamped envelope.

`stampA` also refuses an envelope that already carries the SD number of any stamp in the
inventory or the used-codes record ("This envelope already carries a stamp from your
inventory."), and one whose text cannot be decoded ("This envelope has text that cannot be
checked for stamps, so it was not stamped."), audit N11. Every envelope written before v0.3
hides a whole stamp sheet, so this catches old outputs dropped back in. Show the sentence and
leave the row blocked.

## What the window may read and do (audit S1-S3)

- `api.readMany(paths)` reads only PDFs main has seen offered: chosen in `api.pickEnvelopes` /
  `api.pickStampFiles`, reported by `api.onWatched`, written by the app (outputs, batch files),
  or dropped on the window (the preload reports real drops to main itself; keep using
  `api.pathForFile` on the dropped File as now). Anything else rejects with a sentence.
  Size cap 50 MB.
- `api.sheetBytes(sheetIdOrStoredPath)` returns only imported stamp sheets: pass the sheet's id
  or its `stored_path` from the database.
- The renderer is sandboxed, may navigate only to its own `index.html`, cannot open webviews,
  and every permission request (camera, notifications, ...) is denied.
- Renderer `console` output reaches the terminal only with `SS_DEVTOOLS=1` or in scripted runs.

## Reports and CSV export: `api.reports` (audit P2)

| Call | Returns |
|---|---|
| `summary({ from, to })` | `{ from, to, envelopes, cancelled, postageCents, stampsUsed, byProduct: [{ productId, label, stamps, postageCents }], byCountry: [{ countryCode, country, envelopes, postageCents }], byMonth: [{ month: 'YYYY-MM', envelopes, stamps, postageCents }] }` |
| `exportCsv({ from, to, includeCodes })` | asks where to save, writes the file; `{ path, rows }`, or `null` if cancelled |

Dates are `YYYY-MM-DD`, both ends included, either may be left out. Cancelled shipments are
counted apart and left out of the totals. Prices are in cents (show euros with two decimals).

The CSV is made in main: every field quoted, a value starting with `= + - @`, tab or CR gets a
leading apostrophe so Excel and Numbers never run it, UTF-8 with BOM. SD numbers (tracking and
stamp codes) are only in it with `includeCodes: true`; offer that as an explicit option. Replace
the renderer's own CSV builder (`renderer/ui/shipments.js`) with `api.reports.exportCsv`.

## Small additions (2 Dec)

- **Same order twice (audit K2):** `api.envelope.stampA` and `api.envelope.create` refuse an
  `order_id` / `orderId` that already has a printed (not cancelled) shipment: "Order X was already
  stamped on <date>. Confirm to stamp it again with another stamp." Ask the user, then send
  `confirmRepeat: true` in the same spec.
- **6-month validity:** `api.stamps()` rows have `bought_on` (the sheet's purchase date, or the
  import day when there is none: `bought_on_is_import_day` is 1 then, so say "imported" rather
  than "bought"), and `old_warning` (1 when that date is over 6 months ago). `api.stampSummary()`
  rows have `old` (unused stamps over 6 months old); `api.sheets()` rows have `bought_on`,
  `bought_on_is_import_day`, `old_warning` and `used_up` (every stamp used or void: time to tell
  the user to delete or discard their copy of the sheet file).
- **Return address as printed (audit K3):** mode B shipments store `return_address_text`.
- **Terms first (audit K4):** the watched folder is not watched until the Terms are accepted;
  `api.terms.accept` starts it. Quit should call `app.quit()` through IPC (renderer/ui/chrome.js).

## Check old envelopes: `api.exposed` (audit N11)

Every envelope written before v0.3 hides the whole stamp sheet it was cut from, so its unused
stamps can be printed again from the file. An import-screen action "Check old envelopes" lets
the user find those files and take the stamps out of stock. Files are never deleted by the app.

| Call | Returns |
|---|---|
| `check()` | shows a folder picker, scans every PDF in it (read only); `null` if cancelled, else `{ folder, scanned, withCodes, exposed: [codes of stamps still available or reserved], lockable: [codes of stamps already voided by hand but not yet locked], files: [{ path, name, codes: [{ code, status }], unreadable, error }] }`. Pass `[...exposed, ...lockable]` to `voidCodes` so the hand-voided ones are locked too (audit N20). |
| `voidCodes(codes, reason)` | voids those stamps and records them (and any already void) as used-up so no restore, re-import or "restore stamp" revives them; `{ voided, alreadyVoid, refused: [{ code, reason }], unknown, notInLastCheck }`. Used stamps are refused and stay used. Only codes from the last `check()` are accepted (audit N22): pass `result.exposed`; anything else comes back in `notInLastCheck`, and if none is left it rejects ("Check the folder again before voiding"). |

Suggested screen: "N files still hold M stamps you have not used. Anyone who opens those files
could print those stamps." List the files (name, how many unused stamps), with a "Show in
Finder / Explorer" button per file (`api.revealOutput(path)`) and one "Void these M stamps"
button (`api.exposed.voidCodes(result.exposed)`, ask for confirmation first). Show codes by
their last 4 characters only.

## Audit 6 notes for the UI

- **Envelopes that already carry a stamp (N17):** `stampA` now refuses any incoming envelope
  that carries an SD number at all, inventory or not ("This envelope already carries a stamp,
  so it was not stamped again."). The "already stamped, OK to continue" approval can still
  cover an envelope flagged for other graphics, but never one with an SD number: show the
  sentence and leave the row blocked.
- **Check old envelopes (N16):** a file in `api.exposed.check().files` with `unreadable > 0`
  could hide codes: mark it "Check this file" and count it with the files that need attention.
- **Print files (N18):** `api.writeOutput` writes only `.pdf` and `.csv`; a PDF must carry no SD
  number except those of stamps already used (the merged batch file passes).
- **Return address (v0.2 upgrades):** `api.addresses.list()` rows have `complete` (name, street,
  postcode and city all filled). An upgraded install has one address with only a name and
  postcode. Do not ask at launch: ask the first time the user opens "Create an envelope"
  (mode B) and the chosen or default address has `complete === 0`, with a short form for the
  street and city. Mode A does not need it.
- **Licences (N19):** `api.licenses.thirdParty()` lists every package shipped in the app
  (name, version, licence), generated from the lockfile by `tools/gen-third-party.mjs`; each
  has its notice in `api.licenses.list()`. Replace the old hand-made list (it still named
  Electron 33 and @napi-rs/canvas).
- **Licences (audit N25):** `api.licenses.list()` now also carries the Archivo typeface
  (`archivo`, OFL-1.1, from `renderer/assets/fonts/OFL-Archivo.txt`), so it covers everything
  the app ships. Since 0.3.1 (audit N27) the Licences screen shows only these rows: the old
  generated `notices.js` and its generator are gone.

## Start-up report: `api.info().startup` (0.3.0 release fix)

`{ folders: [{ key, label, from, to }], errors: [{ step, message }] }`. A data folder brought over
from another Mac keeps that Mac's output and watched folders (`/Users/<other user>/...`). Start-up
moves each folder this user cannot use to this computer's default (`to`; `null` when the default
cannot be used either) and stores a note in the `folders_moved_note` setting. Steps after the
database opens never stop the window; a failed one is listed in `errors`. `renderer/app.js`
`startupNotice()` shows both once, before the migration notice. Shipments keep their old absolute
paths: opening one that is not on this computer says so (`api.openOutput`).

## Update checks: `api.updates` (v0.4)

Main process only; the feed format and what is sent are in `docs/UPDATES.md`. Nothing is checked
on its own until the user says yes.

| call | returns |
|---|---|
| `api.updates.status()` | the status below, from the cache (no request) |
| `api.updates.setConsent(yes)` | `yes` must be `true` or `false`. `true` allows the daily check and runs it at once when due; `false` stops it. Returns the status plus `started` (a check began). |
| `api.updates.check()` | checks now, with or without consent ("Check now"). Never rejects: a failure is in `error`. A second call while one runs returns the same result. Within a minute of the last attempt it makes no request and returns the cached status with `recent: true` (say "Checked a moment ago"). |
| `api.onUpdates(cb)` | `cb(status)` after every check, manual or daily. |

Status:

```js
{
  consent: null | true | false,   // null: not asked yet, show the one-time question
  lastChecked: '2026-12-03T10:00:00.000Z' | null,   // last good check (ISO)
  current: '0.4.0',               // this app
  latest: '0.5.0' | null,         // from the feed
  available: true,                // latest is newer than current (semver)
  unsupported: false,             // current is below the feed's minimum_supported: say so plainly
  notes: 'Plain text, may contain line breaks', date: '2027-01-15', page: 'https://blackcoresupply.com/downloads/#stamp-n-ship',
  files: [{ name, platform, size, sha256 }],   // to show checksums
  history: [{ version, date, notes }],
  error: null | 'offline' | 'The update feed ...',   // last attempt; offline is normal, keep it quiet
  checking: false,
}
```

For the screens:
- **Consent prompt:** show once while `consent === null` (after the Terms). Two buttons, e.g.
  "Check daily" (`setConsent(true)`) and "Not now" (`setConsent(false)`). The Updates tab offers to
  change it later. Say that the check sends only the app's version.
- **Updates tab:** current and latest version, `date`, `notes` (render as text with line breaks,
  never as HTML), "Check now" (`check()`), the daily setting, and when `available`, a "Download"
  button calling `api.site.open('update')`. `lastChecked` as "Last checked ...". `error ===
  'offline'`: a quiet "Could not reach the update server" only after a manual check.
- **Notification:** on `onUpdates` with `available` (and on start-up from `status()`), a small
  banner or badge on the Updates tab. Never a modal on its own.
- `update_consent` and `update_state` are in the settings table but `api.setSettings` ignores
  them: change consent only through `setConsent`.
- Scripted runs (test:ui) read the synthetic feed `tools/fixtures/updates/updates-0.5.0.json`
  through `SS_AUTOTEST_UPDATES_FEED` and never reach the network.
