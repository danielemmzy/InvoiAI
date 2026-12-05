# InvoiAI frontend and Stitch implementation handoff

**Status:** Continuing implementation from approved Stitch references. More screens and state variants are still being generated in Stitch and then built in the application; this handoff does not claim desktop or product completion. Dedicated mobile Stitch designs have not yet been provided. Existing mobile layouts without those references remain provisional developer-created adaptations.

**Source checkout:** isolated frontend worktree `feat/frontend-mobile-workqueue`. Browser data requests go through the same-origin BFF at `/api/bff`; endpoint paths below are BFF-relative unless noted. The FastAPI API prefix is `/api/v2` behind the BFF.

## Screens and connected API endpoints

| Screen / route | Main data and mutations currently connected | Boundaries / status |
|---|---|---|
| Work Queue `/dashboard/work-queue` | `work_queue_invoices`, `work_queue_exceptions`, `work_queue_approvals`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_claim_group_approval_modal` | `GET /api/bff/ap/dashboard/invoices`; `GET /api/bff/ap/dashboard/summary`; `GET /api/bff/vendors`; `GET /api/bff/ap/exceptions/queue`; `GET /api/bff/approvals` | Invoice, exception, and approval sources/counts stay separate. Search/filter/sort/page use endpoint query fields. No fake example invoice data is intended. |
| Exceptions `/dashboard/ap/exceptions` | `work_queue_exceptions`, `invoice_detail_waive_match_exception_modal` | `GET /api/bff/ap/exceptions`; `POST /api/bff/ap/exceptions/{id}/resolve`; `POST /api/bff/ap/exceptions/{id}/waive`; invoice exception detail in AP processing | Waiver requires a reason and is distinct from resolve. General invoice audit-log API is unavailable. Backend-provided variance values are shown only when returned. |
| Approvals `/dashboard/approvals` | `work_queue_approvals`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_history_modal`, `work_queue_claim_group_approval_modal` | `GET /api/bff/approvals`; `GET /api/bff/approvals/overdue`; `POST /api/bff/ap/steps/{step_id}/claim`; review/decision navigation uses `POST /api/bff/approvals/{step_id}/decide` in AP workflow | Decisions remain human controlled. Direct pending-step reassignment is not available. |
| Invoice detail and AP processing `/dashboard/document/[id]/ap-processing` | `invoice_detail_ap_processing`, `invoice_detail_ap_processing_simplified`, `invoice_detail_line_items_gl_coding_distribution`, `invoice_detail_tier_2_approval_audit_trail`, `invoice_detail_waive_match_exception_modal`, `invoice_detail_rejection_vendor_dispute_workflow`, `invoice_detail_approved_erp_synchronized` | `GET /api/bff/documents/{id}/intelligence` (contains document and source-document URL); `GET /api/bff/ap/documents/{id}/status`; `GET /api/bff/ap/exceptions/{document_id}`; `GET /api/bff/ap/codings/{id}`; `PUT /api/bff/ap/codings/{id}/line/{line_id}`; `POST /api/bff/ap/codings/{id}/approve`; `GET /api/bff/ap/matching/purchase-orders`; `GET /api/bff/ap/matching/receipts/{po_id}`; `POST /api/bff/ap/documents/{id}/run`; `POST /api/bff/ap/documents/{id}/submit-for-approval`; `GET /api/bff/approvals/document/{id}/history`; approval decision/claim endpoints above | Uses real invoice, line, exception, matching, source-document URL, and workflow-history data. PO endpoint provides headers, not verified PO line comparisons; do not show fabricated variance. General invoice audit API is unavailable. Source URL may expire. |
| Vendor directory `/dashboard/vendors` | `suppliers_directory`, `suppliers_directory_add_supplier_master_modal` | `GET /api/bff/vendors?query=…&risk_level=…` | Risk and summary values are API-returned; do not imply external sanctions, tax, or bank verification. |
| Vendor detail `/dashboard/vendors/[vendorId]` | `suppliers_directory_blocked_compliance_held_vendor_profile_drawer`; supplier statement reference is conditional | `GET /api/bff/vendors/{id}/statement`; `GET /api/bff/purchase-orders?vendor_id=…`; `GET /api/bff/vendors/{id}/credits`; `POST /api/bff/vendors/{id}/credits`; `POST /api/bff/vendors/credits/{credit_id}/apply`; `POST /api/bff/vendors/credits/{credit_id}/cancel`; `GET /api/bff/vendors/credits/{credit_id}/events`; `/api/bff/ap/vendors/{id}/document-requests` and related request/verification mutations | Statement is read-only; statement reconciliation/import is not supported. Credit apply/cancel currently use `window.prompt` and need a designed form. A bank-change review is not external bank verification. Vendor portal is outside AP MVP scope. |
| Purchase order list `/dashboard/purchase-orders` | `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_record_goods_receipt_modal` | `GET /api/bff/purchase-orders` with search/vendor/open/date/page filters | Values use returned PO list data. No fabricated line-level PO comparison. |
| Purchase order detail `/dashboard/purchase-orders/[id]` | `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_record_goods_receipt_modal` | `GET /api/bff/purchase-orders/{id}`; `GET /api/bff/ap/matching/receipts/{po_id}`; vendor statement lookup for vendor context | Detail contract is header-level; receipt data is separate. PO line variance remains unsupported without actual comparable line data. |
| Aging `/dashboard/ap/aging` | `ap_reports_aging_insights`, `ap_reports_empty_filtered_zero_state_recovery` | `GET /api/bff/ap/dashboard/summary` for currency options; `GET /api/bff/ap/dashboard/aging` with supported filters | Aging buckets and supplier rows are API-derived. Immutable snapshots and delinquency-risk scoring are not represented as available. |
| Payment visibility `/dashboard/ap/payments` | `payment_instructions_generated_batches_management`, `payment_instructions_manual_status_handoff`, `payment_instructions_record_banking_status_handoff` (only supported read-only portion) | `GET /api/bff/ap/payments/queue` | This screen shows payment authorization checks, not transfer execution or verified paid status. Search/status filters are local over returned data; server paging/filtering is not claimed. Earlier Re-check and override actions were removed from this read-only screen; the separate evaluate/override API operations are not connected here. |
| AP insights `/dashboard/insights` | `ap_reports_aging_insights`, `ap_reports_empty_filtered_zero_state_recovery` | `GET /api/bff/ap/dashboard/summary`; `GET /api/bff/ap/dashboard/aging`; `GET /api/bff/ap/dashboard/top-vendors`; insight list/generate/dismiss: `GET/POST /api/bff/insights`, `PATCH /api/bff/insights/{id}/dismiss` | Display only returned metrics/insights. No synthetic financial charts, immutable report snapshots, or unsupported risk model. |

The API client sends these paths to `/api/bff` with same-origin credentials. Source route declarations were checked in the backend router for the listed API families. This table records connected client operations; it does not claim a successful live provider or production verification.

## Screens materially implemented or improved in this milestone

This screen inventory covers the current implementation milestone (not every pre-existing route in the application). The broader route and design inventory is linked below. Existing `/dashboard/ap` was preserved.

- Responsive Work Queue with separate invoice, exception, and approval views; API-driven queue filters and navigation.
- AP exception queue query serialization and cursor pagination helpers.
- Approval review return-target construction and claim-state cache invalidation.
- Purchase order detail response typing and receipt evidence hook.
- AP aging/report filters, formatting, and empty/error/loading behavior.
- Currency-aware GL coding values.
- AP processing return-target preservation through matching.
- Vendor directory/detail and payment authorization visibility improvements.
- Unit tests added for exception queue/navigation, approval navigation, purchase-order navigation, and report helpers.

## Mocks, placeholders, and incomplete interactions

- No intentional hardcoded sample invoice, supplier, approval, or financial values were added to the listed screens. Empty labels such as “Unknown supplier,” unavailable invoice number, or em dash are missing-data fallbacks, not demo records.
- Loading, error, empty, and filtered-empty states exist on the touched operational screens, but each API's full permission/stale/concurrent failure matrix is not browser-verified.
- Work Queue filters/pagination are API query-backed. Payments search/status filters operate client-side over the authorization queue response; server-side pagination/filter support is not claimed.
- Some legacy navigation destinations and adjacent screens remain outside this implementation change. The main `/dashboard/ap` control center was preserved.
- Responsive CSS exists, but dedicated mobile Stitch designs are pending. Its phone layout is provisional, not approved.

## Known backend/API dependencies and exclusions

- No general invoice audit-log endpoint for AP processing.
- No direct PO line-item comparison/variance evidence is established by the current PO-header endpoint.
- No sender-domain allowlist/security administration, quarantine release, DLQ administration, or worker pause/resume contract is represented as live.
- No coding-rule simulation or COA sync-conflict resolution API.
- Supplier statement reconciliation/import and vendor dispute workflow remain unsupported or decision-gated.
- Shared sync-history/retry behavior must follow the established Ticket 39 contract; provider adapters must not duplicate retry logic.
- Payment instruction preparation/status remains separate from transferring funds. D12's interim Ticket 31 boundary allows deterministic export groupings only; no persistent payment batch resource/lifecycle/history unless D12 Option B is approved.
- Report snapshots and delinquency-risk features remain conditional.

## Design and implementation continuation

Stitch remains the visual source of truth. We are still generating additional approved desktop screens and states in Stitch and implementing them incrementally. Do not treat this handoff or the current route inventory as a completed design set. Do not create mobile designs or promote provisional mobile adaptations until dedicated mobile Stitch exports are supplied. The desktop completion investigation, route map, state gaps, and Stitch-ready briefs are under `docs/product-audit/design-gap-investigation/desktop-completion/`.
