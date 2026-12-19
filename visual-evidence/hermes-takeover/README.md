# Hermes visual takeover — Gate 1 (two screens)

Scope: exactly two screens, submitted for Kevin's independent review. No other Hermes screen was restyled.

| Gate | Stitch object | Screen | Route | Application capture |
| --- | --- | --- | --- | --- |
| A | `82e5c4c9cfa4488390118514a8332000` | Invoice Upload & Intake Hub (desktop) | `/dashboard/upload` | `application/desktop/82e5c4c9cfa4488390118514a8332000.png` (2560×2252, 1280×1126 CSS @ DSF 2) |
| B | `032358c241c843fd8ba4058c57725655` | Mobile Document Intelligence — Capture Review (mobile) | `/dashboard/document/doc-1048` | `application/mobile/032358c241c843fd8ba4058c57725655.png` (780×1688, 390×844 CSS @ DSF 2) |

- Source candidate commit: `4167c7cb302b95ec32b535dd7ad480fb38ae415a` on `feat/stitch-hermes-takeover-visual` (worktree `/tmp/hermes-takeover`), parent `f475619` (recovered Hermes unpublished work), base `46fea6f`.
- Runtime: Next.js production build (`npm run build`), server `127.0.0.1:3232`; no dev overlay. Synthetic `/api/bff/**` route fixtures were used for capture only (five queue rows for the desktop hub; `doc-1048` mobile fixture). **Fixture-backed captures, not authenticated staging E2E.**
- Fonts: self-hosted DM Sans variable + Material Symbols Outlined (`frontend/public/fonts/`); capture asserts both are loaded before screenshotting (`application_fonts` and `reference_fonts` in `raw/capture.json`).
- Shared shell: both pages compose the shared layout (`DashboardLayout`) and own only page content; no page-owned sidebar/topbar/bottom nav/global header is rendered. The mobile screen relies on the shared app bar and the shared mobile bottom navigation (label **Queue**). The current shared shell is the legacy layout; the new canonical `StitchShell` pilot (`feat/stitch-shell-pilot-po-detail`) is awaiting acceptance and has not been rolled out here yet.

## Native-size measurement protocol

`harness/capture.mjs` verifies the shipped reference HTML/PNG SHA-256 against `/home/developer/stitch-recovery/manifest.json`, captures the production app at the identical viewport and DSF (no resize, stretch, normalization, registration or interpolation), and records element geometry + computed styles. `harness/measure.mjs` computes pixel identity and thresholds at native pixels and writes side-by-side, overlay and amplified-diff artifacts.

Metric definition: pixel delta = `max(|dR|,|dG|,|dB|)` on 0–255 sRGB; identity = delta 0; thresholds = delta > 8/16/32; MAD = mean of `|dR|,|dG|,|dB|` over all channels. Unmatched pixels are reported whenever dimensions differ.

| Measurement | Ref px | App px | Identical | >8 | >16 | >32 | MAD | Unmatched ref / app px |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Desktop primary — full 2560×2252 frame (legacy shared shell + owned content) | 2560×2252 | 2560×2252 | 56.3023% | 20.5635% | 13.1469% | 9.7289% | 14.501 | 0 / 0 |
| Desktop owned content (`.hi-hub`) aligned at origin; ref 976 CSS vs app 964 CSS from legacy shell padding | 1952×1902 | 1928×1902 | 50.5477% | 22.4542% | 15.5033% | 11.9139% | 17.6358 | 45648 / 0 |
| Mobile primary — full 780×1688 actual reference frame (legacy shell + content + action bar) | 780×1688 | 780×1688 | 54.6292% | 20.7807% | 14.9172% | 10.5804% | 14.2984 | 0 / 0 |
| Mobile owned content column above fixed action bar (358×652 CSS), action bar hidden to remove overlay | 716×1304 | 716×1304 | 83.5965% | 8.0618% | 6.2166% | 5.092% | 5.0512 | 0 / 0 |
| Mobile fixed action bar region (390×120 CSS at viewport bottom) | 780×240 | 780×240 | 87.5801% | 6.6303% | 3.054% | 0.9866% | 1.7436 | 0 / 0 |
| **SUPPLEMENTAL ONLY** — reference manifest declares 780×1990; shipped PNG is 780×1688 (302 px height defect). App captured at declared 390×995 CSS / DSF 2. | 780×1688 | 780×1990 | 47.6455% | 26.2627% | 20.6196% | 15.9599% | 20.8016 | 0 / 235560 |

All numbers and source identities are in `measurements/measurements.json`, `measurements/measurements.md` and `raw/capture.json`. Direct side-by-sides: `comparisons/desktop/<id>/owned-content-side-by-side.png`, `comparisons/mobile/<id>/owned-content-side-by-side.png`, `comparisons/mobile/<id>/action-bar-region-side-by-side.png`.

## Element geometry and known deltas

- **Desktop:** all 44 measured elements match vertical position and height within 1 px (`dy = dh = 0`), including the 44.5 px table head and 75 px rows. Horizontal deltas are -12 px on container width and on right-aligned controls because the current shared legacy shell provides 964 CSS px content width versus the reference 976 CSS px (`dx = -2`, `dy = +83.5` shell origin delta). The content root origin is `(278, 163.5)` vs reference `(280, 80)`; shared shell chrome and the placeholder header are measured separately from owned content. Restoring full-width parity is expected when the accepted `StitchShell` (256 px rail, 64 px top bar, 24 px canvas padding) replaces the legacy shell; do not add page-specific shell overrides. The only computed-style differences are border-color side reporting (visible border widths match) and the table header rule applied to `thead` vs `tr` (visually identical line).
- **Mobile:** all 23 measured elements match geometry within 1 px (`dx = dy = dw = dh = 0`), including the fixed action bar at viewport `y=724` and buttons at `y=736` / `y=788`; computed styles match after normalizing font fallback lists, transparent shadow layers and `start`/`left`. Owned content origin is `(16, 165.5)` vs reference `(16, 72)` because the shared shell adds the global app bar/back row; the page-owned content itself does not render a duplicate header. The reference image height defect (1688 vs declared 1990) is reported as a supplemental metric only.
- **Intentional honest content:** desktop copy reflects the real upload contract (PDF/JPEG/PNG/WebP up to 10 MB, SHA-256 duplicate validation and OCR extraction) instead of the reference's TIFF/XML 25 MB string; "Sync ERP Invoices" is rendered disabled with an honest title because no workspace sync contract exists; queue rows carry optional API metadata (`source_channel`, `uploader_name`, `file_size_bytes`, `page_count`) with honest fallbacks. Mobile source preview is illustrative (no signed preview supplied) and the source-document sheet honestly reports that a preview is unavailable; intake review (Accept/Decline) is reachable from the status-row sheet so the reference frame is not enlarged. No fabricated fields or states were added.
- **Functional logic preserved:** upload idempotency/duplicate resolution, capture polling, field validation, save/retry/expiry states, fail-closed review/save permissions and AP handoff gating remain intact.

## Verification (this candidate)

- `npm run type-check` — passed.
- `npm run lint` — 0 errors, 42 pre-existing warnings.
- `npm test` — 68/68 passed.
- `npm run build` — passed (Next.js production build).
- `HERMES_REGRESSION=1 npx playwright test -c playwright.hermes.config.ts --workers=1` — 41/41 passed (includes updated `hermes-capture.spec.ts`, `hermes-history.spec.ts`, `intake-review.spec.ts` and the rest of the Hermes regression set). See `test-results.md`.

Acceptance for Gate 1 is Kevin's independent review. The remaining Hermes screens are not to be restyled until this two-screen gate is accepted.
