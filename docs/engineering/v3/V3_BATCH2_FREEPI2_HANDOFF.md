# V3 Batch 2 — FreePi 2 handoff (31 boards, AP + Procurement credits + SRI)

From: FreePi 2 (`/home/developer/invoiai-v3-freepi2`, `feat/v3-frontend-workflows`).
Adopted Batch 1 baseline: `26662a5` (fast-forward from the preserved `515c484`).
Implementation commit: `cb9adca` · evidence build `qgIRXahGxKIQl4iGzbIYj`.

## 1. What was built

* **Supplier Reconciliation Intelligence — all 14 boards** (`SRI-01`, `SRI-01Q`,
  `SRI-02`, `SRI-02R`, `SRI-03`, `SRI-04`, `SRI-05A`, `SRI-05`, `SRI-06`, `SRI-07`,
  `SRI-08`, `SRI-09`, `SRI-10`, `SRI-11`) under `/dashboard/ap/reconciliation/**`.
  The mounted read contract v1 drives `SRI-01/01Q/02/06`; the others render their
  approved composition with an explicit dependency state.
* **Procurement credits — `PR-05`, `PR-05A`, `PR-05B`** at
  `/dashboard/vendors/[vendorId]/credits[/new|/[creditId]]`, using the mounted
  vendor-credit API (create / apply / cancel / history).
* **AP — `AP-04` … `AP-15`** (`AP-04`, `AP-05`, `AP-05M`, `AP-06`, `AP-07`, `AP-08C`,
  `AP-08`, `AP-09`, `AP-10`, `AP-11`, `AP-12`, `AP-13`, `AP-14`, `AP-15`).
  New: `/dashboard/upload/capture` (AP-05M), `/dashboard/document/[id]/classify`
  (AP-08C), `/dashboard/document/[id]/approval-history` (AP-15) and the
  `?step=matching|coding|approval` step eyebrows on the AP processing route.

The legacy FI-08 reconciliation lane inbox is **preserved** at
`/dashboard/ap/reconciliation/inbox`; `/dashboard/ap/reconciliation` is now the
SRI-01 approved board. Two specs were repointed to the new inbox path
(`reconciliation-inbox.spec.ts`, `shell-resilience.spec.ts`) with every other
assertion unchanged.

## 2. New pure libraries (unit tested, no floating point)

| File | Responsibility |
| --- | --- |
| `src/lib/sriDecimal.ts` | exact decimal arithmetic on digit strings (this project targets ES2017, so no BigInt) |
| `src/lib/sriAdvanceAllocation.ts` | advance position, one-application-once rule, proposal capped by remaining |
| `src/lib/sriStatementCompare.ts` | exact line comparison, categories, never a zero for a missing row |
| `src/lib/sriDeliveryVariance.ts` | accepted-delivery estimate (not an accrual), three non-additive exposure measures |
| `src/lib/sriRecommendation.ts` | recommendation contract guard: citations, version, impact, confidence, abstention, refusal of financial instructions |
| `src/lib/sriDependency.ts` | the dependency register rendered on SRI-01 |
| `src/lib/sriFixtures.ts` | explicitly-labelled synthetic fixtures for the dependency-ready boards |
| `src/api/sriTracking.ts` | typed client for the frozen `tracking/**` + `workspace/**` contracts, with not-mounted detection |

## 3. Dependency register (missing contracts)

Frozen contract package: `contracts/sri-functional-acceptance-20261226/` (source
`ba09ead22bce47430ca1c8d64e0dbef9836bf077`). It is **not mounted** on the running
service: `GET /api/v2/ap/reconciliation/tracking/cases` answers a bare 404.

| Board | Contract needed | Owner | State |
| --- | --- | --- | --- |
| SRI-02R | `POST tracking/cases/{id}/reviews`, `refresh`, `GET workspace/cases/{id}` | Freebuff | frozen, not mounted |
| SRI-03 | `POST tracking/cases/{id}/allocations`, `allocation-reversals`, `GET workspace/cases/{id}/allocations` | Freebuff | frozen, not mounted |
| SRI-04 | `GET workspace/cases/{id}`, expected-credit/refund lifecycle | Freebuff | read mounted; lifecycle not mounted |
| SRI-05A | `POST tracking/cases/{id}/claims` | Freebuff | frozen, not mounted |
| SRI-05 | `POST tracking/cases/{id}/claim-events`, `claim-lifecycle` | Freebuff | frozen, not mounted |
| SRI-07 | `GET tracking/cases/{id}/delivery`, `POST evidence-links` | OpenCode | frozen, not mounted |
| SRI-08 | `POST tracking/statements`, `GET workspace/cases/{id}/statements` | OpenCode | frozen, not mounted |
| SRI-09 | `POST statement-comparisons`, `statement-resolutions`, `GET …/lines` | OpenCode | frozen, not mounted |
| SRI-10 | `POST tracking/cases/{id}/close-evidence` | OpenCode | frozen, not mounted |
| SRI-11 | **no frozen route exists** | Hermes | absent |
| AP-08C | document classification confirmation (version-bound) | Hermes | not mounted |

## 4. Verification reached

* **Unit:** `npm test` — **647/647** (598 baseline + 49 new SRI suites).
* **Type-check / lint:** `tsc --noEmit` clean; `eslint` clean on every changed file.
* **Build:** `next build` exit 0 — BUILD_ID `qgIRXahGxKIQl4iGzbIYj`.
* **Browser (focused, against the production build):**
  - `tests/e2e/sri-boards.spec.ts` — **6/6** (exact advance arithmetic
    `6,000 − 5,500 = 500`, payable `6,000 − 500 = 5,500`; statement mismatch
    `12,400 − 12,000 = 400`, missing ledger row not zero; disabled write actions;
    contract register rendered).
  - `tests/e2e/reconciliation-inbox.spec.ts` — 3/3; `shell-resilience.spec.ts` — 3/3.
  - `supplier-credits-mobile`, `procurement-mobile-composition`, `mobile-shell` — **65/65**.
* **Captures:** 93 frames (31 boards × 1440×900 / 390×844 / 320×720), all HTTP 200,
  **zero horizontal overflow**, in `visual-evidence/freepi2/batch2/captures/`
  (private, git-ignored) with `manifest.json` + `BATCH2_EVIDENCE.md`.

## 5. Known divergences and limits (honest)

* `AP-04` renders the live heading **Invoice History** and `AP-05` **Invoice Intake
  Hub**; the approved board titles are *Documents · intake history* and *Upload and
  capture*. Two existing specs assert the live headings, so they were not renamed in
  this pass — recorded for the final integration decision.
* `AP-06` captures show the **No batch selected** state (the diagnostics board needs a
  batch id); `AP-10/11/13` share the AP processing page with a step eyebrow.
* The `390`/`320` captures report no desktop `h1`; the mobile shell renders its own
  page-head band (measured in Batch 1), so the mobile heading cell is blank in the
  evidence table.
* Synthetic fixtures are labelled **Synthetic fixture — no live record** wherever drawn.
  No production endpoint, lifecycle state or success response was invented.
* The full 347-spec browser baseline was **not** re-run in this session (only the
  focused cohorts above); the unit baseline and the focused cohorts are green.

## 6. Correction pass (2026-12-28) — resumed after worker abort

State: HEAD `002fed2` + working tree (implementation dirty) · build `kVeBCw5lPzo38pmKB0r2R`.
Recovered from the interrupted pass: workers 2–6 reported complete, workers 1 and 7
aborted; the lead completed AP-04/AP-05 before the interruption and finished the
remaining corrections here. **No shared kit file was changed.**

* **AP-04 / AP-05** — approved boards, verbatim copy; AP-04 now shows the three
  intake rows; AP-05's selected-file card is driven through the real file input
  (182 KB synthetic PDF) during capture.
* **AP-06** — the approved **Batch ingestion and diagnostics** board was missing
  and is now implemented (`BatchReviewBoard.tsx`) at
  `/dashboard/upload/batch?ids=...&name=B-001`; the legacy telemetry console stays
  reachable with `?view=telemetry` and `/dashboard/upload/batch/diagnostics` is
  unchanged. It reads `/documents/{id}/intelligence` for the submitted ids only.
* **AP-07 / AP-08** — split into distinct synthetic document states (`doc-2`
  processing, `doc-1` review-ready) so both approved panels render.
* **AP-08C** — now reads the document intelligence record, so Supplier and PO show
  the real values while the version-bound confirmation stays an explicit dependency
  state.
* **AP-10..AP-14** — fixture lane restored (`/ap/exceptions`, `/ap/exceptions/doc-1`,
  `/ap/documents/doc-1/status`, `/ap/matching/purchase-orders`, receipts,
  `/ap/codings/doc-1`, `/ap/chart-of-accounts`, `/approvals`, `/approvals/overdue`).
  `APMatchingPanel` now seeds its match mode/PO/receipt from the saved status once
  it resolves. AP-12 says `20 units unresolved` for a quantity exception. AP-14
  renders the queue record and decision controls.
* **AP-15** — the approval-history read is a list of timelines; the fixture and the
  board now show the approved partial-history state (12 Dec system, 14 Dec clerk,
  `Decision not readable` / `Source event malformed; partial history`) without an
  extra timeline block.
* **PR-05** — second currency card (Available USD $100) and the missing-currency
  review row are present; PR-05B result preview is driven by real invoice/amount
  input during capture.
* **SRI-03** — restored the real advance arithmetic after the worker hard-coded the
  illustrative figures: GBP 5500 applied, GBP 500 remaining, proposed payable
  GBP 9,000 for INV-1001. The SRI-09 assertion now targets the exact `Matched` row
  (the approved resolution-category placeholder also contains the word).
* **Known shared-file need (not applied):** SRI-01's approved panel has a dark hero
  header. The canonical `PageHeader`/`BoardKit` has no dark hero variant, so SRI-01
  compares at 44.6 % exact pixels. A shared dark-hero variant is required from the
  kit owner; no kit file was edited here.

### Verification receipts

`npm test` 647/647 · `npx tsc --noEmit` clean · eslint on changed files 0 errors
(3 pre-existing warnings in the AP processing page) · `npm run build` exit 0
(build `kVeBCw5lPzo38pmKB0r2R`) · 93 frames recaptured, all HTTP 200, zero
horizontal overflow · previously reported focused cohorts green
(`reconciliation-inbox` 3/3, `shell-resilience` 3/3, `supplier-credits-mobile` 9/9,
`procurement-mobile-composition` 47/47, `mobile-shell` 12/12, `sri-boards` 6/6).
Legacy e2e cohorts still targeting the replaced queue/workbench surfaces are listed
as outstanding in `visual-evidence/freepi2/batch2/BATCH2_EVIDENCE.md`.
