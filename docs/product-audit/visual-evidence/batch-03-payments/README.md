# batch-03-payments — Payments family visual evidence

Candidate-bound evidence for the eight approved Payments Stitch frames. Every folder holds the
reference render (`01-*`), the pre-change capture (`02-before.png`), the application capture
(`03-implemented*.png`), the overlay (`04`), the difference heatmap (`05`), the side-by-side (`06`)
and the machine-readable `verification.json` that carries every number below.

## Capture contract

| | |
|---|---|
| Reference source | approved Stitch HTML rendered at the frame's CSS viewport (never the shipped PNG, which is resampled differently) |
| Reference render parity | recorded per frame as `reference_render_validation` — proves the HTML render reproduces the shipped image before the comparison is trusted |
| Application | production build (`next build` + `next start`) of this candidate; per-frame CSS viewport is in `capture.viewport_css` |
| Device scale factor | 2 (Payments frames are 2560 native over a 1280 CSS canvas) |
| Data | deterministic fixtures intercepted at `/api/bff/**` inside the Playwright context — fixture-backed visual evidence, never authenticated acceptance |
| Comparison | native pixels, nothing resized, cropped, masked, blurred or interpolated; heights already matched, so unmatched pixel counts are 0 |

## Candidate metrics

| Frame | Reference screen id | Identical % | Mean abs Δ | Δ>8 | Δ>16 | Δ>32 | Unmatched px |
|---|---|---|---|---|---|---|---|
| pay-instructions-desktop | `d30f6953f6e14f9dbdc9de938edd511b` | 70.886 | 12.958 | 1,898,357 | 1,139,657 | 901,034 | 0 |
| pay-sepa-export-modal | `52ac51b313274fa49ff1878e0a120b33` | 27.956 | 39.926 | 3,274,588 | 1,685,514 | 1,535,098 | 0 |
| pay-record-handoff | `1e517e3b5690435e89d84f606d6173d2` | 49.520 | 12.608 | 2,029,325 | 928,697 | 782,854 | 0 |
| pay-sepa-compiling | `45b708a27b0b415baa284254a7b62e03` | 10.967 | 55.054 | 4,228,029 | 4,035,978 | 3,248,649 | 0 |
| pay-sepa-sanctions | `163d9044617249fd8adb2565436372fb` | 9.596 | 54.433 | 4,548,325 | 3,839,699 | 2,426,334 | 0 |
| pay-remittance-modal | `35a8df6e2f6b468bb8b01cc0f1b5e567` | 12.870 | 26.343 | 3,561,848 | 3,134,926 | 1,207,918 | 0 |
| pay-batches-desktop | `cfc78f2eb18a4b758c56744496b69e7e` | 40.790 | 15.489 | 2,174,098 | 974,937 | 855,135 | 0 |
| pay-banking-exceptions | `505a9bcda46044b4b647e570a2017d84` | 13.029 | 47.616 | 4,441,415 | 3,886,336 | 3,509,484 | 0 |

Thresholds are the agreed 8 / 16 / 32 channel-delta bands. Exact pixel identity would require
100 % identical and zero differing pixels; no frame meets that and no waiver is claimed here.

`pay-instructions-desktop` moved 70.884 → 70.886 identical during this candidate (mean abs Δ
12.96 → 12.958), i.e. the shared-dialog, sorting and confirmation work did not regress the queue
frame. The five dialog frames had no captured evidence before this candidate; they are new
evidence, not a re-measurement.

## Why the dialog frames are far from identical

The approved dialog frames draw content the backend contract does not return and the product
boundary forbids inventing: signed pain.001 payload previews, IBAN/BIC rows, batch identifiers,
sanctions confidence scores, and an enabled "Confirm & Apply Bulk Settlement" action. The
application renders those regions as explicit gated states with the server-reported values it
actually has. The pixel distance is therefore mostly *correct* divergence, not layout drift:
Kevin or the Lead Architect decides independent acceptance.

## Regenerate

```bash
cd frontend
npm run build && npx next start -p 3146
node tests/visual/frame-compare.mjs pay-instructions-desktop --base=http://127.0.0.1:3146 --batch=batch-03-payments
```
