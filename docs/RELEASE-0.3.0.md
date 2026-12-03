# Stamp'n'Ship 0.3.0

Stamp'n'Ship puts an online stamp you bought yourself on a marketplace envelope (Cardmarket
today) or on an envelope it makes for you, gives you a print-ready PDF and logs the shipment.
It is built so that one paid stamp can never be used twice.

## What's new

- **A new interface.** On first launch it walks you through the Terms, your return address
  and your first stamp sheet.
- **Make envelopes in the app.** Choose C6, DL, C5 or a custom size, enter the recipient and
  pick a return address. The stamp is placed and checked the same way as on a Cardmarket
  envelope. Previews show a dashed box, never a real stamp.
- **Several return addresses.** Keep as many as you need, with one default.
- **Reports.** See postage spent and envelopes per month, by postage type and by destination,
  and export a CSV.
- **Check old envelopes.** PDFs made by earlier versions could carry more of a stamp sheet than
  the one stamp they used. This check finds stamps from your inventory in those files and lets
  you void them, so they are never printed again. Run it once after upgrading.
- **Safer stamps.** Each stamp is cut to its own cell and checked before it can be used. The
  app keeps a record of every SD number it has printed, so restoring an old backup or importing
  a sheet again cannot bring a used stamp back. Envelopes that already carry a stamp are refused.
- **Small prompts that matter.** Stamping the same order twice asks you first. Sheets older
  than six months and used-up sheets are marked. Stamps print at 100% by default.
- **Backups.** Restore one from inside the app.

## Install on macOS

1. Pick the right file:
   - Apple Silicon (M1 or newer; Apple menu, About This Mac, "Chip: Apple"):
     `stamp-n-ship-0.3.0-mac-arm64.dmg`
   - Intel ("Processor: Intel"): `stamp-n-ship-0.3.0-mac-x64.dmg`
2. Open the .dmg and drag Stamp'n'Ship into Applications.
3. The app is ad-hoc signed but not notarised by Apple, so macOS blocks the first open on a Mac
   that downloaded it. Right-click (or Control-click) the app in Applications, choose **Open**, then
   **Open**. If there is no Open button, try to open it once, then go to System Settings, Privacy
   & Security, and click **Open Anyway** next to Stamp'n'Ship. You only do this once.

## Install on Windows

1. Run `stamp-n-ship-0.3.0-win-x64.exe` (64-bit Windows 10 or 11).
2. The installer is not signed, so Windows SmartScreen may say it protected your PC. Click
   **More info**, then **Run anyway**.
3. Choose a folder (installs for your user only) and finish. A desktop shortcut is created.

## Upgrading

- From Stamp'n'Ship 0.2: install over it. Your data stays where it is.
- From Ship & Stamp: the first launch copies your data once into the new folder and leaves the
  old folder untouched. Remove the old Ship & Stamp app afterwards so you do not use both.
- From another Mac: if your data folder came from a Mac with another user name, the app moves the
  output and watched folders to this Mac's defaults (Documents/Stamp'n'Ship Output and
  Downloads/Stamp'n'Ship) and tells you once. Envelopes made on the other Mac stay listed; their
  files are not on this Mac.
- Then run **Check old envelopes** once.

## What stays on your computer

Everything. Your stamp sheets, your customers' names and addresses and your shipment history
stay in a local database:

- macOS: `~/Library/Application Support/StampNShip/data/`
- Windows: `%APPDATA%\StampNShip\data\`

The app has no account and sends nothing to any server. The only network use is opening the
Blackcore Supply website in your browser when you click that link. The envelopes it prints
carry your return address, the recipient and the stamp, nothing else.

## Known limits

- **Not notarised on macOS, not signed on Windows**, hence the one-time steps above. The macOS
  app carries an ad-hoc signature, which macOS needs to open it from Finder or Launchpad on Apple
  Silicon, but it does not identify a developer.
- **Windows network behaviour not yet watched.** The no-network promise has been checked on
  macOS. The Windows build has been built and checked but not yet observed for outgoing
  requests or tried by hand on a Windows machine.
- **One computer per stamp inventory.** Import each stamp sheet on one computer only. The app
  cannot see what another computer has printed, so the same stamps would be offered on both.
- Weight is not on Cardmarket envelopes; the app assumes 20 g. Change the postage type in the
  preview for heavier letters.
- Not affiliated with Cardmarket or any postal service. Check postage prices yourself.

## Check your download

Each release comes with `SHA256SUMS.txt`, listing the SHA-256 of the three files. In the folder
holding the download, on macOS:

    shasum -a 256 -c SHA256SUMS.txt --ignore-missing

On Windows (PowerShell): `Get-FileHash stamp-n-ship-0.3.0-win-x64.exe`, and compare with the line
in `SHA256SUMS.txt`.
