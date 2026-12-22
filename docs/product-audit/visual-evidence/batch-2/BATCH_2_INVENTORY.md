# Batch 2 — screen inventory (AP, Payments, Reporting)

Derived from Kevin's `InvoiAI - Consistent Customer Desktop.pdf` (120 pages, 119 screen
concepts, every screen drawn on desktop + mobile) cross-referenced with the routes that
exist in `frontend/src/app/dashboard/**`. Counts are derived, not estimated.

## Scope denominator

| Family | PDF pages | Desktop screens | Mobile compositions |
|---|---|---|---|
| Accounts Payable | 5, 7, 8, 9, 10, 11, 17, 18, 19, 22, 23, 24 | 12 | 12 |
| Payments | 12, 13, 14, 20, 21 | 5 | 5 |
| Reporting (AP insights / aging reports) | 10, 16 | 2 | 2 |
| **Total assigned Batch 2** | | **19** | **19** |

The remaining 100 screen concepts in the catalogue belong to other families (Suppliers and
purchasing — FreePi 2; Documents and intake — FreePi 2; Account and integrations;
Workspace analytics; Sign-in and access; Personal workspace; Entry and reference) and are
outside this assignment.

## Frame counts

| | Count |
|---|---|
| Desktop screens assigned | 19 |
| Mobile compositions assigned | 19 |
| Principal capture frames (desktop + mobile) | 38 |
| State variants designed in the catalogue for these families | 6 (p19 confirm approval, p23 confirm exception waiver, p24 approval already changed, plus the three payment/instruction states p14, p20, p21) |
| Additional supported states required by the protocol (loading, empty, filtered empty, error, denied) | 19 × 5 = 95 per viewport family |
| Dialogs / drawers drawn in the catalogue for these families | 3 (confirm approval, confirm exception waiver, approval already changed) |

## Per-screen manifest

`Stitch` = the screen already has a Stitch-era implementation in this repository, now
rendering inside the revised 230 px navy shell because `DashboardShell` is mounted once
from `app/dashboard/layout.tsx`. `Legacy` = the screen still renders the pre-Stitch layout
and its own token set.

| # | Screen (PDF page) | Route | Desktop impl | Mobile impl | Design ref | Backend contract |
|---|---|---|---|---|---|---|
| 1 | AP Overview (p5) | `/dashboard/ap` | Legacy | Legacy | Consistent Customer Desktop p5 | `GET /ap/dashboard/summary`, `/ap/dashboard/invoices` |
| 2 | Invoices (p7) | `/dashboard/ap` | Legacy | Legacy | p7 | same |
| 3 | Approvals (p8) | `/dashboard/approvals` | Stitch | Stitch | p8 | `GET /approvals` |
| 4 | Exceptions (p9) | `/dashboard/ap/exceptions` | Stitch | Stitch | p9 | `GET /ap/exceptions/queue` |
| 5 | Aging analysis (p10) | `/dashboard/ap/aging` | Stitch | Stitch | p10 | `GET /ap/dashboard/summary` |
| 6 | AP exceptions (p11) | `/dashboard/ap/exceptions` | Stitch | Stitch | p11 | `GET /ap/exceptions/queue` |
| 7 | Payments (p12) | `/dashboard/ap/payments` | Stitch | Stitch | p12 | `GET /ap/payments` |
| 8 | Payment exceptions (p13) | `/dashboard/ap/payments/exceptions` | Stitch | Stitch | p13 | `GET /ap/payments` |
| 9 | Record bank handoff (p14) | `/dashboard/ap/payments` (action) | Stitch | Stitch | p14 | payment handoff contract |
| 10 | AP reconciliation (p15) | `/dashboard/ap/reconciliation` | Stitch | Stitch | p15 | reconciliation contract |
| 11 | AP insights (p16) | `/dashboard/insights` | Stitch | Stitch | p16 | `GET /ap/dashboard/summary`, reports |
| 12 | Workspace overview (p17) | `/dashboard` | Legacy | Legacy | p17 | summary |
| 13 | Invoice history (p18) | `/dashboard/history` | Stitch | Stitch | p18 | documents history |
| 14 | Confirm approval (p19) | `/dashboard/approvals` (dialog) | Stitch | Stitch | p19 | approval decision + MFA |
| 15 | Payment instructions (p20) | `/dashboard/ap/payments` | Stitch | Stitch | p20 | payment instruction contract |
| 16 | Payment instruction detail (p21) | `/dashboard/ap/payments` (drawer) | Stitch | Stitch | p21 | payment instruction contract |
| 17 | Investigate exception (p22) | `/dashboard/document/<id>/ap-processing` | Stitch | Stitch | p22 | document AP status |
| 18 | Confirm exception waiver (p23) | exception drawer (dialog) | Stitch | Stitch | p23 | waiver + MFA |
| 19 | Approval already changed (p24) | approvals (state) | Stitch | Stitch | p24 | version binding |

## What this batch delivers and what it does not

**Delivered in this session**

- All Batch 1 targeted corrections (C1–C6) at `b8f767e`.
- The revised shared shell now renders on every one of the 19 assigned desktop screens and
  their mobile compositions, because they all mount `DashboardShell` from the dashboard
  layout. That is the single largest visual change in Batch 2, and it is verified by the
  `shell-consistency` range across 15 routes in the Playwright lane.

**Not delivered — implementation remaining**

- Screens 1, 2 and 12 (`/dashboard/ap`, `/dashboard`, and their mobile compositions) still
  render the **pre-Stitch legacy layout and its own token set** (`lucide-react` icons,
  `--accent-primary` / `--ink-primary` tokens, `PageLoading` / `PageError` / `EmptyState`
  from `@/components/ui/PageState`). Those are the only remaining competing design system
  in the customer frontend and are the Batch 2 priority.
- Screens 3–11 and 13–19 carry the revised shell but still use their **Stitch-era page
  headers** (DM Sans headline, no eyebrow). Kevin's redesign draws an eyebrow + Manrope
  display title on every page; that header pass is outstanding for these screens.
- No Batch 2 capture frames have been produced yet, so there are no Batch 2 screenshots,
  overlays, difference images or pixel receipts in this batch.

## Gate classification for Batch 2

| Gate | Status |
|---|---|
| Inventory derived from the approved design | **PASS** |
| Shared shell on every assigned screen | **PASS** (producer) |
| Batch 2 page-level redesign | **CORRECTION REQUIRED** — screens 1, 2, 12 legacy; header pass outstanding on the rest |
| Batch 2 screenshots | **CORRECTION REQUIRED** — not yet captured |
| Exact native pixel acceptance | **BLOCKED — PIXEL REFERENCE AUTHORITY** (no owner-approved native PNG supplied) |
| Authenticated integration | **BLOCKED** — no authorised staging |

---

## Update at candidate `6e49634` (continuation completion pass)

Counts reconciled against the implementation and the 38 published captures:

| Measure | Delivered | Note |
|---|---|---|
| Desktop principal/interaction compositions captured | 19 | `captures/*-desktop.png`, manifest `candidateSha 6e49634` |
| Mobile compositions captured | 19 | `captures/*-mobile.png`, same manifest |
| Distinct routes represented | 13 | AP overview/invoices/aging/exceptions, approvals, payments, payment exceptions, reconciliation, insights, workspace overview, invoice history, AP processing, payment batches/history tabs |
| Dialog/state captures | 3 | payment manual-status confirmation (p14), recorded handoff (p14), approval confirmation (p19); exception waiver (p23) is an inline disclosure |
| Exact native pixel receipts | 0 | **BLOCKED** — B1-NATIVE-01; captures are structural conformance only |

Reconciliation of the 19 catalogue rows:

- Screens 1–13 (AP, Payments, Reporting routes) are implemented and captured on desktop and
  mobile. p9 and p11 share the single `/dashboard/ap/exceptions` composition; the waiver
  disclosure is captured separately.
- Screen 14 (Confirm approval p19) is the existing inline confirmation group in AP
  processing. Screen 18 (Confirm exception waiver p23) is the existing inline disclosure.
  Neither was converted into a modal, preserving working financial/MFA behaviour.
- Screens 15–16 (Payment instructions p20 / instruction detail p21) are captured as the
  Payments main view plus its Batches and Remittance History & Audit tabs; there is no
  separate payment-instruction drawer in the contract.
- Screen 17 (Investigate exception p22) is captured on `/dashboard/document/doc-1/ap-processing`.
- Screen 19 (Approval already changed p24) is **NOT IMPLEMENTED / BLOCKED (B2-APPR-01)**:
  no invoice version/ETag contract exists to distinguish a version conflict.

Remaining implementation debt is recorded in `BATCH_2_EVIDENCE.md` section 5
(`B2-LEGACY-01` inner Stitch restyle of register/exceptions/approvals/reconciliation/
history/AP processing, `B2-APPR-01`, `B2-CONTRACT-01`, `B1-NATIVE-01`, `B1-TEST-01`).
FreePi 2's published Batch 2 successor (`fb65171`) is merged at `c25b59b`.

---

## Final closure reconciliation at `0a0585d`

- **19 desktop + 19 mobile published captures = 38**, bound to candidate
  `0a0585d1cf2cb29222f54ff62a3b6dedce1c6e2f`, served BUILD_ID
  `68VxjQSBIt77nvmf5EJFn`, clean implementation tree.
- 17 route/view frames + supported interaction states: overdue deep link, exceptions waiver
  disclosure (reason field/waive controls visible on desktop and mobile), payment
  confirmation, recorded handoff, Batches tab, Remittance History & Audit tab, approval
  confirmation (coherent doc-1 / INV-1041 / Apex Logistics / USD 2,460 identity).
- `p9` and `p11` share `/dashboard/ap/exceptions`; the waiver disclosure is a separate state.
- `p20` approved global payment instruction list and `p21` instruction detail drawer are
  **NOT established by the existing route/contract**; the Batches and History tabs are
  labelled as supported views only and are **not claimed as p20/p21 equivalents**
  (`B2-INST-01`).
- `p19` approval confirmation and `p23` waiver remain inline interactions (not modals);
  `p24` approval-already-changed remains **BLOCKED / NOT IMPLEMENTED** (`B2-APPR-01`).
- `B2-LEGACY-01` remains **CORRECTION REQUIRED** for the Exceptions, Reconciliation and AP
  register inner table styling; Approvals and AP register outer composition/canonical states
  were rebuilt. AP processing remains FreePi 2 owned (latest `0cec511` merged; identity guard
  added by FreePi 1 integration).
- Exact native pixel acceptance: **0/38 BLOCKED (B1-NATIVE-01)**.

---

## Session 2 closure at `fc4a2a0` (build `PmVo9FNvUUtymRU-FU15I`)

Implementation candidate: **`fc4a2a08583521eae87c97a47003a17b3fe6872f`**. Published captures:
**38 = 19 desktop + 19 mobile**, bound in `captures/capture-manifest.json` to that SHA, the
served BUILD_ID, `implementationTreeDirty: false`, 0 document overflow, 0 clipped nodes,
0 missing fonts.

| # | Screen | Approved reference | Status now | Evidence |
|---|---|---|---|---|
| 2 | AP Invoices register `/dashboard/ap?view=invoices` | Consistent Customer Desktop p7 | **Implemented (page-specific)** | `ap-invoices-desktop/mobile`, `ap-invoices-overdue-desktop/mobile` — `Invoices` heading, canonical 4-tab AP strip, 4 authoritative KPIs (Open invoices, Overdue from the overdue-filtered total, Open payables, Overdue balance in the summary's reported currency), billed/paid chart, "Next to review" card from the queue head, canonical `sk-table` work list with wrapping supplier/invoice/amount cells, pager, loading/error/empty states |
| 4 + 6 | AP Exceptions `/dashboard/ap/exceptions` (p11 composition; p9 is the Work Queue lane) | p11 | **Implemented (page-specific)** | `ap-exceptions-desktop/mobile`, `ap-exceptions-waiver-desktop/mobile` — `AP Exceptions` + Filters action, AP tabs with Exceptions active, 4 KPIs (Open exceptions, Urgent, PO mismatch, Coding issues), "Open exceptions by type" chart, Breakdown card, "Needs attention" work list with the inline p23 waiver disclosure |
| 10 | AP reconciliation `/dashboard/ap/reconciliation` | p15 | **Implemented (page-specific)** | `ap-reconciliation-desktop/mobile` — `AP reconciliation` heading + note, lane filter + Refresh, two honest count cards (Open findings, Conflicting or unresolved; partial when a lane could not be read), Breakdown card per lane with its own counts and Review/Refresh, Coverage card, canonical evidence table + mobile cards. No execute/resolve/retry/settlement control |
| 3, 5, 7, 8, 11, 13 | Approvals, Aging, Payments, Payment exceptions, Insights, Invoice history | p8/p10/p12/p13/p16/p18 | **Preserved** (unchanged this session; Insights currency/pending-amount authority corrected) | existing frames re-captured |
| 1, 12 | AP Overview, Workspace overview | p5/p17 | **Preserved** | re-captured |
| 9, 14, 18 | p14 handoff states, p19 approval confirmation, p23 waiver | p14/p19/p23 | **Preserved** (inline interactions, coherent identity) | re-captured |
| 15, 16 | p20 instruction list / p21 instruction detail | p20/p21 | **Externally blocked (`B2-INST-01`)** | no route/contract; Batches/History tabs not claimed equivalent |
| 19 | p24 approval already changed | p24 | **Externally blocked (`B2-APPR-01`)** | no version/ETag/conflict contract |
| — | Workspace monthly document intake | p17 series | **Externally blocked (`B2-CONTRACT-01`)** | no monthly aggregate contract; unavailable presentation kept |
| 17 | Investigate exception p22 | p22 | **FreePi 2 owned, integrated** | FreePi 2 successor `fb10ef6` merged at `3d3ff6c`; `assessApprovalBinding` identity authority |

`B2-LEGACY-01` is **complete for the three FreePi 1-owned page compositions** this session was
asked to finish (register, Exceptions, Reconciliation). Exact native pixel acceptance remains
**0/38 BLOCKED (B1-NATIVE-01)** — no owner-approved native PNGs exist; the PDF pages were read
as structural references only and no rasterised reference was substituted.
