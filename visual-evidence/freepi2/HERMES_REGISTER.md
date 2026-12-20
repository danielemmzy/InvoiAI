# FreePi 2 — Hermes screen family register

**Owner:** FreePi 2 (inherited Hermes intake, document intelligence, invoice history and mobile intake families)
**Branch:** `feat/stitch-supplier-procurement-freepi2`
**Source commit at last capture:** all 34 families-02/03 frames re-measured at `a0816455`; worktree clean at every capture (`candidate_worktree_dirty_at_capture=false`, `dirty_check_scope` recorded per frame)
**Reference package:** recovered Stitch package `/home/developer/stitch-recovery` (`manifest.json` sha256 recorded per frame)
**Gate 1 lineage:** the approved two-frame submission was published from `feat/stitch-hermes-takeover-visual` (`4167c7cb` / evidence `11cd9eb`). This branch carries the same implementation plus the reference channel-card/queue layout, the mobile intake composition and the invoice-history routing; Gate 1 was re-measured here at `4925320` so both packages report the same metric definitions.

## Frame register

| Stitch object | Canonical title | Route | Gate | Full-frame MAD (0–255) | ≤16 | ≤32 | Owned content MAD | Content ≤32 | Evidence |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| `35195389e168497797ae51a140af8b29` | 02_Invoice_History — Advanced Filters Expanded | `/dashboard/history?advanced=1` | 3 | 12.573 | 90.12% | 92.92% | 14.693 | 91.51% | `verification/desktop/hermes-history-advanced.json` |
| `9226e6cef3da4e61917cf25f61785165` | 02_Invoice_History — Cleared Filters and Restored Results | `/dashboard/history?search=zenith&status=overdue` | 3 | 8.937 | 92.49% | 95.05% | 10.171 | 94.78% | `verification/desktop/hermes-history-cleared.json` |
| `355faba8a50141b6bbb5e3b7e5c12195` | 02_Invoice_History — Date-Range Filtered Results | `/dashboard/history?date_from=2025-04-20&date_to=2025-04-25` | 3 | 10.910 | 90.52% | 93.67% | 12.362 | 92.76% | `verification/desktop/hermes-history-dates.json` |
| `6886c039a7c4425cb81d32602a68e471` | 02_Invoice_History — Filtered Empty State | `/dashboard/history?status=rejected&currency=JPY` | 5 | 8.165 | 93.55% | 95.31% | 8.551 | 95.05% | `verification/desktop/hermes-history-filtered-empty.json` |
| `fc85de5edefa4072bafd895f939a0355` | 02_Invoice_History — Loading Failure | `/dashboard/history` | 2 | 7.594 | 94.43% | 95.94% | 7.622 | 95.97% | `verification/desktop/hermes-history-loading-failure.json` |
| `baf67bb44eee4c57b7a74dbdf96ae5a6` | 02_Invoice_History — Loading State | `/dashboard/history` | 3 | 6.526 | 94.30% | 97.05% | 6.043 | 97.65% | `verification/desktop/hermes-history-loading.json` |
| `00fa383b1ca04ba59f0d868ce7e03ae7` | 02_Invoice_History — No Invoices Available | `/dashboard/history` | 2 | 6.621 | 95.15% | 96.25% | 7.690 | 95.93% | `verification/desktop/hermes-history-no-invoices.json` |
| `b545dc7d7e9a43bdb61ee2c219014687` | 02_Invoice_History — No Search Results | `/dashboard/history?search=nothing-matches` | 2 | 7.464 | 94.07% | 95.68% | 7.471 | 95.58% | `verification/desktop/hermes-history-no-search.json` |
| `c9be865f47114eeaaff2df21964ab9e7` | 02_Invoice_History — Pagination | `/dashboard/history?page=2` | 3 | 9.884 | 91.46% | 93.93% | 10.199 | 93.90% | `verification/desktop/hermes-history-pagination.json` |
| `6de0a8bd85f04820af2583e7e7eaad4e` | 02_Invoice_History — Permission Denied | `/dashboard/history` | 2 | 6.104 | 95.61% | 96.68% | 6.243 | 97.20% | `verification/desktop/hermes-history-permission-denied.json` |
| `954fb855c0694a90b610a78ac580fc61` | 02_Invoice_History — Populated All-Status Register | `/dashboard/history?date_from=2025-04-01&date_to=2025-04-30` | 2 | 12.126 | 89.55% | 93.02% | 14.404 | 91.86% | `verification/desktop/hermes-history-populated.json` |
| `9d11f884287c4fc1b80d8cb46d1c7c8a` | 02_Invoice_History — Search Results | `/dashboard/history?search=zenith` | 3 | 8.110 | 92.93% | 95.47% | 7.854 | 95.52% | `verification/desktop/hermes-history-search.json` |
| `eaf2b8cf412d43f4a8d7bfcdcf24c385` | 02_Invoice_History — Status-Filtered Results | `/dashboard/history?status=paid` | 3 | 9.638 | 91.69% | 94.41% | 11.176 | 93.56% | `verification/desktop/hermes-history-status.json` |
| `8ffd10a18f0c4422aaa8274681551172` | 02_Invoice_History — Vendor-Filtered Results | `/dashboard/history?vendor_id=vendor-acme-corp` | 3 | 11.056 | 91.04% | 93.50% | 12.937 | 93.05% | `verification/desktop/hermes-history-vendor.json` |
| `69ddf201b2fe4b4b9b74304774f09c4d` | 03_Document_Intelligence_Correction — Correction Save Failed | `/dashboard/document/doc-1048` | 3 | 12.768 | 90.36% | 93.15% | 14.433 | 92.60% | `verification/desktop/hermes-cap-save-failed.json` |
| `4cc5551b3a1e40e8a41cec9a4ac17aec` | 03_Document_Intelligence_Correction — Correction Save Successful | `/dashboard/document/doc-1048` | 3 | 11.805 | 90.96% | 93.31% | 13.748 | 92.57% | `verification/desktop/hermes-cap-save-success.json` |
| `1e6f5d989a2f475780abd8a852ad9acd` | 03_Document_Intelligence_Correction — Document Not Found | `/dashboard/document/doc-missing` | 2 | 5.858 | 96.44% | 97.15% | n/a (owned content taller than frame) | — | `verification/desktop/hermes-cap-not-found.json` |
| `2b7d83259d744a99a3115bb096260069` | 03_Document_Intelligence_Correction — Document Preview Link Expired | `/dashboard/document/doc-1048` | 5 | 10.708 | 91.10% | 93.46% | 11.834 | 92.81% | `verification/desktop/hermes-cap-preview-expired.json` |
| `9a8c4916648144f3b17f05368f8854ed` | 03_Document_Intelligence_Correction — Document Preview Unavailable | `/dashboard/document/doc-1048` | 3 | 11.118 | 90.66% | 92.88% | 12.086 | 92.32% | `verification/desktop/hermes-cap-preview-unavailable.json` |
| `ed9d3925e6ad4c649da95fb71cb21ef0` | 03_Document_Intelligence_Correction — Document Retrieval Failed | `/dashboard/document/doc-1048` | 2 | 3.921 | 97.29% | 97.77% | 2.678 | 98.84% | `verification/desktop/hermes-cap-retrieval-failed.json` |
| `58e5ade3053643f08ebc6cbc8bf6a464` | 03_Document_Intelligence_Correction — Document Uploaded (Processing) | `/dashboard/document/doc-1048` | 3 | 10.193 | 86.73% | 94.79% | 11.837 | 94.44% | `verification/desktop/hermes-cap-uploaded.json` |
| `e14f96eb524b4b79b87ca4f1cd76e095` | 03_Document_Intelligence_Correction — Duplicate Document Detected | `/dashboard/document/doc-1048` | 3 | 12.128 | 90.52% | 93.34% | 14.060 | 92.28% | `verification/desktop/hermes-cap-duplicate.json` |
| `2d5c6df55d1b410392862b58d23b1261` | 03_Document_Intelligence_Correction — Extraction in Progress | `/dashboard/document/doc-1048` | 2 | 10.174 | 87.19% | 95.16% | 11.618 | 95.03% | `verification/desktop/hermes-cap-processing.json` |
| `4582eb6771554a739f690b8758e84de6` | 03_Document_Intelligence_Correction — Incomplete Required Fields | `/dashboard/document/doc-1048` | 3 | 11.053 | 91.29% | 93.59% | 12.866 | 92.99% | `verification/desktop/hermes-cap-missing-fields.json` |
| `9d7ea7356a6045c89fa0869d1a8c9ef6` | 03_Document_Intelligence_Correction — Individual Field Being Edited | `/dashboard/document/doc-1048` | 3 | 10.927 | 91.17% | 93.53% | 12.040 | 92.89% | `verification/desktop/hermes-cap-field-editing.json` |
| `1582fc7004914666987edbaf11e1276d` | 03_Document_Intelligence_Correction — Low-Confidence Fields | `/dashboard/document/doc-1048` | 3 | 13.096 | 90.51% | 93.04% | 14.420 | 91.89% | `verification/desktop/hermes-cap-low-confidence.json` |
| `0b385b15df064331a340c74af33fb813` | 03_Document_Intelligence_Correction — Manual Correction Mode | `/dashboard/document/doc-1048` | 2 | 11.213 | 90.97% | 93.62% | 12.647 | 92.81% | `verification/desktop/hermes-cap-editing.json` |
| `06086f005e1b432b92927d9b40ace393` | 03_Document_Intelligence_Correction — Populated Extraction Results | `/dashboard/document/doc-1048` | 2 | 10.698 | 90.53% | 93.43% | 11.870 | 92.75% | `verification/desktop/hermes-cap-populated.json` |
| `fa747d2c473949cfa1e93a433d025eef` | 03_Document_Intelligence_Correction — Ready for AP Handoff | `/dashboard/document/doc-1048` | 3 | 11.418 | 90.73% | 93.44% | 13.990 | 92.23% | `verification/desktop/hermes-cap-ready-handoff.json` |
| `48e54de1608945afa19ea6f7c432f76f` | 03_Document_Intelligence_Correction — Saving Corrections in Progress | `/dashboard/document/doc-1048` | 3 | 9.789 | 91.78% | 94.06% | 10.860 | 93.57% | `verification/desktop/hermes-cap-saving.json` |
| `c406c65564cc4711825d5b6a05695581` | 03_Document_Intelligence_Correction — Validation Errors After Correction | `/dashboard/document/doc-1048` | 5 | 14.042 | 90.22% | 92.54% | 17.646 | 90.92% | `verification/desktop/hermes-cap-validation-errors.json` |
| `82e5c4c9cfa4488390118514a8332000` | Invoice Upload & Intake Hub | `/dashboard/upload` | 1 | 14.146 | 89.69% | 91.63% | 16.454 | 89.78% | `verification/desktop/hermes-intake-hub.json` |
| `032358c241c843fd8ba4058c57725655` | Mobile Document Intelligence — Capture Review | `/dashboard/document/doc-1048` | 1 | 14.123 | 85.70% | 91.37% | 23.634 | 82.75% | `verification/mobile/hermes-capture-review.json` |
| `bb37b577ceca435fb95aa77298a6abd6` | Mobile Invoice Upload & Intake | `/dashboard/upload` | 2 | 25.645 | 78.82% | 84.07% | n/a (owned content taller than frame) | — | `verification/mobile/hermes-mobile-intake.json` |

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

- `npx playwright test -c playwright.hermes.config.ts` — **27/27 passed** at `8abcce3` (after the validation and filter-chip changes) (20 intake/capture/history checks incl. the connected upload→correction→AP handoff journey with idempotency key assertion, plus 7 batch-diagnostics checks: KPI counts from the published read, failure banner only for a halted document, healthy batch without a false alarm, retry through the real endpoint, AP hand-off excluding failed documents, the no-selection empty state, and 390px usability without horizontal overflow).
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
5. **Frame coverage.** `02_Invoice_History` (14 frames) and `03_Document_Intelligence_Correction` (17 frames) are now **fully measured** — every approved desktop frame in both families has an application capture, reference, difference image and JSON measurement at one provenance. `Invoice Intake` is measured as Gate 4 (16 frames). What remains unmeasured is not a reference frame but a **viewport variant**: the `03` family has no approved 390px reference, so mobile correction states are verified functionally (`playwright.hermes.config.ts`, 390px usability checks) and by the approved mobile Capture Review frame `032358c2`, not by a Stitch diff. No capture claims a mobile correction frame.
6. **Reference actions without an endpoint.** The `02_Invoice_History` reference frame shows an `Export` control; no export endpoint is published, so the implementation offers `Add invoice` (a real route) instead of a button that would have to fake a file. Recorded here instead of being simulated.

## Gate 3 / Gate 5 — residual state variants (34 frames total at `a0816455`)

Gate 3 completed the `02`/`03` desktop state matrix (18 frames: search, status, date-range, vendor, pagination, advanced filters, cleared filters, loading, upload processing, low confidence, preview unavailable, missing fields, field editing, saving, save failure, save success, duplicate, ready for handoff). Gate 5 closed the three residual frames that the interrupted session left open, and corrected the state each of them claims:

| Frame | Before | After |
|---|---|---|
| `6886c039a7c4425cb81d32602a68e471` Filtered Empty State | route carried `status=paid` + a date range, so the chips and selects disagreed with the approved frame's own `Rejected` / `JPY` filters | route carries the frame's filters, and the register renders the approved **Active filters** chip row with per-chip removal and `Reset all filters`. Full-frame MAD 8.292 → **8.165**, ≤32 95.39% → **95.31%** (the state is now the recorded one) |
| `2b7d83259d744a99a3115bb096260069` Document Preview Link Expired | captured over a *failed-capture* document, so the page read `EXTRACTION FAILED` while the frame records a healthy reviewed invoice | captured over a capture-complete document (`INV-2025-1048`, 98.4% confidence, 8/8 fields) whose signed preview has genuinely expired. MAD 12.125 → **10.708**, owned-content ≤32 78.19%…92.54% band |
| `c406c65564cc4711825d5b6a05695581` Validation Errors After Correction | interaction did nothing (the editor is gated on a completed capture), so no error state rendered | the correction editor validates financial consistency (total vs subtotal + tax) and date order, and renders the approved summary — *"2 validation errors must be fixed before saving"* with **Jump to Total** / **Jump to Due Date** links plus per-field messages |

The two validation rules are product corrections, not evidence scaffolding: before them the workbench would have saved a total that did not reconcile with its own breakdown, and a due date earlier than the issue date.

Owned-content MADs in this batch: `6886c039` 8.551, `2b7d8325` 11.834, `c406c655` 17.646. Residual deltas on all three are the FreePi 1 shell and the reference's document-preview artwork (the implementation renders the document the API actually returns, which is a synthetic fixture here); both are recorded per frame rather than masked.
