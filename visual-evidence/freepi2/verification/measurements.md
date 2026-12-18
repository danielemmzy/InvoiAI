# FreePi 2 — full-frame and page-content measurements

All captures use the real Next.js application with intercepted synthetic `/api/bff` fixtures, Chromium DPR 2, reference-derived CSS viewport, animations disabled, and no full-page stitching. Reference originals are preserved under `stitch-references/originals/`; normalized references preserve the original aspect ratio. Matching pixel = mean absolute RGB channel difference <= threshold (8/16/32 of 255). `Unmatched >32 px` counts pixels exceeding threshold 32. Page-content metrics crop away the FreePi 1 shared shell using the reference HTML shell classes and the rendered `.sp-root` box; desktop captures crop the rendered page area, while mobile captures crop `.sp-root` from a full-page capture (excluding the shared mobile topbar) before resizing to the reference frame. Where a recovered reference image contains solid-black padding, the primary full-frame and page-content metrics remain unmasked and a clearly-labelled supplemental valid-region metric is also reported. Metrics are diagnostic, not an aggregate pass score.

| Screen | Ref ID | Frame px | MAD (0-255) | Match <=8% | Match <=16% | Match <=32% | Unmatched >32% | Unmatched >32 px | Content MAD | Content Match <=32% | Geometry delta (x,y,w) px | Discrepancy / note |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| s05-overview | 55a771d5 | 2560x2048 | 3.6 | 95.85% | 96.98% | 97.61% | 2.39% | 125099 | 1.941 | 98.77% | 0,0,0 | Shared shell excluded only. |
| s05-populated | 06b7ea03 | 2560x2048 | 7.273 | 91.64% | 94.05% | 95.87% | 4.13% | 216470 | 6.711 | 96.51% | 0,0,0 | Shared shell excluded only. |
| s05-history | 4eb9a115 | 2560x2048 | 8.022 | 90.72% | 92.77% | 95.13% | 4.87% | 255323 | 7.741 | 95.52% | 0,0,0 | Shared shell excluded only. |
| s05-no-invoices | 01159baa | 2560x2048 | 6.093 | 92.89% | 95.25% | 96.38% | 3.62% | 189586 | 5.141 | 97.21% | 0,0,0 | Shared shell excluded only. |
| s05-incomplete | c3c89fd9 | 2560x2048 | 5.591 | 94.09% | 95.45% | 96.22% | 3.78% | 198115 | 4.377 | 96.91% | 0,0,0 | Shared shell excluded only. |
| s05-optional | ae3e1cab | 2560x2048 | 5.501 | 93.78% | 95.5% | 96.17% | 3.83% | 200721 | 4.38 | 96.92% | 0,0,0 | Shared shell excluded only. |
| s05-loading | 8289c15c | 2560x2526 | 3.63 | 90.62% | 96.35% | 98.77% | 1.23% | 79609 | 2.162 | 100% | 0,0,0 | Shared shell excluded only. |
| s05-not-found | cba80974 | 2560x2048 | 5.382 | 94.6% | 96.21% | 96.86% | 3.14% | 164484 | 4.319 | 97.75% | 0,0,0 | Shared shell excluded only. |
| s05-denied | 561d6965 | 2560x2048 | 7.334 | 88.96% | 94.94% | 96.79% | 3.21% | 168423 | 6.732 | 97.73% | 0,0,0 | Shared shell excluded only. |
| s05-failure | c332a47c | 2560x2048 | 4.634 | 94.89% | 96.82% | 97.41% | 2.59% | 135959 | 3.344 | 98.44% | 0,0,0 | Shared shell excluded only. |
| s06-populated | ce8e25f1 | 2560x2048 | 10.493 | 89.66% | 91.75% | 93.76% | 6.24% | 327162 | 10.882 | 93.76% | 0,0,0 | Shared shell excluded only. |
| s06-overview | b4175d42 | 2560x2048 | 12.954 | 87.31% | 89.83% | 92.51% | 7.49% | 392700 | 13.971 | 92.16% | 0,0,0 | Shared shell excluded only. |
| s06-linked | 62a97435 | 2560x2048 | 12.499 | 87.37% | 89.95% | 92.53% | 7.47% | 391681 | 13.486 | 92.18% | 0,0,0 | Shared shell excluded only. |
| s06-evidence | fbc7d014 | 2560x2048 | 14.987 | 76.85% | 83.5% | 88.51% | 11.49% | 602286 | 16.858 | 86.82% | 0,0,0 | Receipt evidence panel integrates live receipt lines and bounded connected-invoice lookup (GET /documents + AP status + exceptions). Receipt attachment/packing-slip preview is not exposed by the goods-receipt API and is labelled unavailable instead of fabricated. |
| s06-form | 1c135444 | 2560x2048 | 14.031 | 83.77% | 85.8% | 88.37% | 11.63% | 609815 | 16.933 | 86.3% | 0,0,0 | Shared shell excluded only. |
| s06-no-receipts | 593b028a | 2560x2048 | 11.964 | 88.63% | 90.64% | 92.92% | 7.08% | 371085 | 12.702 | 92.6% | 0,0,0 | Shared shell excluded only. |
| s06-success | ea844e05 | 2560x2048 | 14.531 | 80.99% | 89.31% | 91.43% | 8.57% | 449199 | 15.039 | 91.24% | 0,0,0 | Success is reached only through an actual intercepted POST /goods-receipts response and authoritative receipt refetch; no URL parameter fabricates success. |
| s06-validation | 3dda9a5c | 2560x2048 | 8.634 | 89.69% | 91.49% | 92.85% | 7.15% | 374800 | 8.912 | 92.43% | 0,0,0 | Validation state is reached by submitting the real form with empty date and zero quantities; no URL parameter preloads errors. |
| s06-loading | 246be93b | 2560x2048 | 6.065 | 83.34% | 95.18% | 97.55% | 2.45% | 128296 | 5.107 | 98.74% | 0,0,0 | Shared shell excluded only. |
| s06-submitting | 6788ca90 | 2560x2048 | 9.447 | 89.27% | 90.54% | 91.97% | 8.03% | 420803 | 10.812 | 91.02% | 0,0,0 | Submitting state is reached by a real pending POST held open by the fixture; inputs disabled by mutation state. |
| s06-submit-fail | 2f577225 | 2560x2048 | 6.682 | 90.57% | 92.24% | 93.88% | 6.12% | 321122 | 6.296 | 94.41% | 0,0,0 | Failure state is reached by a real 500 response from POST /goods-receipts; entered values preserved and Retry reuses the same idempotency external_id. |
| s06-not-found | 8388bf5e | 2560x2048 | 5.786 | 94.69% | 95.91% | 96.55% | 3.45% | 180646 | 4.855 | 97.35% | 0,0,0 | Shared shell excluded only. |
| s06-closed | e96bba41 | 2560x2102 | 7.751 | 91.61% | 93.55% | 95.47% | 4.53% | 243727 | 7.2 | 96.03% | 0,0,0 | Shared shell excluded only. |
| s06-denied | 4470b8f5 | 2560x2048 | 6.032 | 93.91% | 95.93% | 96.64% | 3.36% | 176010 | 5.105 | 97.51% | 0,0,0 | Shared shell excluded only. |
| suppliers-directory | 0ecc49c7 | 2560x4116 | 11.816 | 80.69% | 90.87% | 93.25% | 6.75% | 710817 | 12.782 | 92.4% | -32,0,32 | Reference legacy shell uses a 256px dark sidebar; FreePi 1 owns the shared shell and renders its own sidebar/topbar. Owned page-content metrics exclude the shared shell. |
| add-supplier-modal | 74d7257e | 2560x2048 | 12.439 | 80.98% | 85.54% | 90.93% | 9.07% | 475473 | 12.515 | 91.27% | -32,0,32 | Shared shell excluded only. |
| blocked-vendor-drawer | fbfbc843 | 2560x2756 | 13.331 | 80.14% | 90.05% | 91.64% | 8.36% | 589671 | 14.495 | 90.6% | -32,0,32 | Authoritative fbfbc843 HTML and image show an in-flow 460px right-column dossier beside the directory table with no scrim/backdrop; implemented that reference structure (not a fixed modal overlay). |
| statement-reconciliation | 354f5473 | 2560x2048 | 17.8 | 77.19% | 83.83% | 86.93% | 13.07% | 685496 | 18.359 | 86.68% | -32,0,32 | Shared shell excluded only. |
| apply-credit-modal | 1648adfc | 2560x2048 | 16.99 | 29.81% | 87.91% | 90.65% | 9.35% | 490223 | 17.564 | 89.43% | 0,0,0 | Reference includes an optional audit note field with no field in the approved POST /vendors/credits/{id}/apply contract; omitted rather than silently dropping user input. |
| cancel-credit-modal | 6e14ca96 | 2560x2048 | 13.869 | 29.04% | 91.07% | 94.14% | 5.86% | 307262 | 13.422 | 93.98% | 0,0,0 | Reference shows a default reason example in the textarea; implementation leaves the field empty and requires user-entered reason before enabling cancellation. |
| credit-events-drawer | a91e9b46 | 2560x2048 | 15.391 | 73.87% | 75.92% | 77.92% | 22.08% | 1157819 | 7.81 | 95.71% | 0,0,0 | Shared shell excluded only. |
| document-requests-drawer | 25725119 | 2560x2048 | 24.03 | 72.5% | 75.42% | 76.45% | 23.55% | 1234605 | 8.867 | 93.81% | 0,0,0 | Shared shell excluded only. |
| po-receipts-evidence | 250d52fd | 2560x3808 | 47.347 | 74.39% | 77.74% | 79.54% | 20.46% | 1994194 | 49.364 | 78.45% | -32,0,32 | Recovered 250d52fd reference has an internal package defect: its HTML contains the 3-card KPI strip and table+inspector, while its rendered image has a large blank band where the KPI strip should appear. Implementation follows the HTML. Genuine layout conflict with alternate 94ceef3a (4 KPI cards + tab bar) submitted for architectural disposition. Recovered reference image contains 14.84% solid-black padding outside its non-black bbox; primary metrics are unmasked and a supplemental valid-region metric is reported. |
| po-receipts-evidence-v2 | 94ceef3a | 2560x4206 | 13.038 | 84.17% | 91.78% | 92.93% | 7.07% | 760853 | 14.465 | 91.91% | -32,0,32 | Alternate same-title Stitch generation 94ceef3a differs structurally from canonical 250d52fd (4 KPI cards, tab bar, procurement register table). Route implements 250d52fd; this capture is comparison evidence only. |
| grns-register | 84057dc0 | 2560x2904 | 55.091 | 67.57% | 73.01% | 75.72% | 24.28% | 1805201 | 57.749 | 74.29% | -32,0,32 | No organization-wide goods-receipt listing endpoint exists in the approved backend contract. UI aggregates GET /ap/matching/receipts/{po} for the 10 most recent POs with local 10-row pagination and states the limited scope; request for a global paginated endpoint is a pending dependency. Recovered reference image contains 17.88% solid-black padding outside its non-black bbox; primary metrics are unmasked and a supplemental valid-region metric is reported. |
| variance-rules | f777a254 | 2560x3834 | 14.18 | 81.67% | 90.45% | 92.11% | 7.89% | 774410 | 15.771 | 90.96% | -32,0,32 | Shared shell excluded only. |
| record-grn-modal | 5c46468b | 2560x2048 | 10.298 | 85.74% | 88.72% | 93.08% | 6.92% | 362605 | 11.997 | 92.27% | -32,0,32 | Shared shell excluded only. |
| mobile-supplier-overview | 8d55f5b4 | 780x1688 | 11.578 | 84.82% | 89.39% | 93.61% | 6.39% | 84103 | 6.272 | 96.52% | 0,128,0 | Reference original aspect differs from manifest declared dimensions; capture uses undistorted original aspect. |
| mobile-po-receipt-evidence | 6395ac6e | 780x1688 | 16.529 | 79.03% | 86.72% | 92.18% | 7.82% | 102896 | 10.031 | 95% | 0,128,0 | Reference original aspect differs from manifest declared dimensions; capture uses undistorted original aspect. |

## Supplemental valid-region metrics (reference black-padding artifact only)

These diagnostics are supplementary to the unmasked metrics above. They exclude the solid-black padding area in the recovered reference image itself (not rendered application UI).

| Screen | Ref ID | Non-black bbox px | Reference black % | Valid-region MAD | Match <=8% | Match <=16% | Match <=32% | Unmatched >32 px |
|---|---|---|---:|---:|---:|---:|---:|---:|
| po-receipts-evidence | 250d52fd | 0,0 2560x3243 | 14.84% | 11.957 | 87.35% | 91.29% | 93.4% | 548106 |
| grns-register | 84057dc0 | 0,0 2560x2385 | 17.88% | 13.384 | 82.27% | 88.9% | 92.19% | 476873 |
