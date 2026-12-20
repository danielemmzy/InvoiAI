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

`https://github.com/danielemmzy/invoiai-frontend-handoff/tree/handoff/stitch-reference-package/hermes-gate2`
(commit `bf0efdf`) — 13 frames, references, comparisons, per-frame JSON and the shared harness. The approved two-frame Gate 1 submission remains in `hermes-takeover-gate1/`.

## Implementation coverage (not only the measured frames)

- `InvoiceIntakeHub` (`/dashboard/upload`): direct upload, email ingestion, OCR engine channel cards; ingestion queue with All/Processing/Review/Duplicate tabs, search, selection, progress, pagination and auto-refresh; batch results; forwarding-address provisioning gated to owner/admin; duplicate-conflict resolution; desktop composition plus the approved compact mobile composition.
- `DocumentWorkbench` (`/dashboard/document/[id]`): populated extraction, extraction-in-progress polling, manual correction with validation, save conflict/failure with retry, preview unavailable/expired, duplicate and missing-field AP handoff blocking, permission-denied and retrieval failure, responsive mobile capture review.
- `InvoiceHistory` (`/dashboard/history`): AP invoice register bound to `/ap/invoices` with search, status / AP stage / vendor / currency / date filters, advanced filters, pagination, loading, empty, filtered-empty, failure and permission-denied states.
- Legacy surfaces stay reachable behind explicit flags: `?view=legacy` (upload), `?view=analysis` / `?ap=1` / `?edit=1` (document), `?view=documents` (history).

## Functional verification

- `npx playwright test -c playwright.hermes.config.ts` — **20/20 passed** (15 intake/capture checks incl. the connected upload→correction→AP handoff journey with idempotency key assertion, 5 invoice-history contract checks).
- `npm test` — 68/68. `npx tsc --noEmit` — 0. `npm run lint` — 0 errors, 39 warnings (2 are the intentional raw `<img>` document previews). `npm run build` — 0.
- These are fixture-backed checks (`/api/bff/**` intercepted). They prove rendering, contracts, validation, states, permission fail-closed gating and responsive layout; they do **not** prove authenticated staging E2E.

## Known discrepancies and blockers

1. **Shared shell (FreePi 1 ownership).** Every full-frame number includes the shared `DashboardLayout` shell, which differs from the reference shell: desktop adds a contextual `Back to Overview` row above the page and mobile adds the app bar. That vertical offset dominates the mobile full-frame MAD (25.6 on `bb37b577`) even though the owned content matches element-for-element. Reference shell parity is a shell task, not a page task; no page-level shell override was added.
2. **Reference image vs reference HTML conflicts** (documented, not masked):
   - `82e5c4c9`: HTML h1 `Invoice Upload & Intake Hub` with the subtitle `Central ingestion gateway for multi-channel AP document processing.`; the rendered image shows `Invoice Intake Hub` with the longer upload/monitor subtitle. The implementation follows the **image** (the approved frame) and the reference HTML is recorded as the conflicting generation.
   - `032358c2`: HTML has no `Back to Documents` control; the image has one. The implementation carries the reference HTML header row and a real back affordance.
3. **Contract gaps, reported honestly rather than fabricated.** Per-field OCR confidence chips in the reference are not supplied by `/documents/{id}/intelligence`, so extraction confidence is shown at document level; signed source preview is not supplied, so the preview is labelled illustrative/unavailable; email forwarding domain allowlist, SPF enforcement, quarantine release, worker pause and DLQ replay have no published API and are described as unavailable in the settings dialog instead of being simulated; no packed-slip attachment preview API.
4. **Reference asset defects.** `bb37b577` declares 780×2310 but ships a 780×1688 PNG (capture uses the undistorted shipped aspect); `032358c2` declares 780×1990 and ships 780×1688. Both are reported in each frame's `geometry` block instead of being stretched to the declared size.
5. **Remaining unmeasured reference frames.** The `Invoice Intake` operational family (`0cf8a52d`, `d7a012fd`, `13530be0`, `a00e4a85`, `7a5a84fc`, `53ce7253`, `c320d80f`, `a9034ad7`, `47ead7e4`, `77bfaadd`, `b0a65cb1`, `b98a1caf`, `08927eeb`, `61d73617`, `9820ddc5`, `e4bf45b7`) and the remaining state variants of `02_Invoice_History` / `03_Document_Intelligence_Correction` are not implemented or measured yet. They are the next batches; no capture claims them.
