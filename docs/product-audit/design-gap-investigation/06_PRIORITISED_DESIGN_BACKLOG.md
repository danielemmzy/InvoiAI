# Prioritised Stitch design backlog

The current exports already cover 86 coded screens per the existing audit. The immediate unfilled design need is dedicated smartphone UI; the user has not yet supplied mobile exports. Existing responsive adaptations are provisional and must not be used as Stitch references. No new desktop designs are identified as ready from this static audit; unresolved/unclassified exports and backend/product gates must be cleared first.

**Priority meaning:** P0 = blocks safe essential AP workflow; P1 = coherent core workflow; P2 = operational usability; P3 = optional. Tasks marked “not ready” require a capability or product decision before Stitch work should depict the interaction.

## Desktop design gap found during implementation

| ID | Design task | Priority / scope | Route | Stitch generation brief and states | API limitations | Status |
|---|---|---|---|---|---|---|
| D-01 | Vendor credit apply and cancel dialogs | P1 / desktop; mobile design also needed | `/dashboard/vendors/[vendorId]` | Design one dialog family for choosing an invoice and applying an amount up to the credit balance, plus cancelling an unused credit with a required reason. Include loading, no eligible invoices, paging/search, invalid amount, submitting, API validation error, success, and permission-denied states. Display invoice total only; do not imply it is the outstanding balance. | `GET /ap/dashboard/invoices` supports vendor/currency/search/paging; `POST /vendors/credits/{id}/apply` and `/cancel` exist. Server validates remaining bill balance and permissions. | Provisional accessible dialogs implemented from existing components; no dedicated desktop or mobile Stitch reference. Generate design before visual approval. |

## Batch M1 — Mobile AP review and decision flow (first recommended Stitch batch)

| ID | Design task | Priority / scope | Route | Why / content and interactions | Required states | Related APIs / limitations | Existing reference / readiness |
|---|---|---|---|---|---|---|---|
| M1-01 | Smartphone Work Queue | P0 / mobile | `/dashboard/work-queue` | Genuine phone navigation and compact independent invoice/exception/approval views; row opens saved work | loading, empty, filtered empty, error/retry, permission, paging if API supports | invoice dashboard, exception queue, approvals; no universal combined queue or all assignee/next-action fields | Desktop: `work_queue_invoices`, `work_queue_exceptions`, `work_queue_approvals`; **ready for mobile-only Stitch design** |
| M1-02 | Smartphone invoice review and AP processing | P0 / mobile | `/dashboard/document/[id]`, `/dashboard/document/[id]/ap-processing` | Preview, extracted values, capture correction and saved-step continuation; matching/coding section only with real response data | source unavailable, extraction states, save/error, matching evidence unavailable, coding incomplete, approval state | documents, AP matching, coding, exceptions, workflow history; PO line variance and general audit log absent | Desktop invoice-detail references; **ready for mobile-only Stitch design**, don’t show unsupported fields/actions |
| M1-03 | Smartphone exception triage | P0 / mobile | `/dashboard/ap/exceptions` | Exception identity/reason and invoice context; correction vs resolve vs reasoned waiver | open/resolved/waived, confirmation, reason validation, success/failure, denied | exception queue/resolve/waive; search/export limited | `work_queue_exceptions`, `invoice_detail_waive_match_exception_modal`; **ready for mobile-only design** |
| M1-04 | Smartphone approval decision | P0 / mobile | `/dashboard/approvals` | Evidence-first approval decision, history and group claim where eligible | pending/overdue/history, claimed, stale/already decided, confirm, failure/denied | approvals queue/history/decision/claim; no direct reassignment | Work Queue approval references; **ready for mobile-only design** |

## Batch M2 — Mobile intake and supplier evidence

| ID | Design task | Priority / scope | Route | Why / required components | Required states | APIs / limitations | Existing reference / readiness |
|---|---|---|---|---|---|---|---|
| M2-01 | Smartphone upload and extraction handoff | P1 / mobile | `/dashboard/upload`, `/dashboard/document/[id]` | Phone-first file selection/upload and opening accepted document; not a persistent batch monitor | invalid file, duplicate, partial batch failure, accepted/processing/failed, retry | document upload/batch and OCR/capture; no persistent batch resource/pause-resume | `invoice_upload_intake_hub`, active batch, extraction workbench; **mobile-only design ready for supported behavior** |
| M2-02 | Smartphone supplier directory/detail | P1 / mobile | `/dashboard/vendors`, `/dashboard/vendors/[vendorId]` | Find supplier and inspect supported AP history/status | loading/empty/error, blocked/preferred, missing related data, denied | vendor list/detail; external screening unsupported, statements read-only | Supplier desktop exports; **mobile-only design ready**, omit unsupported validation claims |
| M2-03 | Smartphone PO and matching evidence | P1 / mobile | `/dashboard/purchase-orders`, `/dashboard/purchase-orders/[id]` | Inspect PO header and receipt evidence for invoice context; no mobile receipt entry | no PO, no receipt, missing lines, loading/error, permission | PO and receipt read/list and matching; line-level comparison/variance not established; mobile receiving is out of scope | PO/receipt exports; **mobile read-only/adapted design needs owner decision** because dedicated mobile receiving is excluded |

## Batch M3 — Reporting, administration and identity

| ID | Design task | Priority / scope | Route | Why / required components | Required states | APIs / limitations | Existing reference / readiness |
|---|---|---|---|---|---|---|---|
| M3-01 | Smartphone AP aging and insight views | P2 / mobile | `/dashboard/ap/aging`, `/dashboard/insights` | Key operational summaries without fabricated charts or snapshots | no data/range, stale, error, advisory insight | aging and insights; immutable snapshots/delinquency endpoint absent | AP reports exports; **mobile-only design ready for supported data** |
| M3-02 | Smartphone payment instruction/status | P2 / mobile | `/dashboard/ap/payments` | Prepare/export instructions and show customer-reported status only | preparation failure, export, event history, status unverified | payment instruction APIs; no transfer/SEPA/settlement or persistent batch lifecycle (D12) | Payment exports; **mobile design blocked for batch lifecycle; can design only existing per-invoice instruction/status contract** |
| M3-03 | Smartphone workspace/security administration | P2 / mobile | `/dashboard/settings`, `/dashboard/settings/organization-access`, `/dashboard/settings/accounting` | View and make supported settings changes with permission boundaries | read-only, denied, save/error, integration unavailable | settings/member/authority/COA/integration APIs; no matching simulator or sync logs | team/COA/integration exports; **scope mobile admin actions before design** |
| M3-04 | Smartphone authentication and onboarding | P1 / mobile | auth routes, `/workspace`, `/onboarding` | Genuine phone layouts for login, OTP/TOTP, workspace and onboarding | invalid/expired/rate-limited, resend cooldown, MFA errors, resume/complete | auth/workspace/onboarding; FIDO2 and generic SSO unsupported | existing desktop auth/onboarding exports; **mobile-only design ready for supported auth** |

## Desktop design gaps and gated follow-up

| ID | Task | Priority | Route | Why / requested design | Backend/product dependency | Status |
|---|---|---|---|---|---|---|
| D-01 | Receipt CSV import flow | P1 / desktop | PO/receipt surface (route TBD only after confirming product placement) | Roadmap includes manual/CSV receipt capture; export has manual receipt modal but no clearly identified CSV-import interaction | No CSV import endpoint/contract found; ticket/API decision needed first | **Not ready for Stitch**; do not invent a route or import flow |
| D-02 | Canonical review of unclassified Stitch exports | P1 / desktop | N/A | Inspect `screenshot_273.png`, `screenshot_274.png`, and `invoiai_ap_operational_system` to identify if product screen or architecture artifact | No backend dependency; canonical export count discrepancy | **Investigation required**, not new design |
| D-03 | Statement reconciliation | P2 / desktop | `/dashboard/vendors/[vendorId]` if approved | Existing Stitch design depicts ledger matching | D3 product decision; statement endpoint is read-only | **Blocked by D3**; existing design must not be regenerated |
| D-04 | Intake allowlist/quarantine/worker administration | P1/P2 / desktop | Existing upload/intake route only if approved | Existing Stitch references depict controls/logs | D5/D6/D10 and backend APIs absent | **Blocked**; retain exact desktop refs, no implementation claims |
| D-05 | Matching tolerances and coding-rule simulator behavior | P1 / desktop | `/dashboard/settings/ap-rules` | Desktop references exist; no new design needed | Missing tolerance and simulation APIs; D1/D2 | **Backend/decision blocked** |
| D-06 | Payment batch lifecycle | P2 / desktop | `/dashboard/ap/payments` | Desktop reference exists | D12 Option B; Ticket 31 interim boundary | **Conditional**; no batch lifecycle design variant requested until decision |
| D-07 | Vendor dispute workflow | P2 / desktop | Invoice detail route if approved | Desktop reference exists | D11 actors/states/communications decision and backend scope | **Conditional** |

## Recommended creation sequence

1. Generate M1-01 through M1-04 as the first mobile Stitch batch (390–430px, genuine phone navigation, no tablet). Use the existing desktop exports as visual references; do not redesign them.
2. Generate M2-01 and M2-02 for supported intake and supplier use.
3. Resolve route placement and product scope before designing receipt import, mobile receipt actions, or operator controls.
4. Generate M3 only after core phone flows and backend-supported actions are confirmed.

No desktop design should be regenerated. All mobile tasks are new mobile counterparts, not permission to change existing mobile code before the user supplies the exports.
