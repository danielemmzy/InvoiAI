# FreePi 2 — Batch 2 pass 5: corrected completion candidate and disposition

**Issued by:** FreePi 2 · **For:** Lead Architect (ChatGPT), Kevin-Developer (independent review), FreePi 1 (combined integration)
**Supersedes:** `BATCH2_PASS4_HANDOFF.md` (kept for history)

| | |
| --- | --- |
| Implementation SHA | **`90e9128`** |
| Evidence publication SHA | **`88147b2`** (source repo) · handoff repo tip (this document) |
| Branch | `feat/batch2-supplier-procurement-docs` (`origin` = same) |
| Worktree | `/tmp/freepi2` (clean at `90e9128`) |
| Shared shell | FreePi 1 `8a01b14` — rail 230 px, header 65 px, canonical on 30/30 route frames, legacy 0 |
| Frames | 30 normal route + 17 interaction + **21 state** = 68, all bound to `90e9128` |
| Gates | `tsc` 0 · lint 0 errors/41 warnings · `node --test` **133/133** · build exit 0 · main Playwright **191/191** · Hermes **37/37** · robustness **55/55, 0 crashes** · mobile overflow **0 px/15** · a11y **30/30** |

---

## 1. Kevin's findings — disposition

| # | Finding | Disposition | Proof |
| --- | --- | --- | --- |
| 1 | **Receipt replay still unsafe**: the gate permitted a replay after 60 s, a successful absent readback and an identical payload | **CORRECTED** — time and absence no longer authorise anything; the gate takes no clock and no readback | `evaluateReceiptReplay` (input is `{ attempt }` only); `goodsReceipts.test.ts` refuses every age; `po-receipt-replay.spec.ts` 13 cases |
| 2 | A 2xx answer / receipt id treated as creation | **CORRECTED** — success requires a readback of the complete receipt (id + lines + quantities covering the submission) | `assessCreatedReceipt`, `readBackReceipt`, form `reconcile`, PO-detail `reconcileAttempt` |
| 3 | A replacement identity could bypass an unresolved attempt | **CORRECTED** — `recordReceiptAttempt` returns `conflict` and the write is refused | `receiptAttemptStore.test.ts` conflict cases |
| 4 | **Mobile invoice review showed empty JSON instead of the invoice** | **CORRECTED** at both causes: the fixture served `[]` for the file URL, and the app rendered any answer | synthetic invoice PDF in the harness; `useDocumentPreview` validates by magic bytes; `document-preview.spec.ts` (11) |
| 5 | **Mobile manual keying** same defect | **CORRECTED** — same canonical hook, no duplicated loading logic | same lane, mobile manual keying cases |
| 6 | Previously accepted: screenshots, accessibility, approval binding, AP hand-off, register false-zero, drop-zone labels, `fixtures.mjs` `failPaths` fix | **PRESERVED and re-verified** | all gates above re-run at `90e9128` |

No finding is marked accepted: independent acceptance belongs to Kevin and the Lead Architect.

---

## 2. Receipt safety contract, as implemented

**Authorised:** a first receipt on a purchase order that carries no unresolved attempt.
**Not authorised by anything else:** no timeout, no empty readback, no identical payload,
no repeated click, no reload, no reopening, no workspace switch.

1. The attempt is written to the workspace-scoped store **before** the mutation; a refused
   write refuses the dispatch (`unavailable`), and a *different* identity for the same
   order is refused (`conflict`).
2. The mutation is dispatched once. Any answer that is not an authoritative refusal leaves
   the attempt unresolved — including a 5xx, a timeout and a 2xx whose receipt cannot be
   read back completely.
3. The only supported next step is a **read** of this purchase order's receipts. It is
   offered as "Check receipt status" on the PO detail header action, in the page banner,
   in the form footer and in the mobile composition — the same gate on every surface.
4. Resolution happens only on evidence: the stored receipt, with its lines, covering the
   quantities this attempt submitted. A header without lines stays unresolved and says so.
5. Late answers are fenced by a dispatch-time workspace snapshot and by workspace-scoped
   store keys; another workspace's attempt is never adopted.
6. An unresolved attempt closes that order to further receipts until the workspace
   resolves it. That is deliberate, and it is the honest state of an unknown financial
   write. A per-attempt receipt status read (DEP-09) is the contract that would let an
   operator close it without a stored receipt.

## 3. Source preview contract, as implemented

One hook (`useDocumentPreview`) is used by the invoice review (desktop canvas and mobile
sheet) and by manual keying. It fetches the signed URL, decides by magic bytes
(`%PDF-`, JPEG/PNG/RIFF, SVG as text) what arrived, and hands the viewer a blob URL it
owns. JSON, HTML, an empty body → `invalid`; 401/403/410 → `expired`; other failures →
`unavailable`; no URL → `absent`. Nothing that is not a document reaches the viewer.

The synthetic PDF is a real 1,783-byte, single-page PDF with uncompressed text, matching
the fixture invoice (Apex Industrial Supply Co. / INV-2025-8841 / 2026-10-12 / due
2026-11-11 / USD 18,450.00 / three lines). The lane decodes the bytes the viewer receives
and asserts that identity.

**Honest limit.** Playwright's headless Chromium has no inline PDF viewer, so an embedded
PDF screenshots blank there. The app detects that (`navigator.pdfViewerEnabled === false`)
and offers the authorized file — "Open invoice PDF" — instead of a white box, which is
what the captured frames show. Browsers with a viewer render the same blob inline. No
claim is made that this environment rasterises a PDF.

---

## 4. Classification

| Category | Verdict |
| --- | --- |
| Dependency-ready implementation completion (owned scope) | **PASS** — no dependency-ready Batch 2 task remains |
| Structural design conformance | **BLOCKED** — approved Batch 2 structural references (B2-DESIGN-02/03) beyond 036/038/039/042 are not available in this session |
| Exact native pixel acceptance | **BLOCKED** — no owner-approved native PNG exists for this release; no comparison is faked |
| Fixture-backed functionality | **PASS** |
| Authenticated integration | **BLOCKED** — no authorised non-production staging in this session |
| Financial integrity (frontend guards) | **PASS** |
| Financial integrity (backend receipt atomicity) | **HOLD** — see D1 |
| Source-stable handoff readiness | **PASS** — clean tree at `90e9128`, evidence rebound to it |
| Combined integration | **PENDING FreePi 1** |
| Independent acceptance | **NOT CLAIMED** |

## 5. External dependencies and the smallest unblocking action

| ID | Dependency | Blocks | Smallest action |
| --- | --- | --- | --- |
| **D1** | `backend/app/routers/goods_receipts.py:33-56` writes header and lines outside `record_goods_receipt` | Financial acceptance (HOLD) | Backend owner confirms the mounted route calls the atomic, idempotent contract |
| **D2** | Owner-approved native PNGs (1440×900 @2×, 390×844 @2×) | Exact pixel acceptance | Export the approved native frames |
| **D3** | Approved Batch 2 structural references beyond 036/038/039/042 | Structural conformance | Publish the approved Batch 2 reference set with versions |
| **D4** | MD-07 narrow credit-creation composition | One mobile composition | Approve a narrow composition or rule it desktop-only |
| **D5** | Authenticated staging (MV-01) | Authenticated integration | Provide a non-production workspace |
| **D6** | Combined approval **fixture** identity (FreePi 1's harness) | A trustworthy combined approval capture | FreePi 1 aligns the fixture to one invoice identity |
| **D7** | No per-attempt receipt status read (DEP-09) | Closing an unresolved attempt when the receipt is genuinely absent | A `GET` receipt-attempt status contract; until then the order stays held and the operator is told so |
| **D8** | No server-side document raster endpoint | Pixel proof of PDF rendering in a headless environment | A preview/thumbnail endpoint, or accept the byte-level verification above |

## 6. FreePi 1 — integration instructions for this successor

1. Integrate `90e9128`; `88147b2` is documentation only.
2. **Adopt verbatim (additive):** `src/hooks/useDocumentPreview.ts`,
   `src/lib/approvalBinding.ts` (+ test), the new exports in `src/lib/goodsReceipts.ts`,
   `tests/e2e/po-receipt-replay.spec.ts`, `tests/e2e/approval-identity.spec.ts`,
   `tests/e2e/document-preview.spec.ts`, and the `invoicePdf` / `INVOICE_PDF_IDENTITY` /
   `receipt-uncertain` additions in `visual-evidence/freepi2/harness/fixtures.mjs`.
3. **Merge, do not replace** (they also carry your changes): `GoodsReceiptForm.tsx`,
   `PurchaseOrderDetailPage.tsx`, `PurchaseOrderMobile.tsx`, `RecordGoodsReceiptModal.tsx`,
   `GoodsReceiptsRegisterView.tsx`, `DocumentWorkbench.tsx`, `ManualKeyingWorkbench.tsx`,
   `InvoiceIntakeHub.tsx`, `BatchIngestionView.tsx`, `BatchDiagnosticsView.tsx`,
   `src/lib/receiptAttemptStore.ts`, `document/[id]/ap-processing/page.tsx`.
4. Keep the harness `failPaths` `ReferenceError` fix and the `invoicePdf` export — the
   harness previously answered `[]` for every document preview, which is what made the
   combined capture show JSON.
5. No shell, layout, token, provider, permission or API-client file is touched by this pass.
6. Still open on your side: `InsightsStitch.tsx:439` sparse-summary crash; D6 fixture
   identity.

## 7. Batch 3 readiness (inventory only — nothing implemented)

Not authorised, not started. What the next campaign will need:

| Area | Ready | Note |
| --- | --- | --- |
| Supplier / PO / receipt / intake families | yes | implemented, gated and evidenced here |
| Shared shell and tokens | yes | FreePi 1 owns; adopted at `8a01b14` |
| Financial contracts | partially | D1 (receipt atomicity), D7 (attempt status), DEP-01..08 open |
| Design authority | no | D2/D3 missing; D4 open |
| Authenticated environment | no | D5 |
| Approval workflow depth | yes | document binding, MFA and permissions preserved |


## Appendix — individual frame index (handoff repo paths, all bound to the candidate SHA)

### Normal route frames (30)

| # | frame | heading | file |
| --- | --- | --- | --- |
| 1 | desktop-suppliers-directory | Suppliers Directory | [png](batch2/after-canonical-shell/desktop/suppliers-directory.png) |
| 2 | desktop-supplier-profile | Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/desktop/supplier-profile.png) |
| 3 | desktop-supplier-statement-reconciliation | Suppliers Directory | [png](batch2/after-canonical-shell/desktop/supplier-statement-reconciliation.png) |
| 4 | desktop-add-supplier-modal | Suppliers Directory | [png](batch2/after-canonical-shell/desktop/add-supplier-modal.png) |
| 5 | desktop-po-hub | Purchase Orders & Receipts Evidence | [png](batch2/after-canonical-shell/desktop/po-hub.png) |
| 6 | desktop-po-detail | Purchase order detail | [png](batch2/after-canonical-shell/desktop/po-detail.png) |
| 7 | desktop-goods-receipt-register | Goods Receipts Register (GRNs) | [png](batch2/after-canonical-shell/desktop/goods-receipt-register.png) |
| 8 | desktop-document-intake | Invoice Intake Hub | [png](batch2/after-canonical-shell/desktop/document-intake.png) |
| 9 | desktop-documents-history | Invoice History | [png](batch2/after-canonical-shell/desktop/documents-history.png) |
| 10 | desktop-batch-upload | Active Batch Upload & OCR Ingestion | [png](batch2/after-canonical-shell/desktop/batch-upload.png) |
| 11 | desktop-batch-diagnostics | Batch Intake Telemetry & Parser Diagnostics | [png](batch2/after-canonical-shell/desktop/batch-diagnostics.png) |
| 12 | desktop-intake-exceptions | Invoice Intake — Ingestion Quarantine & Dead-Letter Queue | [png](batch2/after-canonical-shell/desktop/intake-exceptions.png) |
| 13 | desktop-document-workbench | Document Intelligence Workbench | [png](batch2/after-canonical-shell/desktop/document-workbench.png) |
| 14 | desktop-document-manual-keying | Manual Key-From-Image Extraction Workbench | [png](batch2/after-canonical-shell/desktop/document-manual-keying.png) |
| 15 | desktop-document-ap-processing | Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/desktop/document-ap-processing.png) |
| 16 | mobile-mobile-suppliers-directory | Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-suppliers-directory.png) |
| 17 | mobile-mobile-supplier-profile | Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/mobile/mobile-supplier-profile.png) |
| 18 | mobile-mobile-supplier-statement-reconciliation | Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-supplier-statement-reconciliation.png) |
| 19 | mobile-mobile-add-supplier-modal | Suppliers Directory | [png](batch2/after-canonical-shell/mobile/mobile-add-supplier-modal.png) |
| 20 | mobile-mobile-po-hub | Purchase Orders & Receipts Evidence | [png](batch2/after-canonical-shell/mobile/mobile-po-hub.png) |
| 21 | mobile-mobile-po-detail | Purchase order detail | [png](batch2/after-canonical-shell/mobile/mobile-po-detail.png) |
| 22 | mobile-mobile-goods-receipt-register | Goods Receipts Register (GRNs) | [png](batch2/after-canonical-shell/mobile/mobile-goods-receipt-register.png) |
| 23 | mobile-mobile-document-intake | Invoice Upload & Intake | [png](batch2/after-canonical-shell/mobile/mobile-document-intake.png) |
| 24 | mobile-mobile-documents-history | Invoice History | [png](batch2/after-canonical-shell/mobile/mobile-documents-history.png) |
| 25 | mobile-mobile-batch-upload | Active Batch Upload & OCR Ingestion | [png](batch2/after-canonical-shell/mobile/mobile-batch-upload.png) |
| 26 | mobile-mobile-batch-diagnostics | Batch Intake Telemetry & Parser Diagnostics | [png](batch2/after-canonical-shell/mobile/mobile-batch-diagnostics.png) |
| 27 | mobile-mobile-intake-exceptions | Invoice Intake — Ingestion Quarantine & Dead-Letter Queue | [png](batch2/after-canonical-shell/mobile/mobile-intake-exceptions.png) |
| 28 | mobile-mobile-document-workbench | doc-1 capture review | [png](batch2/after-canonical-shell/mobile/mobile-document-workbench.png) |
| 29 | mobile-mobile-document-manual-keying | Manual Key-From-Image Extraction Workbench | [png](batch2/after-canonical-shell/mobile/mobile-document-manual-keying.png) |
| 30 | mobile-mobile-document-ap-processing | Apex Industrial Supply Co. | [png](batch2/after-canonical-shell/mobile/mobile-document-ap-processing.png) |

### Interaction frames (17)

| # | frame | verified open | file |
| --- | --- | --- | --- |
| 1 | desktop-supplier-inspection-panel | True | [png](batch2/after-canonical-shell/dialogs/desktop/supplier-inspection-panel.png) |
| 2 | mobile-supplier-inspection-panel | True | [png](batch2/after-canonical-shell/dialogs/mobile/supplier-inspection-panel.png) |
| 3 | desktop-blocked-vendor-drawer | True | [png](batch2/after-canonical-shell/dialogs/desktop/blocked-vendor-drawer.png) |
| 4 | mobile-blocked-vendor-drawer | True | [png](batch2/after-canonical-shell/dialogs/mobile/blocked-vendor-drawer.png) |
| 5 | desktop-document-request-drawer | True | [png](batch2/after-canonical-shell/dialogs/desktop/document-request-drawer.png) |
| 6 | mobile-document-request-drawer | True | [png](batch2/after-canonical-shell/dialogs/mobile/document-request-drawer.png) |
| 7 | desktop-credit-create-dialog | True | [png](batch2/after-canonical-shell/dialogs/desktop/credit-create-dialog.png) |
| 8 | desktop-credit-apply-dialog | True | [png](batch2/after-canonical-shell/dialogs/desktop/credit-apply-dialog.png) |
| 9 | mobile-credit-apply-dialog | True | [png](batch2/after-canonical-shell/dialogs/mobile/credit-apply-dialog.png) |
| 10 | desktop-credit-cancel-dialog | True | [png](batch2/after-canonical-shell/dialogs/desktop/credit-cancel-dialog.png) |
| 11 | mobile-credit-cancel-dialog | True | [png](batch2/after-canonical-shell/dialogs/mobile/credit-cancel-dialog.png) |
| 12 | desktop-credit-events-drawer | True | [png](batch2/after-canonical-shell/dialogs/desktop/credit-events-drawer.png) |
| 13 | mobile-credit-events-drawer | True | [png](batch2/after-canonical-shell/dialogs/mobile/credit-events-drawer.png) |
| 14 | desktop-record-goods-receipt-modal | True | [png](batch2/after-canonical-shell/dialogs/desktop/record-goods-receipt-modal.png) |
| 15 | mobile-record-goods-receipt-modal | True | [png](batch2/after-canonical-shell/dialogs/mobile/record-goods-receipt-modal.png) |
| 16 | desktop-po-audit-dialog | True | [png](batch2/after-canonical-shell/dialogs/desktop/po-audit-dialog.png) |
| 17 | mobile-po-audit-dialog | True | [png](batch2/after-canonical-shell/dialogs/mobile/po-audit-dialog.png) |

### State frames (21)

| # | frame | state confirmed | normal state leaked | file |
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
| 16 | desktop-goods-receipt-unresolved-held | True | False | [png](batch2/after-canonical-shell/states/desktop/goods-receipt-unresolved-held.png) |
| 17 | mobile-goods-receipt-unresolved-held | True | False | [png](batch2/after-canonical-shell/states/mobile/goods-receipt-unresolved-held.png) |
| 18 | desktop-document-review-source-preview | True | False | [png](batch2/after-canonical-shell/states/desktop/document-review-source-preview.png) |
| 19 | mobile-document-review-source-preview | True | False | [png](batch2/after-canonical-shell/states/mobile/document-review-source-preview.png) |
| 20 | desktop-document-manual-keying-preview | True | False | [png](batch2/after-canonical-shell/states/desktop/document-manual-keying-preview.png) |
| 21 | mobile-document-manual-keying-preview | True | False | [png](batch2/after-canonical-shell/states/mobile/document-manual-keying-preview.png) |