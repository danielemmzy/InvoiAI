# FreePi 2 — Hermes screen family register

**Owner:** FreePi 2 (inherited Hermes intake, document intelligence, invoice history and mobile intake families)
**Branch:** `feat/stitch-supplier-procurement-freepi2`
**Source commit at last capture:** Gate 1 `ab15ae5`, Gate 2 `ec078eb`; worktree clean at every capture (`candidate_worktree_dirty_at_capture=false`)
**Reference package:** recovered Stitch package `/home/developer/stitch-recovery` (`manifest.json` sha256 recorded per frame)
**Gate 1 lineage:** the approved two-frame submission was published from `feat/stitch-hermes-takeover-visual` (`4167c7cb` / evidence `11cd9eb`). This branch carries the same implementation plus the reference channel-card/queue layout, the mobile intake composition and the invoice-history routing; Gate 1 was re-measured here at `4925320` so both packages report the same metric definitions.

## Frame register

| Stitch object | Canonical title | Route | Gate | Full-frame MAD (0–255) | ≤16 | ≤32 | Owned content MAD | Content ≤32 | Evidence |
|---|---|---|---|---:|---:|---:|---:|---:|---|
| `82e5c4c9cfa4488390118514a8332000` | Invoice Upload & Intake Hub | `/dashboard/upload` | Gate 1 | 14.146 | 89.69% | 91.63% | 16.454 | 89.78% | `verification/desktop/hermes-intake-hub.json` |
| `032358c241c843fd8ba4058c57725655` | Mobile Document Intelligence — Capture Review | `/dashboard/document/doc-1048` | Gate 1 | 14.123 | 85.70% | 91.37% | 23.634 | 82.75% | `verification/mobile/hermes-capture-review.json` |
| `0b385b15df064331a340c74af33fb813` | 03_Document_Intelligence_Correction — Manual Correction Mode | `/dashboard/document/doc-1048` | Gate 2 | 11.213 | 90.97% | 93.62% | 12.647 | 92.81% | `verification/desktop/hermes-cap-editing.json` |
| `1e6f5d989a2f475780abd8a852ad9acd` | 03_Document_Intelligence_Correction — Document Not Found | `/dashboard/document/doc-missing` | Gate 2 | 5.858 | 96.44% | 97.15% | n/a (content taller than frame) | — | `verification/desktop/hermes-cap-not-found.json` |
| `06086f005e1b432b92927d9b40ace393` | 03_Document_Intelligence_Correction — Populated Extraction Results | `/dashboard/document/doc-1048` | Gate 2 | 10.698 | 90.53% | 93.43% | 11.870 | 92.75% | `verification/desktop/hermes-cap-populated.json` |
| `2d5c6df55d1b410392862b58d23b1261` | 03_Document_Intelligence_Correction — Extraction in Progress | `/dashboard/document/doc-1048` | Gate 2 | 10.174 | 87.19% | 95.16% | 11.618 | 95.03% | `verification/desktop/hermes-cap-processing.json` |
| `ed9d3925e6ad4c649da95fb71cb21ef0` | 03_Document_Intelligence_Correction — Document Retrieval Failed | `/dashboard/document/doc-1048` | Gate 2 | 4.355 | 96.91% | 97.42% | 3.554 | 98.19% | `verification/desktop/hermes-cap-retrieval-failed.json` |
| `fc85de5edefa4072bafd895f939a0355` | 02_Invoice_History — Loading Failure | `/dashboard/history` | Gate 2 | 7.594 | 94.43% | 95.94% | 7.622 | 95.97% | `verification/desktop/hermes-history-loading-failure.json` |
| `00fa383b1ca04ba59f0d868ce7e03ae7` | 02_Invoice_History — No Invoices Available | `/dashboard/history` | Gate 2 | 6.621 | 95.15% | 96.25% | 7.690 | 95.93% | `verification/desktop/hermes-history-no-invoices.json` |
| `b545dc7d7e9a43bdb61ee2c219014687` | 02_Invoice_History — No Search Results | `/dashboard/history?search=nothing-matches` | Gate 2 | 7.126 | 94.29% | 95.82% | 6.750 | 95.93% | `verification/desktop/hermes-history-no-search.json` |
| `6de0a8bd85f04820af2583e7e7eaad4e` | 02_Invoice_History — Permission Denied | `/dashboard/history` | Gate 2 | 6.104 | 95.61% | 96.68% | 6.243 | 97.20% | `verification/desktop/hermes-history-permission-denied.json` |
| `954fb855c0694a90b610a78ac580fc61` | 02_Invoice_History — Populated All-Status Register | `/dashboard/history?date_from=2025-04-01&date_to=2025-04-30` | Gate 2 | 12.928 | 89.07% | 92.58% | 13.935 | 91.80% | `verification/desktop/hermes-history-populated.json` |
| `bb37b577ceca435fb95aa77298a6abd6` | Mobile Invoice Upload & Intake | `/dashboard/upload` | Gate 2 | 25.645 | 78.82% | 84.07% | n/a (content taller than frame) | — | `verification/mobile/hermes-mobile-intake.json` |

Metric definition (single implementation in `harness/run.mjs`): channel delta = `max(|dR|,|dG|,|dB|)` on 0–255 sRGB; thresholds at delta > 8/16/32; MAD = mean absolute channel difference; owned content is the page-content crop (shared FreePi 1 shell excluded) and is reported as *not applicable* when the owned content is taller than the reference frame, because a crop would misrepresent it.

## Published package

- `https://github.com/danielemmzy/invoiai-frontend-handoff/tree/handoff/stitch-reference-package/hermes-gate4`
  (commit `b2c6689`) — 16 frames of the `Invoice Intake` operational family: README, measurements table, per-frame JSON, application captures, references, comparisons and the harness. Provenance `17cc8ed`, clean worktree, 0 console/page errors.
- `hermes-gate2/` (commit `bf0efdf`) — 10 frames + Gate 1 re-measured.
- `hermes-takeover-gate1/` — the approved two-frame Gate 1 submission.
- Source branch pushed for review: `feat/stitch-supplier-procurement-freepi2` at `3f70834` on `danielemmzy/InvoiAI`.

## Implementation coverage (not only the measured frames)

- `InvoiceIntakeHub` (`/dashboard/upload`): direct upload, email ingestion, OCR engine channel cards; ingestion queue with All/Processing/Review/Duplicate tabs, search, selection, progress, pagination and auto-refresh; batch results; forwarding-address provisioning gated to owner/admin; duplicate-conflict resolution; desktop composition plus the approved compact mobile composition.
- `DocumentWorkbench` (`/dashboard/document/[id]`): populated extraction, extraction-in-progress polling, manual correction with validation, save conflict/failure with retry, preview unavailable/expired, duplicate and missing-field AP handoff blocking, permission-denied and retrieval failure, responsive mobile capture review.
- `InvoiceHistory` (`/dashboard/history`): AP invoice register bound to `/ap/invoices` with search, status / AP stage / vendor / currency / date filters, advanced filters, pagination, loading, empty, filtered-empty, failure and permission-denied states.
- Legacy surfaces stay reachable behind explicit flags: `?view=legacy` (upload), `?view=analysis` / `?ap=1` / `?edit=1` (document), `?view=documents` (history).

## Functional verification

- `npx playwright test -c playwright.hermes.config.ts` — **27/27 passed** at `4d40a8e` (20 intake/capture/history checks incl. the connected upload→correction→AP handoff journey with idempotency key assertion, plus 7 batch-diagnostics checks: KPI counts from the published read, failure banner only for a halted document, healthy batch without a false alarm, retry through the real endpoint, AP hand-off excluding failed documents, the no-selection empty state, and 390px usability without horizontal overflow).
- `npm test` — 68/68. `npx tsc --noEmit` — 0. `npm run lint` — 0 errors, 40 warnings (2 are the intentional raw `<img>` document previews). `npm run build` — 0 (exit 0, 44 routes, `/dashboard/upload/batch/diagnostics` prerendered).
- These are fixture-backed checks (`/api/bff/**` intercepted). They prove rendering, contracts, validation, states, permission fail-closed gating and responsive layout; they do **not** prove authenticated staging E2E.

## Gate 4 — Invoice Intake operational family (16 frames)

All 16 frames, one provenance: source commit `17cc8ed`, `candidate_worktree_dirty_at_capture=false`, one harness (`fixture_sha256 f34f1766…`), zero console errors, zero page errors and zero failed responses on every frame. Compiled from `verification/hermes-gate4.json`.

| Stitch object | Frame | Route | Full-frame MAD (0–255) | ≤8 | ≤16 | ≤32 | console/page/failed-response | Evidence |
|---|---|---|---:|---:|---:|---:|---:|---|
| `c320d80f` | Invoice Intake - Add Whitelisted Domain Modal | `/dashboard/settings/intake` | 67.001 | 23.51% | 26.21% | 26.53% | 0/0/0 | `verification/desktop/intake-add-domain.json` |
| `b0a65cb1` | Invoice Intake - Completed Batch Ingestion Summary & Hand-off Drawer | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 24.799 | 62.58% | 72.78% | 75.41% | 0/0/0 | `verification/desktop/intake-batch-completed.json` |
| `b98a1caf` | Invoice Intake - Ingestion Rate Limit & Worker Congestion Drawer | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 62.682 | 26.58% | 34.45% | 36.01% | 0/0/0 | `verification/desktop/intake-batch-congestion.json` |
| `0cf8a52d` | Invoice Intake - Active Batch Upload & OCR Ingestion | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07&name=Batch_Nov26_Logistics.zip` | 41.520 | 77.39% | 80.85% | 82.20% | 0/0/0 | `verification/desktop/intake-batch-console.json` |
| `a9034ad7` | Invoice Intake - Active Batch Upload & OCR Ingestion Drawer | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 25.321 | 66.09% | 72.91% | 74.53% | 0/0/0 | `verification/desktop/intake-batch-drawer.json` |
| `d7a012fd` | Invoice Intake - Duplicate Conflict Resolution Drawer | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 12.669 | 60.78% | 88.73% | 93.37% | 0/0/0 | `verification/desktop/intake-batch-duplicate.json` |
| `47ead7e4` | Invoice Intake - Batch Ingestion OCR Extraction Failure & Parser Exception | `/dashboard/upload/batch/diagnostics?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07&doc=doc-b04` | 16.104 | 67.05% | 85.64% | 90.34% | 0/0/0 | `verification/desktop/intake-batch-exceptions.json` |
| `77bfaadd` | Invoice Intake - Batch Ingestion Paused & Worker Snapshot Drawer | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 24.273 | 54.86% | 73.53% | 76.59% | 0/0/0 | `verification/desktop/intake-batch-paused.json` |
| `08927eeb` | Invoice Intake - OCR Preprocessing & De-skew Repair Modal | `/dashboard/upload/batch?ids=doc-b01,doc-b02,doc-b03,doc-b04,doc-b05,doc-b06,doc-b07` | 60.258 | 24.08% | 34.34% | 36.62% | 0/0/0 | `verification/desktop/intake-batch-preprocess.json` |
| `61d73617` | Invoice Intake - Ingestion Quarantine & Dead-Letter Queue (DLQ) | `/dashboard/upload/exceptions` | 17.893 | 73.98% | 82.47% | 84.23% | 0/0/0 | `verification/desktop/intake-dlq.json` |
| `9820ddc5` | Invoice Intake - Manual Key-From-Image Extraction Workbench | `/dashboard/document/doc-1048/manual` | 27.158 | 74.91% | 84.13% | 85.59% | 0/0/0 | `verification/desktop/intake-manual-keying.json` |
| `e4bf45b7` | Invoice Intake - Manual Key-From-Image Extraction Workbench | `/dashboard/document/doc-1048/manual` | 43.009 | 59.58% | 75.17% | 77.65% | 0/0/0 | `verification/desktop/intake-manual-keying-compact.json` |
| `53ce7253` | Invoice Intake - Quarantine & Ingestion Exceptions Log | `/dashboard/upload/exceptions` | 11.317 | 81.62% | 90.56% | 93.70% | 0/0/0 | `verification/desktop/intake-quarantine-inbound.json` |
| `a00e4a85` | Invoice Intake - Rotate Email Address Confirmation | `/dashboard/settings/intake` | 79.879 | 8.80% | 9.99% | 11.24% | 0/0/0 | `verification/desktop/intake-rotate-confirm.json` |
| `7a5a84fc` | Invoice Intake - Strict Domain Allowlist & SPF Security | `/dashboard/settings/intake` | 12.192 | 81.03% | 91.87% | 93.13% | 0/0/0 | `verification/desktop/intake-security-policies.json` |
| `13530be0` | Invoice Intake - Forwarding & Security Settings Modal | `/dashboard/upload` | 45.552 | 48.69% | 52.30% | 53.70% | 0/0/0 | `verification/desktop/intake-settings-dialog.json` |

`intake-batch-exceptions` (`47ead7e4`) is the frame reworked in this batch: the reference is a full parser-exception diagnostic surface, so the placeholder modal was replaced by `/dashboard/upload/batch/diagnostics`. MAD **63.408 → 16.104**, ≤8 **25.83% → 67.05%**, ≤16 **32.44% → 85.64%**, ≤32 **90.34%**. The residual is the shared FreePi 1 shell (header band MAD 134.07) plus the reference's engine telemetry (DPI / skew / token loss / worker pod identity / CloudWatch feed), which the published API does not expose; those cells state the gap instead of inventing numbers.

Frames whose reference composition is dominated by a modal or drawer over a dimmed console (`a00e4a85`, `c320d80f`, `13530be0`, `b98a1caf`, `08927eeb`) keep the highest MAD because the reference dims the whole shell behind the overlay while the implementation renders the overlay over the live console. That is a known, documented composition decision, not a masked measurement. No frame claims pixel-perfect fidelity; every number above is measured.

## Known discrepancies and blockers

1. **Shared shell (FreePi 1 ownership).** Every full-frame number includes the shared `DashboardLayout` shell, which differs from the reference shell: desktop adds a contextual `Back to Overview` row above the page and mobile adds the app bar. That vertical offset dominates the mobile full-frame MAD (25.6 on `bb37b577`) even though the owned content matches element-for-element. Reference shell parity is a shell task, not a page task; no page-level shell override was added.
2. **Reference image vs reference HTML conflicts** (documented, not masked):
   - `82e5c4c9`: HTML h1 `Invoice Upload & Intake Hub` with the subtitle `Central ingestion gateway for multi-channel AP document processing.`; the rendered image shows `Invoice Intake Hub` with the longer upload/monitor subtitle. The implementation follows the **image** (the approved frame) and the reference HTML is recorded as the conflicting generation.
   - `032358c2`: HTML has no `Back to Documents` control; the image has one. The implementation carries the reference HTML header row and a real back affordance.
3. **Contract gaps, reported honestly rather than fabricated.** Per-field OCR confidence chips in the reference are not supplied by `/documents/{id}/intelligence`, so extraction confidence is shown at document level; signed source preview is not supplied, so the preview is labelled illustrative/unavailable; email forwarding domain allowlist, SPF enforcement, quarantine release, worker pause and DLQ replay have no published API and are described as unavailable in the settings dialog instead of being simulated; no packed-slip attachment preview API.
4. **Reference asset defects.** `bb37b577` declares 780×2310 but ships a 780×1688 PNG (capture uses the undistorted shipped aspect); `032358c2` declares 780×1990 and ships 780×1688. Both are reported in each frame's `geometry` block instead of being stretched to the declared size.
5. **Remaining unmeasured reference frames.** The `Invoice Intake` operational family is now implemented and measured as Gate 4 (16 frames above); its remaining state variants (email-forwarding security settings at `/dashboard/upload`, DLQ replay, worker pause, quarantine release) are displayed as unavailable wherever no API is published, not simulated. Still unmeasured: the residual `02_Invoice_History` filter-state variants and the `03_Document_Intelligence_Correction` mobile state variants. They are the next batches; no capture claims them.
