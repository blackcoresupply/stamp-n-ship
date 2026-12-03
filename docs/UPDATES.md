# Update feed (v0.4)

Stamp'n'Ship checks for a new version by reading one JSON file:

    https://blackcoresupply.com/downloads/stamp-n-ship/updates.json

It never downloads or installs anything. When a newer version is listed, the app says so and
offers a button that opens the download page in the browser. The user downloads and installs it
as before.

## When the app asks

- On first use the app asks once whether it may check every day. Until the user answers, and if
  they say no, it never checks on its own.
- With a yes: it checks at launch if the last good check is more than 24 hours old, then again
  every 24 hours while it is open. After a failed check (offline) it tries again an hour later.
- "Check now" in the Updates tab always works, with or without the daily yes. Pressed again
  within a minute, it shows the last result without a new request.

## What the app sends

One `GET` of exactly that address over HTTPS. The headers are `Host`, `Connection` and
`User-Agent: StampNShip/<version>` (for example `StampNShip/0.4.0`). No cookies, no
identifiers, nothing about stamps, addresses, shipments or the computer. Redirects are not
followed; the request gives up after 10 seconds; a file over 64 KB is refused. Every other web
address stays blocked for the app itself.

The app treats the file as untrusted. It checks it against the format below, refuses it whole if
it is too large, not valid JSON, redirected, or its download page is not on blackcoresupply.com,
shows its text as plain text only (never HTML; control characters are dropped), and opens no link
from it other than that download page. It never sends a browser-style User-Agent with system
details: without its own `StampNShip/<version>` it makes no request at all.

## Format

The file must be UTF-8 JSON, served with status 200 at that exact address (no redirect).

```json
{
  "schema": 1,
  "app": "stamp-n-ship",
  "latest": {
    "version": "0.4.0",
    "date": "2026-12-20",
    "notes": "Plain text, a few short lines. Shown as is.",
    "page": "https://blackcoresupply.com/downloads/#stamp-n-ship",
    "files": [
      { "name": "stamp-n-ship-0.4.0-mac-arm64.dmg", "platform": "mac-arm64", "size": 136260549,
        "sha256": "64 lowercase hex characters" },
      { "name": "stamp-n-ship-0.4.0-mac-x64.dmg", "platform": "mac-x64", "size": 143705262,
        "sha256": "64 lowercase hex characters" },
      { "name": "stamp-n-ship-0.4.0-win-x64.exe", "platform": "win-x64", "size": 132517868,
        "sha256": "64 lowercase hex characters" }
    ]
  },
  "minimum_supported": "0.3.0",
  "history": [
    { "version": "0.4.0", "date": "2026-12-20", "notes": "..." },
    { "version": "0.3.0", "date": "2026-12-03", "notes": "..." }
  ]
}
```

| Field | Required | Rule |
|---|---|---|
| `schema` | yes | `1`. Another value: the app ignores the file. |
| `app` | yes | `"stamp-n-ship"`. |
| `latest.version` | yes | `x.y.z` or `x.y.z-pre` (semver). Compared as semver: `0.10.0` is newer than `0.9.0`; `0.4.0-beta.1` is older than `0.4.0`. |
| `latest.date` | no | `YYYY-MM-DD`, the release date. |
| `latest.notes` | no | Plain text (no HTML, no Markdown), up to 2000 characters. Line breaks are kept. |
| `latest.page` | yes | The download page. Must be `https://blackcoresupply.com/...`: a plain path, optionally `#tool-id`; no query string, no other host. Otherwise the whole file is refused. |
| `latest.files[]` | no | Up to 20. `name` (letters, digits, `.`, `_`, `-`), `sha256` (64 lowercase hex), `platform` (`mac-arm64`, `mac-x64`, `win-x64`), `size` in bytes. Entries without a valid name and SHA-256 are dropped. These are the values in the release's `SHA256SUMS.txt`; the app keeps them with the result (`api.updates.status().files`) but does not show them yet. Users check a download against `SHA256SUMS.txt` on the downloads page. |
| `minimum_supported` | no | A version. Older installs are told plainly that they should update. |
| `history[]` | no | Up to 50 earlier releases, newest first, each `version`, `date`, `notes` as above. |

Unknown fields are ignored, so new ones can be added later without breaking older apps.

## Publishing a release

1. Build (`npm run release`) and keep `dist/SHA256SUMS.txt`.
2. Put the three files on the downloads page.
3. Update `updates.json`: `latest` with the new version, date, notes, page and the three
   `name` / `size` / `sha256` values from `SHA256SUMS.txt`; move the previous `latest` into
   `history`.
4. Upload `updates.json` last, once the files are reachable, so no app is told about a version
   it cannot download.
