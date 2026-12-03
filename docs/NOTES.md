# Technical notes

Facts the code depends on, measured from real files during development. If La Poste or
Cardmarket change their formats, this is what to re-measure. Real files are never committed;
`node tools/inspect.mjs <file.pdf>` dumps a PDF's text items with coordinates.

## La Poste "Mon Timbre en Ligne" sheets (`Etiquette_Mtel_*.pdf`)

- A4. Stamps in a 3-column grid: 4 rows (12 stamps) on a single-product purchase, 8 rows
  (24 stamps) when one purchase holds two products.
- Each stamp cell is **63.1 x 33.5 mm (178.74 x 94.92 pt)**. Column pitch **187.1 pt**, row
  pitch **96.1 pt**. First cell top-left at (21.0, 37.7) pt from the page's top-left corner.
- **Anchor:** every stamp prints `Timbre imprimé sur laposte.fr` at cell origin
  + (5.1, 5.77) pt (bottom-left origin). One hit = one stamp.
- The **SD number** is real text, printed vertically. On a tracked product it is the tracking
  number. On an untracked stamp it is an anti-fraud serial and must not be stored as tracking.
- **SD format:** `^[0-9]{14}[0-9A-Z]$`, exactly 15 characters: 14 digits then a digit or a
  capital letter. Measured on 2 Dec 2026 with `tools/sd-shape.mjs` on 96 real stamps from 5
  sheets (Lettre Verte, Lettre Verte Suivie and international products): all 96 had this shape,
  82 ending in a letter and 20 in a digit. The numbers themselves were never written down.
  The label's text is always `SD : <15 characters>`, followed by a separate run of digits
  `DD DD DDDD`. The reader (`renderer/lib/sdcode.js`, copy of the pattern in `electron/db.js`,
  kept equal by `test:sdcode`) takes whitespace-separated tokens after the label until they make
  exactly 15 characters and never glues the following digits on; a code split over pieces is
  joined the same way. A stamp whose code does not match exactly has no code and is never
  imported: main refuses it with "doesn't look like any stamp code we have seen; tell us", and
  detection marks it `codeIssue: 'unrecognised'` (or `'missing'`).
- Product name ("Lettre verte", "Lettre internationale") and weight ("Max 20g") are real text.
  Scope is decided from the product name first: "FRANCE" also appears on domestic stamps as
  the country of issue.
- Newer sheets add a `Validité : <date>` line; parsing ignores it.
- **Tracked** status is not in the text: the round COURRIER SUIVI postmark is vector art. It
  is detected by rasterising the page once (1240 px wide) and measuring the fraction of dark
  pixels (luminance < 160) in a window 55-76% across and 22-56% down each cell. On a real
  mixed sheet untracked stamps read 0.0000 and tracked ones 0.249-0.254; the threshold is
  0.05. If rasterising fails, tracked is left unknown and the import screen says it is a guess.

## Cardmarket envelopes (`envelope-<orderId>-<unixtime>.pdf`)

- Two sizes: **C6 162 x 114 mm** (small orders) and **C5 229 x 162 mm** (larger).
- Producer tFPDF. Text only: no images, no barcode, no QR. A fresh envelope paints no
  graphics, which is how "already stamped" is detected when the text layer is damaged.
- Two layouts. Usual: sender top-left, recipient centre-right. Variant: sender squeezed into
  two ~7 pt lines directly above the recipient (13 pt) in the same column. The parser pulls
  sender lines out by configured name/postcode first, and splits blocks on a type-size jump
  (ratio > 1.4), or else treats the topmost block as the sender.
- The filename gives the order ID.
- Weight is not printed, so the app cannot know it; the default is the 20 g tier.

## Placement

The default scale is 100% (63.1 x 33.5 mm). The author's own calibrated hand placement: 146% scale, 2.0 mm from the right edge, 1.3 mm from
the top. At 146% a stamp prints 92.1 x 48.9 mm. Placement is measured from the page edges,
so it works unchanged on C6 and C5.

## Composition

The stored sheet PDF is embedded once per stamp with pdf-lib `embedPage(page, boundingBox)`:
vector, correct physical size, clipped to the cell. `embedPage` alone would carry the whole
sheet page (every other stamp's text and SD number) invisibly into the output, and at 100%
scale that hidden text lines up with sheet geometry, so a re-dropped stamped envelope read as a
stamp sheet. Since v0.3.0 the sheet page is never embedded, and since audit 2 the cut is checked by
rendering: each stamp's one-stamp page is rendered at 150 dpi with every clip removed and every
form's bounds widened, and the stamp is refused if any ink lands outside its cell
(`renderer/lib/cropcheck.js`, run once per stamp at import; only stamps that passed can be
reserved). Forms crossing the cell edge are cut recursively into new forms bounded to the cell;
paths are judged per subpath; text runs by their estimated glyph extent (real widths when the
font has them, 0.6 em otherwise). SD numbers are counted in output files by decoding the content streams through each font's
ToUnicode map or encoding (`renderer/lib/pdftext.js`), not by pdf.js; text a font gives no way to
decode is reported as unreadable, never as "no SD number". Real sheets draw their text in a way
the first, literal-only scanner could not read (check-crop showed 0 SD numbers on all 96 real
stamps while detection, through pdf.js, read every one); fixtures in `tools/fixtures/encoded/`
(Type0/Identity-H with ToUnicode, one glyph per TJ string, custom Differences) cover this.
Adversarial sheets in `tools/fixtures/adversarial/` (page in
one form, sheet-wide path, one line through all cells, text running across cells, invisible
text, full-page picture) are either cut cleanly or refused, never leaked (`npm run test:crop`). `buildStampAsset` (`renderer/lib/cropstamp.js`)
makes a standalone one-page PDF the size of the cell, and `verifyStampPage` walks every
operator, forms included, and refuses the stamp if any text starts, or any picture or form
sits, outside the cell (2 pt slack for pictures). The content stream is cut to the cell first: text runs starting outside the cell, and paths, images and forms
wholly outside it, are dropped; clipping paths and the cell's own content are kept byte for
byte. A one-stamp output now holds exactly one SD number and is ~9 KB instead of ~176 KB
(synthetic sheets). Not yet measured on a real La Poste sheet: run
`node tools/check-crop.mjs <Etiquette_Mtel_*.pdf>` on one; it prints, per cell, the SD numbers
found in a test output (expect exactly one, its own).

## Postage catalogue

Seeded from La Poste rates effective 1 Jan 2026 (`electron/postage.js`). Domestic: Mon Timbre
en Ligne rates. International tracked: online rate. International untracked: counter rate
(no online equivalent published, so marked not printable). Destinations outside the EU are
counter-only (customs paperwork) and never stamped automatically. Prices are editable in
Settings and should be checked against laposte.fr before being used for accounting.

## Performance (measured 2 Dec 2026, MacBook Apple Silicon, Electron 45)

`node tools/electron-node.mjs tools/perf.mjs`, synthetic data, throwaway folder:

| Step | Time |
|---|---|
| Import 5 sheets (120 stamps), detection included | 136 ms |
| Crop check of 120 stamps (render at 150 dpi, clips removed) | 1.8 s (about 15 ms a stamp) |
| Analyse 9 envelopes (pdf.js) | 10 ms |
| Mode A, 60 envelopes stamped in main (`envelope:stampA`) | 0.97 s (median 16 ms, slowest 25 ms each) |
| Mode B, 30 envelopes created in main | 0.51 s |
| Peak memory (rss) over the whole run | 313 MB |
| App start to window loaded (`SS_STARTUP_PROBE=1`, three runs) | 468 to 502 ms |

Each envelope includes cutting the stamp from its sheet, the proof, composing, decoding the
output to check the SD numbers, staging, the database transaction with the fsynced ledger write,
and the rename. Mode B also writes a database backup after each envelope. Nothing needed
speeding up. The first v0.3 launch on an upgraded install checks every unused stamp once (about 15 ms
each, so under 2 s for 100 stamps); later launches have nothing to check.
