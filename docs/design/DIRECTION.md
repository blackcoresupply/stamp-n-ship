STAMP'N'SHIP UI DIRECTION (v0.3.0)

1 Dec 2026. For the renderer, to build from directly. The quality bar is Inkdial's interface, another
Blackcore Supply tool. Where this and the old renderer differ, this wins.

THE DIRECTION
A franking desk, not a spreadsheet. Black case, one blue stamp, numbers you can read at arm's length.
Inkdial's base carried over whole: black print-instrument panels, Archivo, the 4 to 64 spacing scale,
quick purposeful motion. Stamp'n'Ship blue is the only colour, used the way Inkdial keeps CMY to its dial.
Three moves do most of the work:
  1. New shipment opens on one clear choice: A, stamp Cardmarket envelopes, or B, create an envelope.
  2. The envelope preview is the hero of both modes: large, on a panel, the stamp in blue until it lands.
  3. Every screen ends in the same footer: "by Blackcore Supply", Terms, Privacy, Licences.

LIMITS
  Offline: Archivo bundled in renderer/assets/fonts (SIL OFL, licence beside it), system mono. No network
  requests except the user clicking the Blackcore link (api.site.open). No new libraries.
  Don't touch electron/* or renderer/lib/*. Placement goes through layoutStamps() only. Output still goes
  stage, commit, finalise. The printed envelope stays white and unchanged.
  Copy: plain and direct, euros with two decimals, no em dashes, no apologies, no hedging.
  Terms and Privacy text is written from checked legal facts, never invented. Until it exists the
  screens carry marked placeholders.

1. PALETTE
  Surfaces (as Inkdial)
    --black      #0A0A0C   window
    --panel      #121316   cards, side rail
    --panel2     #1B1C20   hover, selected row, input fill
    --line       #26272A   dividers, card borders (decorative only)
  Text, ratios on --black / --panel
    --ink        #F2F2F0   17.6 / 16.6   headings, values, primary labels
    --ink2       #B9BAB6   10.1 / 9.5    body
    --ink3       #9A9C97   7.1 / 6.7     captions, labels
    --control    #7C7E7A   borders of inputs, buttons, drop zones. Not text.
  Status: text and a 1 px border, never a fill
    --ok         #4CB884   ready, arrived, available
    --warn       #D9A040   needs an OK, low stock, placeholder
    --error      #FF7A7A   blocked, failed
  Accent, the stamp
    --blue       #4466FF   4.3 / 4.1   logo, the stamp in previews, active nav marker, selected mode
                           border, progress fills, meters. Graphics and 18 px+ text only.
    --blue-ink   #8EA2FF   8.3 / 7.8   blue text at any size (queue count, default badge, links in copy)
    --blue-a     #4466FF26             wash behind the stamp on a preview and the selected mode card
  Rule: buttons stay neutral (ink on black). Blue marks the stamp and where you are, nothing else.

2. TYPE
  --sans: Archivo, "Helvetica Neue", Arial, sans-serif   weights 400, 700, 800
  --mono: ui-monospace, Consolas, Menlo, monospace       SD codes, tracking numbers, order IDs, file names
                     Size/line px     Weight   Tracking    Colour
  h1 (screen title)  32/36            800      -0.02em     ink
  h2 (card title)    20/26            700      0           ink
  Lead               16/24            400      0           ink2, max 640 px
  Body               14/22            400      0           ink2
  Label              12/16            700      0.12em caps ink3
  Footer             13/20            400      0           ink3
  Stat hero          40/40            800      -0.02em     ink, tabular
  Value in tables    mono 13/20, tabular; money and counts right aligned
  Desktop app, so body is 14 (Inkdial's 16 is for a web page read once). Every number tabular-nums.

3. SPACING AND SHAPE
  Scale: 4, 8, 16, 24, 40, 64 px only.
  Window: min 1100 x 700. Side rail 232 px. Content max 1120 px, gutter 40 at 1280 and up, 24 below.
  Card padding 24. Gap between sections 24, 40 between the header and the first card. Gap in a group 16.
  --radius 8 on cards, inputs, buttons. Inner boxes 4. No shadows at rest, no gradients, except the
  modal (one soft shadow so it lifts off the page).

4. COMPONENTS
  Primary button: height 40, padding 0 20, background ink, text black, 14/20 700. Hover #FFFFFF.
    Press translateY(1px). Disabled: background --line, text ink3. One per screen.
  Secondary: same size, transparent, 1 px --control, text ink. Hover border ink, background --panel2.
  Quiet: no border, text ink2. Hover ink, underline.
  Small (in rows): height 28, padding 0 10, 12/16 700.
  Focus, everything: outline 2px solid ink, offset 2px.
  Input and select: height 40, padding 0 12, --panel2, 1 px --control, radius 8. Hover border ink.
  Segmented control: Inkdial's, the selected fill slides between options (var(--mid)).
  Mode cards (New shipment): two large cards side by side, 1 px --control. Each has a drawn
    illustration (A: a Cardmarket envelope with a stamp landing; B: a blank envelope being drawn with
    its size), the letter A or B in Label style, a title and one line. Hover: border ink, the stamp
    lifts 4 px. Selected: 1 px --blue border, --blue-a wash.
  Drop zone: 1 px dashed --control, radius 8. Drag over: solid --blue, --blue-a wash, the stamp icon
    drops in. Compact once something is queued.
  Tables: row height 44, 1 px --line between rows, header row in Label style. Selected row --panel2
    with a 2 px --blue bar on the left. Status as a pill: 1 px border in the status colour, no fill.
  Stat tiles: --panel, Label on top, Stat hero below, numbers count up on first show.
  Stock meter (rail): available against total, blue fill.
  Messages: 1 px status border, radius 8, padding 8 16, 14/22 ink, no fill.
  Toast: bottom right, --panel2, 1 px line, rises 8 px and fades. Error toast: --error border.
  Modal: --panel, radius 8, max 680 px, scrim #0A0A0CCC, enters with a 12 px rise and fade.

5. LAYOUT
  Side rail (left, full height, --panel, 1 px --line on the right):
    Top: Stamp'n'Ship lockup (mark + wordmark), clickable, goes to Dashboard. The mac traffic lights
    sit above it (drag region 40 px).
    Nav: Dashboard, New shipment, Stamp inventory, Shipments, Return addresses, Settings. Icon 20 px
    + label 14/20 700. Active: ink text, --panel2, 2 px --blue marker on the left that slides between
    items. Rest: ink2. Queue count on New shipment in --blue-ink.
    Bottom: stock meter and "N stamps available".
  Content: header (h1, lead, actions on the right), banner if any, the screen, footer.
  Footer (every screen, rule on top, 40 px above):
    left the "by Blackcore Supply" endorsement (by + Blackcore mark + BLACKCORE SUPPLY), a button that
    calls api.site.open('/'); right Terms, Privacy, Licences (open in the modal), app version in ink3.

6. SCREENS
  First launch: a full-window Terms screen before anything else. Mark, h1 "Before you start", three
    short points (data stays on this computer, paid postage is yours to check, free software under MIT),
    a scroll box with the Terms (placeholder until the text is final), links to Privacy and Licences, one primary
    "Accept and continue". Stored through api.terms.accept(currentVersion). Shown again when the
    terms version changes.
  Dashboard: 4 stat tiles (Shipped today, In transit, Stamps available, Postage today), then two cards:
    Stock by postage (bars, not just numbers) and Recent shipments. Header actions: New shipment
    (primary), Import stamps (secondary). All-time postage and arrived count as a line under the tiles.
  New shipment: header, then the mode choice (A / B) as two cards. Once picked, the choice shrinks to
    a segmented control at the top, so switching is one click and the queue is kept.
    A, Cardmarket envelopes: drop zone, queue table left, preview right (sticky), generate bar under
      the queue: merged file toggle, Generate & print (N).
    B, Create an envelope: form left (size presets C6 162 x 114, DL 220 x 110, C5 229 x 162, Custom
      W x H mm; recipient name, lines, postcode, city, country; return address picker with "Manage";
      postage), live preview right drawn to scale with the return address, recipient block and stamp.
      Create & print runs api.envelope.create(spec).
  Stamp inventory: one summary card per postage type (available big, reserved and used small, value on
    hand, meter), then the stamp table with search and status filter. Import stamps (primary).
  Shipments: filters row, table, copy and CSV export as secondary buttons.
  Return addresses: card grid, one card per address (label, name, lines, default badge), Edit, Make
    default, Delete. Add address opens the form in a modal.
  Settings: two columns of cards: Output and folders, Postage defaults, Stamp placement, Backups,
    Postage catalogue (full width), About (version, Blackcore link, Terms, Privacy, Licences).

7. MOTION (v0.4: premium feel)
  The owner, 3 Dec 2026: "WAY more animated, a premium software feel." Motion explains what happened and
  where things went; it never waits on the user and never blocks input.

  Rules
    - Transform and opacity only. No animated width, height, top,
      left, box-shadow or background, so every frame stays on the compositor at 60 fps.
    - Nothing longer than 700 ms except the launch intro (1.1 s, skippable) and the print sequence,
      which lasts as long as the printing does.
    - prefers-reduced-motion: every animation and transition off, end states at once; the launch intro
      is not shown; count-ups show the final number.
    - One signature moment per action. Lists stagger 30 to 40 ms per item, capped at 10 items.

  Tokens
    --ease      cubic-bezier(.2,.8,.2,1)      general out
    --ease-in   cubic-bezier(.5,0,.75,0)      things leaving
    --spring    cubic-bezier(.3,1.5,.5,1)     small overshoot: chips, badges, markers
    --thud      cubic-bezier(.2,1.2,.3,1)     the stamp landing
    --fast 120ms   --mid 220ms   --slow 450ms   --stage 700ms
    Depth: --lift 0 8px 24px #0006 is set on the hover state only, not animated (shadow swaps, no tween);
    the light is a soft radial highlight in a ::before layer that fades in on hover (opacity only).

  Launch intro (once per launch, under 1.2 s, click or any key skips)
    Full window, --black. 0 ms envelope fades up and rises 12 px. 250 ms the stamp falls from above with
    a slight turn and lands with --thud on the corner; at the landing a ring of light expands from the
    stamp and fades (scale .6 to 1.6, opacity .5 to 0). 600 ms the wordmark slides in from the left,
    "by Blackcore Supply" fades in under it. 950 ms the whole intro scales to .96 and fades while the
    app behind fades up from .98. Not shown in scripted test runs or with reduced motion.

  Screens
    Change: the new screen rises 12 px and fades in (--slow). Head, then
    cards, then rows, each group 40 ms later. The rail marker slides with --spring; the active item's
    icon nudges 2 px right.

  Lists and cards
    Rows, cards and bars enter staggered (rise 8 px, fade). Queue rows arriving from a drop slide in from
    the left with a blue wash that fades.

  Numbers
    Dashboard and Reports figures count up over 700 ms (cubic out) whenever their value changes; stock
    meters fill from the left (scaleX) over --slow.

  Stamp landing (signature)
    Selecting an envelope in the preview: the stamp starts 60 px above and 10 % larger, turned -6 deg.
    It falls with --thud in 420 ms; at contact the envelope dips 1 px and recovers, and a short ink pulse
    (a ring) spreads from under the stamp and fades. Mode B's sketch does the same on every size or
    postage change.

  Print sequence (Generate)
    The button fills left to right with the progress (scaleX) and a light sweep runs across it. Each
    envelope that finishes: its queue row flashes green and its status chip pops (--spring). On
    completion a success panel rises with a tick that draws itself (stroke-dashoffset is allowed for
    this one SVG line), the count, and the actions.

  Success states
    Saved, created, imported, voided: the confirming toast rises with an icon that pops.

  Micro-interactions (every control)
    Buttons: hover lifts 1 px and shows the light layer; press goes down 1 px and to .98 (--fast).
    Inputs: focus ring fades in. Chips and badges pop in when they appear. Nav items: hover slides the
    label 2 px. Cards with actions lift 2 px on hover with --lift.

  Dialogs
    Backdrop fades (--mid); the card rises 16 px and scales from .97 (--mid, --ease).

  Blackcore panel and links
    The Dashboard's Blackcore Supply panel enters last, after the stats. Its four buttons lift on hover
    with the light layer; their arrow slides 3 px right.

  Update badge
    The rail's Updates badge pops in with --spring and pulses once (scale 1 to 1.15 to 1), never loops.

8. LOGO
  Keep Option F (envelope with the blue stamp on its corner, core band through the stamp) and its
  crimped edges. Only the stamp changes: square like the Blackcore mark (400 x 400), core band in the
  same place and size, 40 / 20 / 40 of the height, same number of perforations on every side.
  Second pass: the envelope is symmetrical again (V flap centred on it, envelope 36 lower, stamp on its
  top-right corner). Approved 1 Dec 2026.
  Masters in docs/design/logo/ (docs/design/logo/make_logo.py --source <Option F folder> rebuilds them
  and writes a before and after sheet).
  App icons rebuilt from the new master: build/icon.icns (Apple grid, 824/1024 body), build/icon.ico
  (16 to 256), build/icon.png, build/icon.svg. In-app: renderer/assets/.

9. CHECKS BEFORE HANDING BACK
  npm test and npm run test:ui green. Screenshots of every screen at 1280 x 800 and 1100 x 700 from
  the hidden test window (SHOTS=<folder> npm run test:ui). Reduced motion. No console errors. No
  network requests. Keyboard: tab through every screen, focus ring on every stop.

10. ACCESSIBILITY AND SPEED RE-AUDIT AFTER THE MOTION PASS (v0.4.1, 3 Dec 2026)
  Measured by the scripted run (npm run test:ui, renderer/ui/a11y-audit.js), on every screen
  (Dashboard, New shipment A and B, Inventory, Shipments, Return addresses, Reports, Updates,
  Settings), the side menu, and the dialogs (keyboard shortcuts, Privacy, the daily-check question,
  the success panel, the intro). These are now test steps: a regression fails test:ui.

  Contrast (WCAG 2.2: text 4.5:1, large text 3:1; disabled controls exempt)
    1,007 text elements checked. Lowest on any screen: 6.1:1 (envelope size hint, success panel
    sub-line); body copy at --ink3 on black is 6.7:1.
    Slipped: the rail's "New" update badge was blue-ink on blue, 1.9:1 (#nav .count beat .count.upd).
    Fixed: white on blue, 4.6:1.
  Focus
    Every reachable control (236 stops) draws a ring of 3:1 or more: 2 px --ink outline, 17:1 on
    black. No positive tabindex anywhere.
    The envelope size picker was 4 Tab stops with role="radio"; now one stop, arrows move the choice.
    The daily-check question opens with focus on the dialog itself, neither answer chosen.
  Names
    Every control on every screen and dialog has an accessible name (246 checked).
    Slipped: the badge's aria-label sat on a plain span, which screen readers ignore. Now visible
    "New" plus hidden ": a newer version is out", so the button reads "Updates New: a newer version
    is out".
  Timing
    The success panel left after 6 s even while you were reading it or tabbing to its buttons
    (WCAG 2.2.1). Now it waits while the pointer or focus is on it, then leaves 6 s later.
  Reduced motion
    One rule turns off every animation and transition, ::before and ::after included; the intro is
    not shown at all; JS-driven motion (view entrance, count-up, mode cards, banner, first-run, success
    tick) checks reduceMotion() first. Checked from the live style sheets in the test.
  Frames (rAF intervals while the entrance plays, 60 Hz display, hidden test window)
    Screen change:       p50 16.7 ms, p95 17.7 ms, worst 17.7 ms, 0 dropped, 60 fps
    New shipment cards:  p50 16.7 ms, p95 17.6 ms, worst 17.7 ms, 0 dropped, 60 fps
    Success panel:       p50 16.7 ms, p95 17.5 ms, worst 17.7 ms, 0 dropped, 60 fps
    Intro:               p50 16.7 ms, p95 17.3 ms, worst 17.7 ms, 0 dropped, 60 fps
    Transform and opacity only, so nothing lays out during an entrance.
  Launch to interactive
    Renderer, page start to the Dashboard taking input: 90 to 120 ms over four runs (fresh data
    folder, first launch, M-series Mac). The intro adds 1.1 s on a normal launch; any key or click
    ends it.
    Whole launch, from typing npm run test:ui to the Dashboard taking input: 0.94 s (an upper bound:
    it includes npm, Node, writing the test fixtures and creating a fresh database).
  Method notes
    A hidden test window never has focus, so :focus-visible cannot match there; the check reads the
    :focus-visible and :focus rules that apply to each control from the style sheets instead.
    Contrast is measured against what is painted under the text (elementsFromPoint), so the
    segmented control's sliding fill counts.

11. MANY ENVELOPES FROM A LIST (v0.4.1, New shipment, mode B)
  Mode B has a second switch under the A / B control: One envelope | Many from a list (same
  segmented control, arrows move it).
  Reading
    A paste box (one envelope per line) and Import CSV. Tab (spreadsheet paste), semicolon (French
    CSV) or comma, quotes as in CSV. A header line in English, French or German is recognised;
    without one, columns go name, street, [building], postcode, city, [country]. "75011 Paris" in one
    cell is split. Country by code or by name in any language the app knows; empty means France.
    200 lines at a time. Once read, the paste box folds into one line (count, Change the list,
    Import CSV) so the rows come up the screen.
  Rows
    Line, recipient (name, order number, address on one line), country, postage, status chip.
    One size, one return address, one postage for France and one for abroad per list (as
    api.bulk takes it), starting from the Settings defaults. Chips: Checking, Ready, Fix, Counter
    (outside the EU), Retype (letters the envelope font cannot print), Making, ✓ Made. "When a
    postage runs out, use the next dearer stamp" appears only when a row needs it.
    Letters (audit N37): a row whose text would print as "?" (Cyrillic, Chinese, emoji) is blocked,
    and its open row shows each line as typed → as printed under "Retype these in Latin letters"
    (red outline); letters that only lose an accent or stroke (Ł → L) stay ready and say "Will print
    as". Repeated orders (audit N39): each row with an order already stamped has its own "Stamp
    order X again" button (and Undo); only those order ids go to bulk.create.
    A row that needs fixing opens under itself with its fields and the reasons in red-outlined
    sentences, fixed in place. Opening a ready row shows its envelope (the real preview, dashed STAMP
    box) beside the fields.
  Checks
    The main process reads the list (api.bulk.parse: CSV bytes in UTF-8 or Windows-1252, or a
    spreadsheet paste) and checks every row again (api.bulk.preview, reserves nothing), counting
    stock across the list: more rows than stamps of a postage flags the extra rows, never the first.
  Creating
    "Create 3 envelopes · €11.48" asks once (stamps used, postage), then sends the batch
    (api.bulk.create): the button sweeps with "Making 3 envelopes…", then the outcomes land row by
    row (70 ms apart) as the button fills, "Made 2 of 3", each chip turning to ✓ Made with the row's
    flash. Rows to fix are left out; if the batch stops, the rows after say so and keep their stamps.
    A made row has no edit button and can never be sent again; the button is off during a batch.
    One merged print file, the success panel, a backup after the batch, as in mode A.
  Motion
    Rows rise in once when the list is read (30 ms stagger, 12 at most); chips pop only when a row's
    status changes. Found while building it: a screen kept its entrance class, so any table that
    redrew (mode A's queue while printing too) replayed its rows' rise and went blank for a moment.
    The class now comes off once the entrance has played (900 ms).

12. PRINTING FROM THE APP (v0.4.1)
  After envelopes are made (mode A, mode B, many from a list) the success panel and the result line
  offer "Print…". The dialog: printer (Settings default if it is still there, else the system
  default), and three plain facts with blue dots: actual size (never fitted to the page, or the stamp
  is no longer its real size), one copy of each envelope, how to load the tray. Picking another
  printer shows "Use this printer from now on". Print sends the file once and says where it went.
  No copies count, on purpose: a second copy of an envelope is a paid stamp printed twice, which
  the app must never make possible ("A paid stamp must never be usable twice"). A file already
  sent is not offered again; if the printer jams, the dialog says to destroy the jammed envelope
  before printing that page again from the file. Kept files (could not be moved) are never offered.
  Settings, Output and folders: "Default printer" (System default, or one printer).
  Through api.print.files(paths, { printer }), one copy. Main logs every print with its stamps
  (audit N36): a second print of any of them comes back as alreadyPrinted and the screen asks
  "Print again?" (when and where it was printed; only after a jam or misfeed; destroy the spoiled
  envelope first; logged). "Don’t print" is the focused, primary answer; only "Print again" calls
  again with reprint: true. A
  test run's pretend printer sends nothing and the toast says so. After a real print the toast asks
  to check the first envelope's stamp measures 63.1 x 33.5 mm (printing is not yet tried on a real
  printer, docs/IPC.md).

13. FRENCH (Legal's proofread, 3 Dec 2026)
  Terms, Privacy, the daily-check question (now in French under the English, buttons in both
  languages), the stamp-size notice and the Licences lines. French typography by one helper
  (legal.js fr``): U+00A0 before : and % and inside « », U+202F before ; ? !, on the fixed text only.
  The French names the real English labels (« Check now », Settings) until the app is translated.
  Dates in French ("Version du 1er décembre 2026"); Privacy carries its own date (3 Dec).
