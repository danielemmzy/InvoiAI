# FreePi 2 — Batch 2 pass 6: final closure, handoff and Batch 3 readiness

**Issued by:** FreePi 2 · **For:** Lead Architect, Kevin-Developer (independent review), FreePi 1 (combined integration)
**Supersedes:** `BATCH2_PASS5_HANDOFF.md` (kept for history)

| | |
| --- | --- |
| Implementation SHA | **`f3f7ba9`** |
| Branch | `feat/batch2-supplier-procurement-docs` (`origin` = same) |
| Worktree | `/tmp/freepi2` (clean at `f3f7ba9`) |
| Previous candidate ancestry | `449b2b1` → `88147b2` → `90e9128` → `36454ef` → `5ecebcb` (all ancestors of `f3f7ba9`) |
| Shared shell | FreePi 1 `8a01b14` — untouched by this pass (no shell, layout, token, provider, permission or API-client file changed) |
| Contract version | unchanged; additive domain exports only |

---

## 1. Kevin's findings — disposition

| # | Finding | Root cause | Correction | Proof |
| --- | --- | --- | --- | --- |
| 1 | **`goodsReceipts.ts:225-259` malformed quantities bypass reconciliation** (NaN, unreadable or missing quantity cleared an unresolved attempt) | `Number(...)` coercion; comparisons with `NaN` are always false, so a stored quantity of `NaN` "covered" the submission; `filter(Number(q) > 0)` silently dropped a submitted line with an unreadable quantity, leaving an empty expectation that any receipt satisfied; duplicated stored lines were summed, so two half receipts passed as one; **no identity was checked at all** | `strictNumeric` parses quantities at runtime and refuses NaN, Infinity, text, empty, null, negative and out-of-domain values. `assessCreatedReceipt` now validates `id`, `receipt_number`, `external_id`, `purchase_order_id` **and** `org_id`, and requires exact line-set equality with exact quantities (duplicate, missing, unexpected, identity-less and contradictory lines are all refused). `reconcileReceiptAttempt` is the single entry point | `goodsReceipts.test.ts` 33/33 — 14 new adversarial cases; `pass6-red-evidence.sh` shows the previous code accepted 5 of them; `po-receipt-replay.spec.ts` 19/19 (7 new) |
| 2 | **`GoodsReceiptForm.tsx:402-434` reconciled against mutable form values** | `readBackReceipt()` and `reconcile()` passed `buildBody().lines`, i.e. the *current* form state; on the manual-line path the input is editable while the request is in flight, so an edit could turn a contradictory readback into a success | The form snapshots the attempt (cloned) at dispatch and reconciles through `reconcileReceiptAttempt({ attempt, receipts })` against that immutable submission only — `resumeAttempt ?? dispatchedAttempt.current`. Never `buildBody()` / `draftLines()` | `po-receipt-replay.spec.ts` "editing the form while the attempt is unresolved does not change what reconciles it" |
| 3 | **`useDocumentPreview.ts:99-107` preview not bound to workspace/document** | The read key carried document, URL, attempt and revision but **not the workspace**; the request had no `AbortSignal`; the previous blob URL was revoked before the new one was known to be current | `lib/previewIdentity.ts` builds the read identity from workspace + document + URL + attempt + revision (`previewKey`), the hook only reads a **bound** identity, aborts superseded reads with `AbortController`, revokes a URL created for a superseded read immediately and revokes the previous URL only after the new one is in place. A cancelled read is not reported as a failure | `previewIdentity.test.ts` 5/5; `document-preview.spec.ts` 14/14 (3 new: two distinguishable synthetic invoices, a delayed answer carrying document A's PDF parked behind document B's preview, per-document identity) |
| 4 | **AP hand-off: attempt not recorded before dispatch; a refused storage write still dispatched; pending markers of other documents discarded** | `writePendingHandoffs(workspaceId, ids)` **replaced** the whole marker list with whatever the surface had in memory, so a second batch's unresolved hand-off was wiped; the dispatch happened whether or not the marker was written | `lib/batchHandoff.ts` now owns one lifecycle: `runHandoff` records the attempt **before** `prepare` is dispatched; a refused storage write refuses the dispatch and reports the document in `notDispatched`; `recordPendingHandoff` / `resolvePendingHandoff` add and remove **one** document, so every other marker survives; `reconcilePendingHandoffs` is read-only and clears a marker only on an authoritative answer. Both batch surfaces use it | `batchHandoff.test.ts` 21/21 (9 new); `pass6-red-evidence.sh` shows the old marker handling discarded another batch's marker; `hermes-batch-diagnostics.spec.ts` 17/17 |
| 5 | **Goods Receipt Register: currencies added together, false-zero pending total, verification presented as matching** | `receiptValue()` was a local copy that returned `0` for a line with no unit price; `money(pendingValue \|\| totalValue, currency)` fell back to the whole register's value when nothing was pending, and summed every receipt into the **first** PO's currency; the third KPI was labelled "Awaiting Matching" | Values now come from the shared `receiptValue` (`number \| null`) and `summariseReceiptValues`, which totals **per currency**, reports unpriced receipts separately instead of as zero, and never produces a cross-currency number. The KPI reads "Awaiting Receipt Verification" and shows `— (no receipts)` when nothing is pending. Coverage is explicit: `Latest N of M POs`, a partial-totals banner, `partial` on every affected pill. Export carries a Currency column and an empty amount for an unpriced receipt. "Pending Matching" is now "Pending Verification" and the page states that receipt verification is not an invoice match | `goodsReceipts.test.ts` (4 new value-summary cases); `po-hub-freshness.spec.ts`, `po-hub-totals.spec.ts` |
| 6 | **Supplier ledger authority: cross-currency credit total, missing amount as zero, failed credits read shown as "no credits", statement fallback presented as the full invoice ledger** | The credits footer summed `remaining_amount` across currencies in the supplier's currency; `creditsQuery.data ?? []` made a failed read indistinguishable from "no credits" and the section returned `null`; `invoices` fell back to `statement.recent_invoices` (the 10 most recent) with no label | `lib/supplierLedger.ts` sums per currency with `ledgerAmount` (non-numeric → unpriced, never 0) and `formatAmountSummary`. `CreditsSection` renders an explicit error state and a loading state instead of nothing. `invoiceListCoverage` labels any statement fallback (and any paginated read shorter than its total) as partial, on the surface | `supplierLedger.test.ts` 7/7; `vendor-credits.spec.ts` |

No finding is marked accepted: independent acceptance belongs to Kevin and the Lead Architect.

---

## 2. Receipt safety contract, as implemented

**Authorised:** a first receipt on a purchase order that carries no unresolved attempt.
**Not authorised by anything else:** no timeout, no empty readback, no identical payload, no
repeated click, no reload, no reopening, no workspace switch.

1. The attempt is written to the workspace-scoped store **before** the mutation, with a
   cloned, immutable body. A refused write refuses the dispatch (`unavailable`); a different
   identity for the same order is refused (`conflict`).
2. The mutation is dispatched once. Any answer that is not an authoritative refusal leaves the
   attempt unresolved.
3. Resolution requires the workspace to return **this** attempt's receipt:
   - `id` present; `receipt_number` equals the attempt reference;
   - `external_id` present and equal to the submission's idempotency key;
   - `purchase_order_id` equal to the attempt's order; `org_id` equal to the attempt's workspace;
   - the stored line set **equals** the submitted line set (identity by `purchase_order_line_id`,
     else by normalised description for manual receipts), with **exactly equal** quantities.
   Anything else — absent, ambiguous (two receipts under one reference), contradictory,
   unpriced identity, or malformed quantities — stays unresolved and states why.
4. `GET /ap/matching/receipts/{po}` reads with `select("*, goods_receipt_lines(*)")` inside an
   org-scoped query, so every field above is part of the contract the frontend may hold the
   answer to. A receipt row that omits one of them is **not** accepted (fail closed).
5. Reconciliation authority is one function (`reconcileReceiptAttempt`), used by the form, the PO
   detail header, the page banner and the narrow composition.

**Concurrent submission:** `recordReceiptAttempt` is read-modify-write on `localStorage`, so two
tabs racing the same purchase order can still both reach `recorded` if they write in the same
tick. The workspace's `(org_id, external_id)` uniqueness prevents a duplicate *row* only when the
same `external_id` is replayed — a genuinely parallel attempt with a different id is a backend
concern. **This is not claimed as fixed.** Browser-only coordination does not establish backend
atomicity (see D1).

## 3. Source preview contract, as implemented

One hook (`useDocumentPreview`) is used by the invoice review (desktop canvas and mobile sheet)
and by manual keying. A read is only started for a **bound** identity (workspace + document +
signed URL). The bytes decide what arrived (`%PDF-`, JPEG/PNG/RIFF, SVG as text); JSON, HTML, an
empty body → `invalid`; 401/403/410 → `expired`; other failures → `unavailable`; no bound
identity → `absent`. Superseded reads are aborted, and an answer whose identity is no longer
current is discarded and its object URL released.

**Honest limit (unchanged):** Playwright's headless Chromium has no inline PDF viewer
(`navigator.pdfViewerEnabled === false`), so the app offers the authorized file — "Open invoice
PDF" — instead of a white box. Tests verify the **bytes** the viewer holds (two distinguishable
synthetic invoices), not rasterisation.

**Preserved fixture:** the original 1,783-byte single-page PDF is byte-identical; a second
distinguishable invoice (`invoicePdfB`, 1,581 bytes) was added for the adversarial cases.

## 4. AP hand-off persistence

- **Recorded before dispatch.** `runHandoff` writes the marker, then calls `prepare`.
- **A failed persistence operation refuses the transition.** A refused storage write means the
  document is **not** dispatched; the run returns it in `notDispatched` and the surface says so.
- **Pending identity is preserved.** `recordPendingHandoff` / `resolvePendingHandoff` operate on
  one document at a time; markers for other documents and other batches are never overwritten.
- **Ambiguity is not failure.** A lost answer stays `uncertain`; it is never offered as a retry.
  An explicit `{ready:false, queued:false}` answer plus a read that proves there is no AP record
  is `not_admitted`; every other `not_admitted` read must also clear the settle window.
- **Workspace switching** cannot transfer authority: the store is keyed per workspace and a late
  result is not reported to a surface whose workspace changed (`crossWorkspace`).

## 5. Classification

| Category | Verdict |
| --- | --- |
| Dependency-ready implementation completion (owned scope) | **PASS** — no dependency-ready Batch 2 source defect remains open in this lane |
| Fixture-backed functionality | **PASS** |
| Frontend financial safeguards | **PASS** (browser-side; backend atomicity is HOLD, D1) |
| Structural design conformance | **BLOCKED** — approved Batch 2 structural references (D3) unavailable in this session |
| Exact native pixel acceptance | **BLOCKED** — no owner-approved native PNG exists (D2); no comparison faked |
| Authenticated integration | **BLOCKED** — no authorised non-production staging (D5) |
| Mounted backend financial atomicity | **HOLD** — D1, and see the supplier-statement defect D9 |
| Independent acceptance | **NOT CLAIMED** |

## 6. External dependency register

| ID | Dependency | Blocks | Smallest unblocking action | Status |
| --- | --- | --- | --- | --- |
| **D1** | `backend/app/routers/goods_receipts.py:33-56` writes header and lines outside `record_goods_receipt` | Financial acceptance (HOLD) | Backend owner routes `POST /goods-receipts` through the atomic, idempotent function | open (unchanged) |
| **D2** | Owner-approved native PNGs (1440×900 @2×, 390×844 @2×) | Exact pixel acceptance | Export the approved native frames | open (unchanged) |
| **D3** | Approved Batch 2 structural references beyond 036/038/039/042 | Structural conformance | Publish the approved reference set with versions | open (unchanged) |
| **D4** | MD-07 narrow credit-creation composition | One mobile composition | Approve a narrow composition or rule it desktop-only | open (unchanged) |
| **D5** | Authenticated staging (MV-01) | Authenticated integration | Provide a non-production workspace | open (unchanged) |
| **D6** | Combined approval **fixture** identity (FreePi 1's harness) | A trustworthy combined approval capture | See §7 — exact contract below | open, contract published |
| **D7** | No per-attempt receipt status read (DEP-09) | Closing an unresolved attempt when the receipt is genuinely absent | A `GET` receipt-attempt status contract; until then the order stays held and the operator is told so | open (unchanged) |
| **D8** | No server-side document raster endpoint | Pixel proof of PDF rendering in a headless environment | A preview/thumbnail endpoint, or accept the byte-level verification | open (unchanged) |
| **D9** | **NEW — `VendorStatementService.get` calls `DashboardRepository.list_invoice_projection(org_id, vendor_id=...)`, but that method has no `vendor_id` parameter** (`backend/app/services/vendor/vendor_statement_service.py:36` vs `backend/app/repositories/ap/dashboard_repository.py:111-118`) → `TypeError` → HTTP 500 for `GET /vendors/{id}/statement` | Any real supplier statement read | Backend owner adds `vendor_id` (or filters the projection) | **open, backend lane** |

## 7. FreePi 1 — integration instructions for this successor

1. Integrate `f3f7ba9` (contract version unchanged; no shell, layout, token, permission or
   API-client file is touched).
2. **Adopt verbatim (additive):** `src/lib/previewIdentity.ts` (+ test),
   `src/lib/supplierLedger.ts` (+ test), `tests/e2e/document-preview.spec.ts`,
   `tests/e2e/po-receipt-replay.spec.ts`, `tests/e2e/po-receipt-integrity.spec.ts`,
   `tests/e2e/hermes-capture.spec.ts`, and the `invoicePdfB` / `INVOICE_PDF_B_IDENTITY` /
   `invoicePdfFor` additions in `visual-evidence/freepi2/harness/fixtures.mjs`.
3. **Merge, do not replace** (they also carry your changes): `src/lib/goodsReceipts.ts`,
   `src/lib/batchHandoff.ts`, `src/hooks/useDocumentPreview.ts`, `src/api/ap.ts`,
   `GoodsReceiptForm.tsx`, `PurchaseOrderDetailPage.tsx`, `GoodsReceiptsRegisterView.tsx`,
   `SupplierProfilePage.tsx`, `SupplierProfileSections.tsx`, `BatchIngestionView.tsx`,
   `BatchDiagnosticsView.tsx`.
4. **Fixtures must carry the identity a real receipt row carries.** `GET /ap/matching/receipts/{po}`
   selects `*`, so a stored receipt has `org_id` and `external_id`; reconciliation now requires
   them. Update any combined fixture/mock that returns receipts to echo `org_id` (the workspace)
   and `external_id` (the posted `external_id`). `po-receipt-integrity.spec.ts` and
   `po-receipt-replay.spec.ts` in this branch show the exact shape.
5. **D6 — combined approval fixture identity (coordination).** The production approval binding is
   **not** weakened. A combined approval fixture must satisfy the same contract the app enforces:

   | Field | Requirement |
   | --- | --- |
   | `document_id` | one stable id per fixture, used by every step of the combined capture |
   | `document_number` | the same invoice number the document record reports |
   | `vendor_name` | the same supplier name the document record reports |
   | `total_amount` / `currency` | equal to the document's extracted total and currency |
   | `workflow_id` / `step_id` / `step_number` | one workflow, one step, stable ids |
   | `approver_id` / `approver_group_id` | the acting user's id, or a group the user belongs to (never both null) |
   | `status` | a step state the approval binding treats as open for the acting user |

   Aligning the fixture to one invoice identity is the fix; the app check stays as it is.
6. Still open on FreePi 1's side (unchanged from pass 5): `InsightsStitch.tsx:439` sparse-summary
   crash.

## 8. Verification at `f3f7ba9`

| Gate | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit` (frontend) | exit 0, 0 errors |
| ESLint | `npx eslint .` (frontend) | exit 0, **0 errors, 41 warnings** (unchanged from pass 5) |
| Unit tests | `npm test` | **169/169** (was 133; +36 new) |
| Production build | `npm run build` | exit 0 |
| Affected Playwright | see below | **225/225** across 22 specs |
| Accessibility audit | `node visual-evidence/freepi2/batch2/a11y-audit.mjs 3100` | **30/30**, 0 h1 / unnamed / unlabelled / duplicate-id / small-target / overflow failures |
| Mobile overflow | `node visual-evidence/freepi2/batch2/mobile-overflow.mjs 3100` | 15 routes, **0 px** overflow |
| Robustness | `node visual-evidence/freepi2/batch2/robustness.mjs 3100` | **55/55**, **0 crashes** |
| RED evidence | `bash visual-evidence/freepi2/batch2/pass6-red-evidence.sh` | previous implementation accepts 5/5 defective receipt cases and discards another batch's hand-off marker |

Playwright specs run against the production build on `127.0.0.1:3100` (`PW_BASE_URL`):

| Spec | Result |
| --- | --- |
| `document-preview.spec.ts` | 14/14 (was 11) |
| `po-receipt-replay.spec.ts` | 19/19 (was 12) |
| `po-receipt-integrity.spec.ts` | 9/9 |
| `hermes-batch-diagnostics.spec.ts` | 17/17 |
| `hermes-capture.spec.ts` | 15/15 |
| `po-hub-freshness`, `po-hub-totals`, `vendor-credits`, `intake-review`, `upload-to-approval`, `hermes-history`, `workspace-isolation`, `mobile-shell`, `cross-route-journey`, `shell-consistency`, `payload-shape-resilience` | 109/109 |
| `ap-action-permissions`, `ap-route-views`, `approval-identity`, `local-safety`, `reconciliation-inbox`, `settings-states`, `shell-resilience`, `supplier-modal-focus`, `work-queue-stitch` | 41/41 |

Evidence files: `visual-evidence/freepi2/batch2/a11y-receipt-pass6.json`,
`pass6-red-evidence.sh`, and this handoff. Frame galleries from pass 5 (30 route + 17 interaction
+ 21 state, bound to `90e9128`) remain valid for every surface this pass did not restyle; the
changed surfaces are the labels on the GRN register KPIs and the supplier credits footer.

## 9. Batch 3 readiness — ordered implementation checklist

Not authorised, not started. One checklist for the whole next campaign.

| # | Scope | Approved reference | Existing implementation | Canonical dependencies | API dependency | Verification required |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Work Queue deep-links into supplier / PO / document lanes | B1 frames 01–06 | work-queue-stitch (FreePi 1) | shared shell, WorkQueue table, filter sheet | existing AP list endpoints | journey test per deep link; mobile filter parity |
| 2 | AP Overview + Exceptions (`/dashboard/ap`, `/ap/exceptions`) | B1 frames 07–12 | ap-route-views, apExceptionQueue | shell, tabs, table, filter bar | `/ap/invoices`, `/ap/exceptions` | exception triage to invoice review; permission gating |
| 3 | Approval workflow depth (multi-step, MFA, delegation) | B1 frames 13–18 | approval-identity, approvalBinding | dialog, step timeline, MFA input | approval step read/act | identity binding, malformed history, MFA |
| 4 | Payments + payment runs | B1 frames 19–24 | PaymentsStitch (FreePi 1) | tables, currency badge, drawer | payment queue, `paymentCurrency` | multi-currency totals, run creation idempotency |
| 5 | ERP Integrations + sync status | Freebuff lane | IntegrationsStitch | settings layout, status pills | integration read/sync | failure states, no simulated success |
| 6 | Reporting / Insights (aging, spend) | B1 frames 25–30 | AgingStitch, apReports | chart wrapper, date range, export | report endpoints | sparse-summary crash (`InsightsStitch.tsx:439`), currency honesty |
| 7 | Account, team, billing surfaces | B1 frames 31–35 | settings, billing | shell account menu, forms | org/member/billing endpoints | role gating, invite flow |
| 8 | Supplier directory, profile, credits (FreePi 2) | 036 / 038 | implemented + gated in pass 6 | canonical shell, `supplierLedger` | `GET /vendors`, `/vendors/{id}/statement` (**D9 blocks real reads**), credits endpoints | statement read once D9 is fixed; credits recovery |
| 9 | PO Hub / PO detail / receipts (FreePi 2) | 036 / 038 / 039 | implemented + gated in pass 6 | `goodsReceipts`, attempt store | receipts read (**D1**, **D7**) | backend atomicity once D1 lands |
| 10 | Document intake, processing, review, keying (FreePi 2) | 038 / 042 | implemented + gated in pass 6 | `previewIdentity`, `useDocumentPreview` | document intelligence, file read | preview identity (**D8** for raster) |
| 11 | Batch ingestion + diagnostics + AP hand-off (FreePi 2) | 042 | implemented + gated in pass 6 | `batchHandoff` | `prepare`, `/status` | storage refusal, marker preservation (done); real staging (D5) |
| 12 | Combined frontend integration | FreePi 1 owned | — | — | — | D6 fixture identity; one combined capture |

Genuine remaining dependencies for Batch 3: **D1, D2, D3, D4, D5, D6, D7, D8, D9** above.
Nothing in Batch 3 starts until Kevin has reviewed `f3f7ba9` and the Lead Architect authorises
the transition.
