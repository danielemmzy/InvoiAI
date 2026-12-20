# FreePi 2 evidence package (supplier, procurement, goods receipts & matching)

**Implemented source commit:** `299a83e0d736ee88bd76dace2803e3545aa066e4` (worktree clean at capture; `candidate_worktree_dirty_at_capture=false`)
**Reference base commit:** `3ee14366a4905aaffa0634b9532ea26c59951dbd` (manifest `docs/product-audit/visual-evidence/stitch-manifest.json`, recovered package `/home/developer/stitch-recovery`)
**Branch:** `feat/stitch-supplier-procurement-freepi2`

## What is in this package

- `desktop/` and `mobile/` — actual application screenshots, 39 captures: 37 desktop + 2 mobile at reference-derived CSS viewport/DPR 2 (including the extra alternate comparison `po-receipts-evidence-v2`).
- `stitch-references/` — normalized reference images plus `originals/` preserved with original aspect ratio and sha256 provenance.
- `comparisons/` — 50/50 overlays, amplified pixel-difference images, and undistorted side-by-sides.
- `verification/desktop/*.json`, `verification/mobile/*.json` — per-capture viewport/DPR, geometry deltas, full-frame and owned page-content metrics (MAD, matching pixel % at thresholds 8/16/32, unmatched area >32 px/%, bbox, band means), reference defects/discrepancies, fixture sha256, source commit and browser versions.
- `verification/measurements.md` and `.json` — consolidated numeric measurement tables, including supplemental valid-region metrics for the two recovered reference images with solid-black padding.
- `verification/functional.json` — 14/14 fixture-backed Playwright functional checks (intercepted `/api/bff`; **not authenticated staging E2E**).
- `harness/` — reproducible visual (`run.mjs`), functional (`functional.mjs`) harnesses and synthetic fixtures (`fixtures.mjs`).
- `COMPLETION_REGISTER.md` — single ownership/completion register for all 73 allocated design objects across 38 canonical titles, plus alternate-generation reconciliation and remaining discrepancies/dependencies.
- `HERMES_REGISTER.md` — frame register for the inherited Hermes families (intake hub, document intelligence, invoice history, mobile intake) with measured full-frame and owned-content metrics per Stitch object.
- `CONTINUATION_CHECKPOINT.md` — on-disk continuation state: commits, workstream status, reproduce commands and the next unfinished batch.

## Published handoff copy

Private handoff repository folder:
https://github.com/danielemmzy/invoiai-frontend-handoff/tree/handoff/stitch-reference-package/freepi2-review

## Headline measurements (final commit)

- 39 captures; every allocated canonical title captured (38 titles), plus explicit alternate PO-evidence generation comparison.
- Owned page-content MAD median **10.031** (0–255 scale); 17/39 <=8, 33/39 <=16, 37/39 <=32.
- The only two page-content MAD values above 32 (`grns-register` 57.749 and `po-receipts-evidence` 49.364) are dominated by solid-black padding inside the recovered reference images (17.88% and 14.84%). Supplemental valid-region diagnostics: MAD **13.384** (92.19% pixels <=32) and **11.957** (93.40% pixels <=32). Primary metrics remain unmasked.
- `npm run build` (Turbopack) exit 0; `npx tsc --noEmit` exit 0; `npm run lint` exit 0 (0 errors, 37 warnings); `npm test` 68/68; `npx playwright test tests/e2e/vendor-credits.spec.ts` 3/3 (fixture-backed); `node visual-evidence/freepi2/harness/functional.mjs` 14/14 (fixture-backed).

## Reproduction

1. Start dev server: `cd frontend && npm run dev -- --hostname 127.0.0.1 --port 3100`.
2. Visual capture + measurements (39 screens): `node visual-evidence/freepi2/harness/run.mjs` from repository root.
3. Fixture-backed functional suite: `node visual-evidence/freepi2/harness/functional.mjs`.
4. Existing vendor-credits E2E (starts its own dev server; stop the manual server first): `cd frontend && npx playwright test tests/e2e/vendor-credits.spec.ts`.
5. Hermes Gate 1 / Gate 2 captures: `node visual-evidence/freepi2/harness/hermes-gate1.mjs` and `node visual-evidence/freepi2/harness/hermes-gate2.mjs` (13 frames).
6. Hermes regression lane: `cd frontend && npx playwright test -c playwright.hermes.config.ts` (20 checks).

Fixtures are intercepted by Playwright; no backend is required. Screenshots require a running Next.js dev server on http://127.0.0.1:3100. This evidence proves implemented frontend rendering, contracts/payloads, validation, states, permissions gating and responsive layout under synthetic fixtures; it does **not** prove authenticated staging E2E or live backend/ERP behavior.
