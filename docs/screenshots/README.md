# Screenshots

1280 x 800, taken by `npm run test:ui` (`SHOTS=<folder>`) from synthetic fixtures only: made-up names,
addresses and stamp codes. No real sheets, envelopes or customer data.

| File | Screen |
|---|---|
| 01-dashboard.png | Dashboard: today's envelopes, stock by postage, recent shipments |
| 02-new-shipment.png | New shipment: stamp Cardmarket envelopes, or create an envelope |
| 03-cardmarket-queue.png | Mode A: the queue and the preview with the stamp in place |
| 04-create-envelope.png | Mode B: size, recipient, return address, postage, drawn to scale |
| 05-stamp-inventory.png | Stamp inventory: every stamp by SD number |
| 06-reports.png | Reports: postage spent, envelopes per month |
| 07-terms.png | First launch: the Terms, in English and French |

Regenerate: `SHOTS=$PWD/docs/design/shots npm run test:ui`, then copy the 1280 files listed above.
