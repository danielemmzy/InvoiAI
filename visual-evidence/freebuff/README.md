# Freebuff visual evidence — payments, reporting, ERP integrations, reconciliation

Branch: `feat/stitch-payments-reporting-freebuff`
Worktree: `/home/developer/invoiai-payments-reporting-freebuff`
Base: `555127c016a845757b863c4bf097cc804168f3eb` (latest `feat/stitch-frontend-phase-ii`, canonical
shared shell from FreePi 1, merged by fast-forward; no canonical shell files were edited).

Every image in this folder is a real screenshot of the **production build** of the application
(`npm run build` → `next start`, `127.0.0.1:3200`) rendered through Playwright Chromium with
route-mocked API fixtures. No reference HTML was copied into the app and no value is hard-coded in the
screens.

- Desktop viewport: 1280 × 1024 CSS px, device scale factor 2 → **2560 px wide** (identical to the reference PNGs)
- Mobile viewport: 390 × 1386 CSS px (Aging) and 390 × 1746 CSS px (Insights), device scale factor 2 →
  **780 px wide**, viewport capture (`fullPage: false`), so the fixed bottom navigation is drawn at the
  bottom of the screen exactly as in the reference artifacts. This replaces the earlier full-page
  mobile capture where `position: fixed` navigation appeared mid-image.
- Fixture data uses the same structure as the Stitch reference values (e.g. £1,482,910.50 AP volume,
  5 aging buckets, 4 payment vouchers, 3 insights).

## Directories

| Directory | Content |
|---|---|
| `Desktop/` | 20 full desktop screenshots of the Payments, Integrations, AP Aging and AP Insights screens |
| `Mobile/` | 2 mobile viewport screenshots (Mobile AP Aging, Mobile AP Insights) |
| `Comparison/` | For 21 frames: `*.side-by-side.jpg` (reference left, application right), `*.overlay.jpg` (50 % blend), `*.diff.jpg` (pixel difference heat map) and `comparison-metrics.json` (64 files total) |
| `References/` | 21 original Stitch reference PNG + HTML artifacts copied from `/home/developer/stitch-recovery/screens/` and `reference-hashes.json` (sha256 values exactly as recorded in `docs/product-audit/visual-evidence/stitch-manifest.json`) |

`ap-insights-populated.png` has no separate reference frame: it is built from the loading-skeleton card
pattern and the Empty & Dismissed shell of `7ffb2d1f…`, so it has no comparison set.

## Screen evidence index

| Screen | Application screenshot | Reference frame | Comparison |
|---|---|---|---|
| Payment Instructions & Manual Status Handoff | `Desktop/payments-instructions-desktop.png` | `d30f6953f6e14f9dbdc9de938edd511b` | `Comparison/payments-instructions-desktop.*` |
| SEPA XML Export & Batch Modal | `Desktop/payments-sepa-export-modal.png` | `52ac51b313274fa49ff1878e0a120b33` | `Comparison/payments-sepa-export-modal.*` |
| Record Banking Status Handoff | `Desktop/payments-record-banking-status.png` | `1e517e3b5690435e89d84f606d6173d2` | `Comparison/payments-record-banking-status.*` |
| SEPA Compiling & In-Progress | `Desktop/payments-sepa-compiling.png` | `45b708a27b0b415baa284254a7b62e03` | `Comparison/payments-sepa-compiling.*` |
| SEPA Batch Sanctions Exception | `Desktop/payments-sepa-sanctions-modal.png` | `163d9044617249fd8adb2565436372fb` | `Comparison/payments-sepa-sanctions-modal.*` |
| Import Remittance CSV Modal | `Desktop/payments-remittance-csv-modal.png` | `35a8df6e2f6b468bb8b01cc0f1b5e567` | `Comparison/payments-remittance-csv-modal.*` |
| Generated Batches Management | `Desktop/payments-generated-batches.png` | `cfc78f2eb18a4b758c56744496b69e7e` | `Comparison/payments-generated-batches.*` |
| Banking Exceptions & Blocked Beneficiaries | `Desktop/payments-banking-exceptions.png` | `505a9bcda46044b4b647e570a2017d84` | `Comparison/payments-banking-exceptions.*` |
| Accounting Integrations & ERP Sync Hub | `Desktop/integrations-erp-sync-hub.png` | `cc8883981d734063982fe84f414ac16e` | `Comparison/integrations-erp-sync-hub.*` |
| Connect Provider Modal | `Desktop/integrations-connect-provider-modal.png` | `7ee2ae4f0c0541d99b657b651406e698` | `Comparison/integrations-connect-provider-modal.*` |
| Sync Error & Bill Recovery | `Desktop/integrations-sync-error-recovery.png` | `ed59b842d273440581a073f76daba3ec` | `Comparison/integrations-sync-error-recovery.*` |
| Sync In Progress & Live Logs | `Desktop/integrations-sync-in-progress-live-logs.png` | `f751d97c776241e2b76b916134090026` | `Comparison/integrations-sync-in-progress-live-logs.*` |
| AP Reports & Aging Insights | `Desktop/ap-aging-insights-desktop.png` | `ac91982621e9406398fd80842be7feb3` | `Comparison/ap-aging-insights-desktop.*` |
| AP Reports Empty Filtered Zero-State | `Desktop/ap-aging-empty-zero-state.png` | `9d8fee2776414a6284472a22ded99c80` | `Comparison/ap-aging-empty-zero-state.*` |
| Export Aging Report & Audit Snapshot | `Desktop/ap-aging-export-modal.png` | `8e839bd93e744e3cb5eb1c87566defb9` | `Comparison/ap-aging-export-modal.*` |
| Delinquency Risk & Overdue Stratification | `Desktop/ap-aging-delinquency.png` | `c65d9856db39405da64ea04e3846ac79` | `Comparison/ap-aging-delinquency.*` |
| AP Insights Loading & Generating | `Desktop/ap-insights-loading.png` | `8d1daa52c6d046a1b51e16851bbabab4` | `Comparison/ap-insights-loading.*` |
| AP Insights Empty & Dismissed | `Desktop/ap-insights-empty-dismissed.png` | `7ffb2d1ff3f243c784d40eac22f7abeb` | `Comparison/ap-insights-empty-dismissed.*` |
| AP Insights Load Failure & Retry | `Desktop/ap-insights-load-failure.png` | `b558f0b05c23425888fdcca279f3ede2` | `Comparison/ap-insights-load-failure.*` |
| AP Insights populated (no separate frame) | `Desktop/ap-insights-populated.png` | built from the loading-skeleton card pattern + the Empty & Dismissed shell | — |
| Mobile AP Aging | `Mobile/mobile-ap-aging.png` | `8656b081ff15425a825bf9401fcaa4da` | `Comparison/mobile-ap-aging.*` |
| Mobile AP Insights | `Mobile/mobile-ap-insights.png` | `3c074485257340e9a7a8730ac2f9e921` | `Comparison/mobile-ap-insights.*` |

## Measured whole-frame pixel difference (final capture)

Numbers are the share of differing pixels (per-channel delta > 24) in the overlapping region after
downscaling both images by 0.5, produced by the same canvas comparator for every frame. They measure
**whole-frame** difference, including different data values and gated states; they are not an approval
threshold.

| Frame | Ref size | App size | Differing % |
|---|---|---|---|
| payments-instructions-desktop | 2560×3874 | 2560×4140 | 10.9 |
| payments-sepa-export-modal | 2560×2048 | 2560×2048 | 45.3 |
| payments-record-banking-status | 2560×3970 | 2560×2196 | 11.4 |
| payments-sepa-compiling | 2560×2048 | 2560×2048 | 74.4 |
| payments-sepa-sanctions-modal | 2560×2048 | 2560×2048 | 78.0 |
| payments-remittance-csv-modal | 2560×2048 | 2560×2048 | 69.8 |
| payments-generated-batches | 2560×3348 | 2560×2974 | 11.6 |
| payments-banking-exceptions | 2560×2588 | 2560×2380 | 48.1 |
| integrations-erp-sync-hub | 2560×5212 | 2560×3586 | 12.0 |
| integrations-connect-provider-modal | 2560×2048 | 2560×2048 | 20.9 |
| integrations-sync-error-recovery | 2560×3938 | 2560×3586 | 28.9 |
| integrations-sync-in-progress-live-logs | 2560×2520 | 2560×3586 | 37.3 |
| ap-aging-insights-desktop | 2560×3902 | 2560×3170 | 11.1 |
| ap-aging-empty-zero-state | 2560×3130 | 2560×2176 | 12.5 |
| ap-aging-export-modal | 2560×2048 | 2560×2048 | 68.8 |
| ap-aging-delinquency | 2560×4176 | 2560×2176 | 13.3 |
| ap-insights-loading | 2560×2104 | 2560×2048 | 3.7 |
| ap-insights-empty-dismissed | 2560×2048 | 2560×2048 | 5.7 |
| ap-insights-load-failure | 2560×2048 | 2560×2048 | 5.9 |
| mobile-ap-aging | 780×2772 | 780×2772 | 10.3 |
| mobile-ap-insights | 780×3492 | 780×3492 | 11.1 |

`Comparison/comparison-metrics.json` is the machine-readable copy of these numbers.

## Corrections made from measured evidence

1. **Stitch utility styles were not applied at all** on the first render (unstyled page). Root causes:
   the `@theme` tokens lived in a route-imported CSS file instead of the Tailwind entry, and the shared
   global `* { margin: 0; padding: 0 }` reset is unlayered, so it beats every Tailwind
   `@layer utilities` spacing class. Fix, kept inside the Freebuff-owned `stitch-features.css`:
   `@import "tailwindcss" important;` + the Stitch `@theme` block at the top of that file. The shared
   `globals.css` was left untouched (reverted to the canonical owner copy). **For FreePi 1:** if you
   prefer, add the same `@theme` block to `globals.css` and move the reset into `@layer base`; then the
   `@import "tailwindcss" important;` line in `stitch-features.css` can be removed.
2. **Icons:** Material Symbols is linked from `app/layout.tsx` (canonical owner change); an `@import`
   inside CSS is dropped by the production pipeline.
3. **Mobile AP Aging** rebuilt to the `8656b081…` frame (labelled filters, two-card summary strip,
   5-row aging list, 3-column supplier cards).
4. **AP Aging supplier breakdown** table was clipped horizontally; now full width so the Total column
   is visible.
5. **Canonical shell adopted** from `555127c` (Sidebar / TopBar / MobileChrome / nav) without edits;
   the page `<main>` no longer adds its own 64 px top offset now that `.sk-main` owns the 64 px bar.

## Known remaining differences (not claimed as approved)

- Reference frames carry illustrative prototype values; the app shows API values. All amounts,
  counts, vendor and date text therefore differs.
- Frames captured at exactly 2048 px height (SEPA modal, sanctions, remittance, export modal) are
  populated interactive flows in the reference; the application keeps the same layout but disables
  gated actions and uses a different fixture state, so whole-frame diff is high.
- **Integrations hub is shorter than its reference** (3586 px vs 5212 px). The shorter height comes
  from reference sections that have no backend contract (see `FREEBUFF_IMPLEMENTATION_HANDOFF.md`,
  "Integrations height investigation"). Some additional card spacing/density differences are
  avoidable markup gaps and remain for FreePi 1.
- **Mobile AP Aging:** long amounts overflow their summary cards slightly at 390 px (e.g.
  `£1,428,910.50` clipped at the card edge). Visible in `Mobile/mobile-ap-aging.png`; not corrected in
  this handoff pass.
- **Mobile AP Insights** bottom chart and cards match structure; fixed bottom navigation is now shown
  at the bottom of the viewport capture.
- The reference package includes no approved Stitch frame for `/dashboard/ap/reconciliation`; the
  existing approved reconciliation inbox is preserved unchanged and recorded as a design dependency.
- Full-page desktop captures are 2560 px wide matching the reference width; full-page heights differ
  where the reference includes prototype sections or fewer rows (see table).

## Reproduce

```
cd frontend && npm run build && npx next start -H 127.0.0.1 -p 3200
node /tmp/capture/capture.cjs   # 20 desktop + 2 mobile screenshots
node /tmp/capture/compare.cjs   # 21 comparison sets + comparison-metrics.json
```

The capture and compare scripts are not committed (they contain local absolute paths); the method is
described in `docs/product-audit/FREEBUFF_IMPLEMENTATION_HANDOFF.md` §9.
