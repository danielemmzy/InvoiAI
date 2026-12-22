# FreePi 2 — Batch 2 pass 4: completion candidate and finding disposition

**Issued by:** FreePi 2 · **For:** Lead Architect (ChatGPT), Kevin-Developer (independent review), FreePi 1 (combined integration)
**Date:** pass 4 · **Worktree:** `/tmp/freepi2` · **Branch:** `feat/batch2-supplier-procurement-docs`

| | |
| --- | --- |
| Implementation SHA | **`5ecebcb`** |
| Evidence publication SHA | **`674258e`** (source repo) · handoff repo tip (this document) |
| Remote branch | `origin/feat/batch2-supplier-procurement-docs` |
| Shared shell | FreePi 1 `feat/design-batch-1-canonical-shell` @ `8a01b14` — rail **230 px**, header **65 px**, measured on all 30 route frames |
| Owned scope | 17 screens / 15 routes · **30 route frames** (15 desktop + 15 mobile) · **17 interaction frames** · **15 state frames** |
| Gates at `5ecebcb` | `tsc` 0 · lint 0 errors / 41 warnings · `node --test` **132/132** · `next build` exit 0 · Playwright **176/176** (one clean run) · robustness **55/55, 0 crashes** · mobile overflow **0 px / 15 routes** · a11y **30/30** |

---

## 1. Finding disposition register

Nothing is claimed as accepted. Each row names what was changed and the lane that proves it.

| # | Finding (source) | Disposition | Proof |
| --- | --- | --- | --- |
| 1 | **Unsafe goods-receipt replay** reachable in `GoodsReceiptForm.tsx` (Kevin, combined review; previously around lines 256/321/480/503) | **Corrected, awaiting independent verification** | `src/lib/goodsReceipts.ts` `evaluateReceiptReplay`; `tests/e2e/po-receipt-replay.spec.ts` (8 cases counting POSTs); `po-receipt-integrity.spec.ts` settling case; 12 unit tests |
| 2 | An empty readback treated as proof of non-admission | **Corrected** | settle window (`RECEIPT_SETTLE_WINDOW_MS` = 60 s from dispatch, never reset by a read) + authoritative successful readback + identical stored payload |
| 3 | A receipt header without lines treated as success | **Corrected** | `assessCreatedReceipt`; replay lane case "a header without lines is unresolved" |
| 4 | Second identity minted from the PO hub | **Corrected** | `RecordGoodsReceiptModal` now resumes the stored attempt (`useReceiptAttempt`) |
| 5 | **Document-specific approval identity** contradiction (Apex/INV-1041/US$2,460 page vs West Coast Freight/INV-1072/US$6,120 confirmation) | **Corrected in the application, awaiting verification; the combined capture fixture is FreePi 1's to fix** | `src/lib/approvalBinding.ts`; `tests/e2e/approval-identity.spec.ts` (5 cases, foreign-invoice case asserts 0 decision mutations); 7 unit tests |
| 6 | **Durable AP hand-off recovery** (identity must be recorded before dispatch) | **Corrected in both batch surfaces** | `BatchIngestionView` + `BatchDiagnosticsView` write the workspace marker before the first `prepare`; new hold-the-request case in `hermes-batch-diagnostics.spec.ts` (17/17) |
| 7 | Malformed-response crashes — Document Intake `list_of_nulls`, Document History `wrong_types` | **Already corrected and verified (pass 2)** | robustness matrix 55/55, 0 crashes; `payload-shape-resilience.spec.ts` + `apiShape.test.ts` |
| 8 | A failed **receipt** read answered as "0 GRNs / 0% Verified / $0.00" in the Goods Receipt Register | **Corrected** (found while closing state frames) | `GoodsReceiptsRegisterView`: unreadable state + Retry, or labelled partial |
| 9 | Two upload drop zones exposed an unnamed file input (WCAG 4.1.2) | **Corrected** | `a11y-receipt.json`: 0 unnamed controls on 30 checks |
| 10 | **Goods-receipt financial HOLD** — `backend/app/routers/goods_receipts.py:33-56` writes header and lines outside `record_goods_receipt` | **Open — genuine external dependency (backend ownership)** | Not claimed. Frontend replay safety is a client property and asserts nothing about backend atomicity |
| 11 | MD-07: narrow supplier profile has no credit-creation action | **Open — product decision** | `MISSING_DESIGN_REGISTER.md` |
| 12 | Batch 2 structural references (B2-DESIGN-02/03) | **Open — external design authority** | Structural acceptance BLOCKED for affected frames |
| 13 | Owner-approved native PNGs for exact pixel acceptance | **Open — external design authority** | Exact pixel acceptance BLOCKED (see §6) |
| 14 | Authenticated staging (MV-01) | **Open — environment** | Every check here is fixture-backed and labelled |

Previously verified work preserved in this candidate, with the regression lanes still green:
canonical `DashboardShell` adoption (30/30 frames), supplier directory/profile/credits, PO hub and
detail, receipt evidence, document intake/history/workbench, GL coding, exceptions, AP approval, the
Upload-to-Approval journey lane, and the durable receipt-attempt store.

---

## 2. What actually changed in pass 4

1. **One replay gate, used by both layouts.** A live attempt is replayable only when (a) its
   readback succeeded and reported it absent, (b) it has settled (60 s from dispatch), and (c) the
   body equals the stored one. Replays re-send the stored payload verbatim. A late answer is fenced
   by the workspace captured at dispatch; a missing workspace or a refused storage write refuses
   dispatch *before* anything is recorded.
2. **Approval steps are bound to the document on screen** before they can be decided: document id
   (mandatory), invoice number and figures when both sides state them (currency exact, amount within
   one cent, supplier by normalised name). Unbound steps are listed as blocked, cannot be approved,
   rejected or claimed, and the mutation re-checks the binding at the call site.
3. **Hand-off identity is written before dispatch** in both batch consoles; only an authoritative
   read releases it.
4. **Register false zero closed** in the goods-receipt register (unreadable, or explicitly partial).
5. **Accessibility:** 30 checks clean on the production build (one visible `h1` per surface, no
   unnamed control, no unlabelled field, no duplicate id, no undersized target under 2.5.8 with its
   inline/spacing exceptions, no overflow, first `Tab` on a control).

---

## 3. Completed page-specific implementation inventory

"Implemented" means: the approved composition is rendered on its own route, in the canonical shell,
with loading / empty / error / permission states, and photographed at both viewports. It does **not**
mean pixel-accepted (see §6).

| # | Surface | Route | Desktop | Mobile | States exercised |
| --- | --- | --- | --- | --- | --- |
| 1 | Supplier Directory | `/dashboard/vendors` | ✔ | ✔ | loading · list · empty · unreadable · search · filter · pagination · add-supplier modal · blocked drawer · statement drawer |
| 2 | Supplier Profile | `/dashboard/vendors/[id]` | ✔ | ✔ | overview · invoices · POs · receipts · credits · documents · activity · not-found · denied |
| 3 | Statement reconciliation | `?state=statement` | ✔ | ✔ | statements · discrepancies · read-only · unreadable |
| 4 | Add Supplier | `?state=add-supplier` | ✔ | ✔ | pristine · validation · submitting · failure · duplicate |
| 5 | Supplier credits | profile + dialogs | ✔ | ✔ | list · create · apply · cancel · events drawer · ineligible · pending |
| 6 | Purchase Order Hub | `/dashboard/purchase-orders` | ✔ | ✔ | loading · register · filters · search · metrics · unreadable · pagination · currency-separated totals · coverage disclosure |
| 7 | Purchase Order Detail | `/dashboard/purchase-orders/[id]` | ✔ | ✔ | populated · part-received · closed · no-receipts · denied · unreadable · audit dialog · unresolved-attempt banner · confirmed banner |
| 8 | Goods Receipt Register | `?view=receipts` | ✔ | ✔ | loading · register · filters · voided · empty · unreadable · partial |
| 9 | Receipt evidence | `?evidence=<id>` | ✔ | ✔ | confirmed · voided · empty · unreadable · unresolved |
| 10 | Record Goods Receipt | dialog | ✔ | ✔ | form · validation · submitting · failure · held/unresolved · resumed replay · storage refused |
| 11 | Document Intake Hub | `/dashboard/upload` | ✔ | ✔ | loading · upload · drag/drop · validation · limits-unavailable · denied |
| 12 | Document History | `/dashboard/history` | ✔ | ✔ | loading · register · filters · pagination · empty · unreadable |
| 13 | Batch upload | `/dashboard/upload/batch` | ✔ | ✔ | selection · per-file progress · partial success · failure categories · cancel |
| 14 | Batch diagnostics | `/dashboard/upload/batch/diagnostics` | ✔ | ✔ | accepted · failed · duplicate · retry · resolved · unresolved hand-off |
| 15 | Intake exceptions | `/dashboard/upload/exceptions` | ✔ | ✔ | loading · list · empty · unreadable |
| 16 | Document workbench | `/dashboard/document/[id]` | ✔ | ✔ | preview · extracted fields · review states · unreadable |
| 17 | Manual keying | `/dashboard/document/[id]/manual` | ✔ | ✔ | extraction · editable fields · save · error |
| 18 | AP processing (document-specific) | `/dashboard/document/[id]/ap-processing` | ✔ | ✔ | stage bar · matching · exceptions · GL coding · approval history · approval preparation/confirmation · blocked-identity state · submitted/awaiting/approved/rejected |

Counts: **17 screens · 15 distinct routes · 18 documented surfaces** (statement + add-supplier are
URL states of the directory), **30 normal-state frames · 17 interaction frames · 15 state frames**,
**30 dialogs/drawers implemented, 17 photographed as interaction evidence**, 1 recorded composition
gap (MD-07, narrow credit creation).

---

## 4. Regression receipts (all re-run at `5ecebcb`, production build)

| Suite | Result | Notes |
| --- | --- | --- |
| `npx tsc --noEmit` | **0 errors** | |
| `npm run lint` | **0 errors**, 41 warnings | all pre-existing (`<img>` LCP advisories, hook-deps in FreePi 1 settings surfaces) |
| `npm test` (`node --test`) | **132/132** | +19 in this pass: replay gate, created-receipt assessment, approval binding |
| `rm -rf .next && npm run build` | **exit 0** | 44 routes |
| Playwright main lane (`PW_BASE_URL`, `--workers=1`, `--trace=off`) | **176/176** | +14: receipt replay (8), approval identity (5), hand-off before dispatch (1) |
| Robustness matrix (11 owned routes × 5 malformed shapes, authenticated) | **55/55, 0 crashes** | 45 unreadable, 10 honest neutral (batch consoles' "no batch selected") |
| Mobile overflow sweep | **0 px** on 15 owned routes | |
| A11y / responsive audit | **30/30 clean** | see §2.5 |
| Upload-to-Approval journey lane | **6/6** | upload → review → correction → match → GL coding → submit → approval queue, plus refusals |
| Shell consistency (part of the main lane) | **19/19** | one shell on every route |
| Workspace isolation | **pass** | a held second page never crosses a workspace switch |
| Hermes lane, separate config on its own server (`playwright.hermes.config.ts`, production build) | **37/37** | `hermes-capture`, `hermes-history`, `hermes-batch-diagnostics`; 0 retries |

Every failure, skip and warning is accounted for: **0 skipped, 0 retried, 0 quarantined**. No
assertion was weakened to obtain this result; two existing receipt assertions were *changed* because
the safety contract changed (an empty readback no longer unlocks a replay) and both now assert the
stronger property and the mutation count.

---

## 5. The twelve permanent evidence categories

| # | Category | Where |
| --- | --- | --- |
| 1 | Skills read and applied | `ui-ux-pro-max`, `design-system`, `ui-styling`, `emil-design-eng`, `ponytail` (+`ponytail-review`), `karpathy-guidelines`, `break-ui`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `receiving-code-review`, `scroll-craft` (scrolling/performance guidance only — no cinematic motion added), `animate`/`animation-performance`/`review-animations` consulted and **rejected** for this pass (no discretionary motion added to financial surfaces) |
| 2 | Shared components and tokens reused | `components/stitch/DashboardShell`, `PageHeading`, `stitch.css` tokens, `sp-*` procurement classes, shared dialogs/drawers, `apiShape` guards. No second shell, no page-local token set, no competing global CSS |
| 3 | State management | TanStack Query for server state; URL state for views/filters (`?view=`, `?evidence=`, `?approvalStep=`); `useSyncExternalStore` over `receiptAttemptStore`; workspace-scoped keys |
| 4 | API and asynchronous behaviour | Dispatch-time workspace snapshots, late-response fencing, cancellation, bounded polling that stops at terminal states, no overlapping requests, no blind replay of uncertain financial mutations |
| 5 | Error handling and recovery | Unreadable ≠ empty everywhere in scope; explicit unavailable/partial states; recoverable input preserved (receipt quantities, drawn-up revision); honest recovery copy |
| 6 | Accessibility and responsive verification | `batch2/a11y-receipt.json` (30 checks) + 15 mobile frames + 0 px overflow |
| 7 | Performance observations | No measured LCP/INP/CLS this pass; previous measurements (CLS 0.035–0.099 on FreePi 1 surfaces) unchanged. Not claimed as re-measured |
| 8 | Financial and security safeguards | Replay gate, created-receipt assessment, approval binding, hand-off identity, permission gates (`finance:manage`), workspace isolation, no currency mixing, no invented eligibility |
| 9 | Visual references and screenshots | §7 frame tables (62 files) + `design-authority-batch-1/` wireframes |
| 10 | Functional and regression results | §4 |
| 11 | Exact branch and candidate SHA | `feat/batch2-supplier-procurement-docs` @ **`5ecebcb`** (evidence `674258e`) |
| 12 | Remaining dependencies and unverified behaviour | §8 |

---

## 6. Visual and pixel status — stated plainly

| Category | Verdict |
| --- | --- |
| Implementation completion (owned scope) | **PASS** for the 18 documented surfaces |
| Structural design conformance | **BLOCKED** for the surfaces whose approved structural reference (B2-DESIGN-02/03, Batch 1 PDFs beyond pages 036/038/039/042) is not available in this session. The implemented compositions follow the recovered Batch 1 structural references |
| Exact native pixel acceptance | **BLOCKED — no owner-approved native export exists** for this release. The Batch 1 authority is copy-less structural wireframes, which fix structure but cannot be pixel-matched |
| Fixture-backed functional verification | **PASS** |
| Authenticated integration | **BLOCKED** — no authorized non-production staging/credentials in this session |
| Financial integrity | **HOLD** on the goods-receipt write path (backend, §8 D1). Frontend guards are PASS |
| Source-stable handoff readiness | **PASS** — clean tree at `5ecebcb`, rebindable evidence |
| Combined frontend integration | **PENDING FreePi 1** — this candidate is not integrated |
| Independent acceptance | **NOT CLAIMED** — Kevin / Lead Architect |

No resizing, cropping, masking, alignment or tolerance tricks are used anywhere; there is simply no
approved native PNG to compare against, so the comparison is not performed rather than faked.


---

## 7. Individual frame index (handoff repo paths)
## Route frames (30)

| # | frame | state | file |
| --- | --- | --- | --- |
| 1 | desktop-suppliers-directory | h1: Suppliers Directory | [png](batch2/after-canonical-shell/desktop/suppliers-directory.png) |
| 2 | desktop-supplier-profile | h1: Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/desktop/supplier-profile.png) |
| 3 | desktop-supplier-statement-reconciliation | h1: Suppliers Directory | [png](batch2/after-canonical-shell/desktop/supplier-statement-reconciliation.png) |
| 4 | desktop-add-supplier-modal | h1: Suppliers Directory | [png](batch2/after-canonical-shell/desktop/add-supplier-modal.png) |
| 5 | desktop-po-hub | h1: Purchase Orders & Receipts Evidence | [png](batch2/after-canonical-shell/desktop/po-hub.png) |
| 6 | desktop-po-detail | h1: Purchase order detail | [png](batch2/after-canonical-shell/desktop/po-detail.png) |
| 7 | desktop-goods-receipt-register | h1: Goods Receipts Register (GRNs) | [png](batch2/after-canonical-shell/desktop/goods-receipt-register.png) |
| 8 | desktop-document-intake | h1: Invoice Intake Hub | [png](batch2/after-canonical-shell/desktop/document-intake.png) |
| 9 | desktop-documents-history | h1: Invoice History | [png](batch2/after-canonical-shell/desktop/documents-history.png) |
| 10 | desktop-batch-upload | h1: Active Batch Upload & OCR Ingestion | [png](batch2/after-canonical-shell/desktop/batch-upload.png) |
| 11 | desktop-batch-diagnostics | h1: Batch Intake Telemetry & Parser Diagnostics | [png](batch2/after-canonical-shell/desktop/batch-diagnostics.png) |
| 12 | desktop-intake-exceptions | h1: Invoice Intake — Ingestion Quarantine & Dead-Letter Queue | [png](batch2/after-canonical-shell/desktop/intake-exceptions.png) |
| 13 | desktop-document-workbench | h1: Document Intelligence Workbench | [png](batch2/after-canonical-shell/desktop/document-workbench.png) |
| 14 | desktop-document-manual-keying | h1: Manual Key-From-Image Extraction Workbench | [png](batch2/after-canonical-shell/desktop/document-manual-keying.png) |
| 15 | desktop-document-ap-processing | h1: Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/desktop/document-ap-processing.png) |
| 16 | mobile-mobile-suppliers-directory | h1: Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-suppliers-directory.png) |
| 17 | mobile-mobile-supplier-profile | h1: Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/mobile/mobile-supplier-profile.png) |
| 18 | mobile-mobile-supplier-statement-reconciliation | h1: Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-supplier-statement-reconciliation.png) |
| 19 | mobile-mobile-add-supplier-modal | h1: Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-add-supplier-modal.png) |
| 20 | mobile-mobile-po-hub | h1: Purchase Orders & Receipts Evidence | [png](batch2/after-canonical-shell/mobile/mobile-po-hub.png) |
| 21 | mobile-mobile-po-detail | h1: Purchase order detail | [png](batch2/after-canonical-shell/mobile/mobile-po-detail.png) |
| 22 | mobile-mobile-goods-receipt-register | h1: Goods Receipts Register (GRNs) | [png](batch2/after-canonical-shell/mobile/mobile-goods-receipt-register.png) |
| 23 | mobile-mobile-document-intake | h1: Invoice Upload & Intake | [png](batch2/after-canonical-shell/mobile/mobile-document-intake.png) |
| 24 | mobile-mobile-documents-history | h1: Invoice History | [png](batch2/after-canonical-shell/mobile/mobile-documents-history.png) |
| 25 | mobile-mobile-batch-upload | h1: Active Batch Upload & OCR Ingestion | [png](batch2/after-canonical-shell/mobile/mobile-batch-upload.png) |
| 26 | mobile-mobile-batch-diagnostics | h1: Batch Intake Telemetry & Parser Diagnostics | [png](batch2/after-canonical-shell/mobile/mobile-batch-diagnostics.png) |
| 27 | mobile-mobile-intake-exceptions | h1: Invoice Intake — Ingestion Quarantine & Dead-Letter Queue | [png](batch2/after-canonical-shell/mobile/mobile-intake-exceptions.png) |
| 28 | mobile-mobile-document-workbench | h1: doc-1 capture review | [png](batch2/after-canonical-shell/mobile/mobile-document-workbench.png) |
| 29 | mobile-mobile-document-manual-keying | h1: Manual Key-From-Image Extraction Workbench | [png](batch2/after-canonical-shell/mobile/mobile-document-manual-keying.png) |
| 30 | mobile-mobile-document-ap-processing | h1: Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/mobile/mobile-document-ap-processing.png) |

## Interaction frames (17)

| # | frame | verified open | file |
| --- | --- | --- | --- |
| 1 | desktop-supplier-inspection-panel | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/supplier-inspection-panel.png) |
| 2 | mobile-supplier-inspection-panel | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/supplier-inspection-panel.png) |
| 3 | desktop-blocked-vendor-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/blocked-vendor-drawer.png) |
| 4 | mobile-blocked-vendor-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/blocked-vendor-drawer.png) |
| 5 | desktop-document-request-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/document-request-drawer.png) |
| 6 | mobile-document-request-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/document-request-drawer.png) |
| 7 | desktop-credit-create-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/credit-create-dialog.png) |
| 8 | desktop-credit-apply-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/credit-apply-dialog.png) |
| 9 | mobile-credit-apply-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/credit-apply-dialog.png) |
| 10 | desktop-credit-cancel-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/credit-cancel-dialog.png) |
| 11 | mobile-credit-cancel-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/credit-cancel-dialog.png) |
| 12 | desktop-credit-events-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/credit-events-drawer.png) |
| 13 | mobile-credit-events-drawer | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/credit-events-drawer.png) |
| 14 | desktop-record-goods-receipt-modal | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/record-goods-receipt-modal.png) |
| 15 | mobile-record-goods-receipt-modal | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/record-goods-receipt-modal.png) |
| 16 | desktop-po-audit-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/desktop/po-audit-dialog.png) |
| 17 | mobile-po-audit-dialog | True (True) | [png](batch2/after-canonical-shell/dialogs/mobile/po-audit-dialog.png) |

## State frames (15)

| # | frame | confirmed | normal state leaked | file |
| --- | --- | --- | --- | --- |
| 1 | desktop-supplier-directory-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/supplier-directory-unreadable.png) |
| 2 | mobile-supplier-directory-unreadable | True | False | [png](batch2/after-canonical-shell/states/mobile/supplier-directory-unreadable.png) |
| 3 | desktop-po-hub-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/po-hub-unreadable.png) |
| 4 | mobile-po-hub-unreadable | True | False | [png](batch2/after-canonical-shell/states/mobile/po-hub-unreadable.png) |
| 5 | desktop-goods-receipt-register-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/goods-receipt-register-unreadable.png) |
| 6 | mobile-goods-receipt-register-unreadable | True | False | [png](batch2/after-canonical-shell/states/mobile/goods-receipt-register-unreadable.png) |
| 7 | desktop-po-detail-permission-denied | True | False | [png](batch2/after-canonical-shell/states/desktop/po-detail-permission-denied.png) |
| 8 | mobile-po-detail-permission-denied | True | False | [png](batch2/after-canonical-shell/states/mobile/po-detail-permission-denied.png) |
| 9 | desktop-po-detail-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/po-detail-unreadable.png) |
| 10 | desktop-supplier-profile-not-found | True | False | [png](batch2/after-canonical-shell/states/desktop/supplier-profile-not-found.png) |
| 11 | desktop-supplier-profile-denied | True | False | [png](batch2/after-canonical-shell/states/desktop/supplier-profile-denied.png) |
| 12 | desktop-documents-history-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/documents-history-unreadable.png) |
| 13 | desktop-document-intake-plan-limits-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/document-intake-plan-limits-unreadable.png) |
| 14 | desktop-document-ap-processing-status-unreadable | True | False | [png](batch2/after-canonical-shell/states/desktop/document-ap-processing-status-unreadable.png) |
| 15 | desktop-goods-receipt-submission-failed | True | False | [png](batch2/after-canonical-shell/states/desktop/goods-receipt-submission-failed.png) |
---

## 8. Remaining genuine external dependencies, and the smallest unblocking action

| ID | Dependency | Blocks | Smallest Product Owner / owner action |
| --- | --- | --- | --- |
| **D1** | Goods-receipt atomic contract — `backend/app/routers/goods_receipts.py:33-56` inserts header and lines separately instead of calling `record_goods_receipt` | Financial acceptance of receiving (HOLD) | Backend owner (or a written ruling from the Lead Architect) confirms the mounted route invokes the atomic, idempotent contract; then the HOLD can be lifted |
| **D2** | Owner-approved native PNGs (1440×900 @2× desktop, 390×844 @2× mobile) for every owned route and state | Exact pixel acceptance | Export the approved native frames from the approved design source |
| **D3** | Approved structural references for Batch 2 pages beyond 036/038/039/042 | Structural conformance claims | Publish the approved Batch 2 PDF/Stitch set (with versions and hashes) |
| **D4** | MD-07 decision: narrow supplier-profile credit-creation composition | One mobile composition | Approve a narrow composition, or rule that credit creation stays desktop-only |
| **D5** | Authenticated staging (MV-01) | Authenticated integration evidence | Provide a non-production workspace and credentials |
| **D6** | Combined approval **fixture** identity (FreePi 1's capture harness produced the INV-1072 confirmation under an INV-1041 heading) | A trustworthy combined approval capture | FreePi 1 aligns the harness fixture with a single invoice identity; the application-level binding is already fixed here |

---

## 9. FreePi 1 — integration instructions

1. Integrate `5ecebcb` (implementation) — the evidence commit `0f2fcca`/`674258e` only touches
   documentation and manifests.
2. Files that are **additive** and safe to adopt verbatim: `src/lib/approvalBinding.ts`,
   `src/lib/approvalBinding.test.ts`, `src/lib/goodsReceipts.ts` (new exports), the new lanes
   `tests/e2e/po-receipt-replay.spec.ts` and `tests/e2e/approval-identity.spec.ts`.
3. Files that must be **merged, not replaced**, because they also carry your changes:
   `src/app/dashboard/document/[id]/ap-processing/page.tsx`, `src/components/documents/BatchDiagnosticsView.tsx`,
   `src/components/documents/BatchIngestionView.tsx`, `src/components/documents/InvoiceIntakeHub.tsx`,
   `visual-evidence/freepi2/harness/fixtures.mjs` (the `failPaths` `ReferenceError` fix is mine — please
   keep it; the harness previously threw `f is not defined` the first time any lane injected a failure).
4. No shell, layout, token, provider, permission or API-client file is modified by this pass.
5. Known shared-boundary item still open on your side: `InsightsStitch.tsx:439` sparse-summary crash.
6. Please align the combined approval **fixture** with one invoice identity (D6) before recapturing
   the approval confirmation.
