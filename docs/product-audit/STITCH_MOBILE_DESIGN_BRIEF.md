# InvoiAI Mobile Experience — Stitch Design Brief

**Status:** Design preparation only. The initial mobile work-queue adaptation at commit `3cacd23` is a technical baseline, not an approved visual design. Do not replace or extend it until the Stitch designs are reviewed and approved. The existing AP workflow design is marked “Review requested”; this brief does not approve it.

**Product scope:** InvoiAI is an organization-scoped, AP-first finance application. Use this document with `docs/product-audit/STITCH_WORK_QUEUE_REFERENCE.md`, `docs/product-audit/API_TO_UI_MAPPING.md`, `docs/product-audit/USER_WORKFLOWS.md`, `docs/product-audit/PAGE_REQUIREMENTS.md`, `docs/product-audit/INFORMATION_ARCHITECTURE.md`, `docs/product-audit/DESIGN_RECOMMENDATIONS.md`, `docs/product-audit/CURRENT_DESIGN_SYSTEM.md`, `docs/design/README.md`, `docs/design/AP_WORKFLOW_UX.md`, and the existing Stitch exports under `docs/design/stitch/invoiai-enterprise-work-queue/`.

The existing desktop Stitch exports are static prototypes, not implemented product screens or API contracts. Use them to understand visual intent and workflow concepts only. Use the documented product and current API behavior below to constrain interactions.

## 1. Product rules Stitch must preserve

- Keep the experience focused on accounts payable: intake, invoices, exceptions, human approvals, suppliers, and purchase-order/receipt evidence.
- AI may extract, validate, highlight discrepancies, and recommend. A person with the correct permission makes coding and approval decisions.
- Preserve organization/workspace context and permission-aware actions. The server remains authoritative for access.
- Preserve invoice identity and current workflow context when moving between queue, exception, approval, and invoice detail.
- Do not introduce accounts receivable, payment execution, bank custody, bank-account verification, tax advice, automatic AI approval, or unsupported external screening.
- Do not imply a capability exists because it appears in a Stitch prototype. Treat concepts without a verified API or current supported frontend flow as excluded or explicitly future work.

## 2. Mobile design system

Use the existing InvoiAI blue, navy, white, and cool-grey system. Do not use the older beige/chocolate palette or the pastel purple values in some exported Stitch `DESIGN.md` files.

| Role | Value |
|---|---|
| Primary / focus | `#315CF6` |
| Pressed / hover | `#2447D8` |
| Pale blue surface | `#EEF2FF` |
| Page background | `#F7F9FF` |
| Main surface | `#FFFFFF` |
| Main text | `#10152D` |
| Secondary text | `#5D6886` |
| Border | `#DCE3F7` |
| Strong border | `#BFCBFF` |
| Error | `#B4232F` |
| Warning | `#8A5A00` |
| Success | `#0F6B4A` |

**Type:** DM Sans for operational content, controls, and financial data. Use tabular numerals for amounts when available. Keep headings compact; do not use display typography in invoice tables or approval decisions.

**Layout and controls:** Use a consistent 8px spacing rhythm where practical, quiet borders, restrained shadows, and 8–16px surface radii. Keep financial review areas on opaque surfaces. Design for narrow phones first, then show how the same components reflow at tablet width. Respect device safe areas, especially bottom navigation and sheets. Interactive targets should be at least 44×44px, have visible focus, and include accessible names. Never rely on color alone for status or severity.

**Content density:** Show supplier, invoice identity, amount with currency, relevant status, and the next supported action. Move secondary details into a clearly labeled detail section or disclosure. Do not hide essential money, dates, or decision evidence behind icons. Avoid a card around every group, repeated descriptions, decorative charts, and large empty hero regions.

**States:** Design loading skeletons that reserve final layout space; empty, error, permission-denied, stale/refreshing, submitting, saved, and success states. Never show zero metrics while data is loading, fake progress percentages, or success before the API confirms an operation. Keep entered form data and context on recoverable failures.

**Motion:** Use the established 150ms/200ms/250ms timing range for subtle opacity, color, border, and small transform transitions. Bottom sheets and navigation may use natural slide/fade motion; preserve focus and restore it to the trigger. Respect reduced-motion preferences. Do not animate financial values, use large parallax, or make motion necessary to understand state.

## 3. Mobile navigation and shared behavior

Design a compact, persistent app shell with active organization/workspace context, a page title, and a menu/switcher control. Keep the current workspace visible while switching; only show a workspace switcher if multiple business workspaces are available to that user.

For Stitch exploration, use a five-destination mobile navigation proposal:

1. **Queue** — grouped work views for invoices, exceptions, approvals.
2. **Invoices** — invoice list and intake entry.
3. **Exceptions** — active exception list.
4. **Approvals** — tasks visible to the current user.
5. **More** — Suppliers, Purchase Orders & Receipts, Reports, Settings.

This is a design proposal, not a route or information-architecture approval. Keep existing routes and navigation behavior intact in the designs. Use labeled navigation icons, a clear selected state, safe-area padding, and no fabricated notification counts. Add invoice should open the existing upload/intake destination. Back navigation from a detail must return to the originating list and preserve its filters/scroll context where the existing application supports it.

Prefer a full-height detail route for invoice review. Use a bottom sheet for short, contextual choices or focused forms (for example, a reasoned waiver when allowed), not for a workflow that needs document evidence, multiple sections, or a long audit history. Swipe gestures may supplement visible controls but must never be the only way to act.

## 4. Mobile screen inventory and Stitch prompts

Generate these eight connected groups in order. Each prompt should request a cohesive InvoiAI mobile screen set, not a generic dashboard template. Reuse the same shell, type, status system, spacing, and controls across groups. Create loading, empty, error, and permission states for the important flows. Clearly label any example data as illustrative.

### A. Main dashboard / Work Queue

**Goal:** Help an AP operator choose among three separate kinds of work without implying a unified queue or invented priority ranking.

**References:** `work_queue_invoices`, `work_queue_exceptions`, `work_queue_approvals`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_overdue_escalation_queue`, and `work_queue_claim_group_approval_modal`. There is no approved mobile Work Queue design; establish the mobile shell and queue pattern here.

**Design:** Compact header and one primary **Add invoice** action. Use three clear, independent tabs/segments—Invoices, Exceptions, Approvals—with their own filters, loading/error states, and list content. Keep invoice list identity/status/amount visible; exception rows expose type/severity/status; approval rows expose invoice/supplier/amount/step/due context and a Review action. A concise AP portfolio summary may be shown only when backed by the summary response and explicitly labeled as portfolio figures with reporting currency and date range. Do not add combined work counts or a global activity feed.

**Interactions:** Switch between independent views; open the exact invoice or approval context; navigate to upload. Group claim can be shown only when an eligible group task and actual claim action exist. Approval decisions happen in invoice evidence context, not as an unsafe one-tap queue action.

**States:** Each section has independent loading, empty, error, and permission states. Do not display a global “all clear” state based on one section loading successfully.

### B. AP invoice queue

**Goal:** Make the existing invoice list scannable on a phone while preserving financial context.

**References:** Current `/dashboard/ap` and Stitch `work_queue_invoices`.

**Design:** A vertically stacked, labeled invoice row/card: supplier; invoice number; original amount and currency; computed invoice status; AP workflow stage; priority; due/issue date; clear Open/Continue action. If reporting amount is present, visually distinguish it from the original currency/amount. Do not show every database field.

**Interactions:** Search vendor name or invoice number; filters for supported issue-date range, vendor, computed status, AP stage, priority, original currency, and reporting currency; offset pagination/load more. Show applied filters and a clear action. Preserve selection when opening detail and returning.

**Data rules:** The invoice endpoint returns `{items,total,limit,offset}` and supports `limit`/`offset`; supported sort fields are issue date, created date, due date, and amount. If providing sort controls, use those exact choices and orders. Default ordering is issue date descending, then creation time descending. Keep computed `status` separate from stored `ap_status`. Do not use a “Needs attention” filter, owner, queue age, universal next action, or fabricated assignee.

### C. Invoice details and AP processing

**Goal:** Let a reviewer understand the source document and resume the invoice’s current AP stage without losing context.

**References:** `invoice_detail_ap_processing`, `invoice_detail_ap_processing_simplified`, `invoice_detail_line_items_gl_coding_distribution`, `invoice_detail_tier_2_approval_audit_trail`, and `invoice_detail_approved_erp_synchronized`.

**Design:** Sticky compact identity header with supplier, invoice number, original amount/currency, and actual document/AP status. Below it, use a restrained stage indicator and focused sections/tabs: Document & extracted fields, Validation, Matching, Coding, Exceptions, Approval/Audit, and Accounting sync. Keep the PDF/source accessible without forcing a tiny split-screen preview. Show edits with labels and inline validation; use progressive disclosure for secondary fields. Make saved/resumable state visible only when returned by the application.

**Actions:** Editing extracted values, coding, resolving exceptions, and approval are permission-gated and explicit. Approval requires invoice evidence and deliberate approve/reject confirmation. AI findings remain recommendations. Show match evidence only if returned; show ERP provider/state/reference only if returned. Do not promise a retry action unless supported.

**Known gap:** `GLCodingPanel` exists but the current AP-processing route has not been shown to render the full coding surface. The target may depict the supported coding workflow, but mark it as a design integration gap; do not imply the current UI/API integration is complete. Do not invent direct approval reassignment, vendor dispute workflow, or auto-approval.

### D. Exceptions

**Goal:** Triage active exceptions and open the exact invoice context that explains them.

**References:** `work_queue_exceptions` and `invoice_detail_waive_match_exception_modal`.

**Design:** Compact exception rows with invoice/supplier identity, issue/title/type, severity, status, amount/currency when document context is present, and relevant created/updated date when returned. Keep action menus accessible and unobtrusive. Opening an item must preserve both invoice and exception identity.

**Interactions:** Resolve or waive only when permitted. Use a focused form that captures the required reason/note, preserves content on error, and confirms only after the server responds. GL-coding exceptions cannot be waived. Do not design a generic exception action that loses invoice context.

**API caveat:** A cursor-paginated exception queue exists, but the current frontend client still uses the legacy array route. Show cursor pagination as a design target only if labeled as a pending client integration; do not imply the current screen already supports it. Do not add free-text search or unsupported history filters.

### E. Approvals

**Goal:** Support informed, human decisions on tasks the current user can actually see.

**References:** `work_queue_approvals`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_history_modal`, and `work_queue_claim_group_approval_modal`.

**Design:** Each task shows supplier, invoice/document number, amount/currency, step name/number, due date/urgency, and optional nullable risk/analysis signals. Use concise overdue text and accessible badges. Separate pending, overdue, and history views only where the corresponding endpoint and permission support them. The review destination must include invoice evidence, decision context, and prior human history where available.

**Interactions:** Approve/reject requires an explicit choice and confirmation; allow an optional comment if supported. Claim appears only for eligible group steps and uses a real claim action. No swipe-to-approve, direct pending-step reassignment, generic escalation, or workspace-wide queue.

**API caveat:** The response does not provide approver display names; do not invent them. Current overdue filtering may be client-side. Cursor pagination is not reflected in the current frontend consumer. Treat pagination/history as an integration constraint, not as a confirmed current mobile capability.

### F. Upload and intake

**Goal:** Capture an invoice, show reliable per-file feedback, and open accepted documents for processing.

**References:** `invoice_upload_intake_hub`, `invoice_intake_active_batch_upload_ocr_ingestion`, `invoice_intake_duplicate_conflict_resolution_drawer`, `invoice_intake_forwarding_security_settings_modal`, and `invoice_intake_rotate_email_address_confirmation`.

**Design:** Phone-first file picker/camera entry where the existing client supports it; concise accepted file types/limits from the actual upload validation; selected file list; per-file uploading/accepted/failed/duplicate state; retry where safe; clear path to the resulting document. Batch feedback is per file, not a fabricated persistent batch monitor. Email forwarding address/settings are secondary and shown only to authorized workspace owners/admins.

**API caveat:** Upload supports single/batch requests with per-file result feedback; current progress is local to the upload flow. Email address get/create/rotate controls exist and are permission-gated. There is no verified persistent batch resource, worker pause/resume, quarantine release/list, sender-domain allowlist, SPF management, DLQ replay, or intake-event console. Exclude those controls from launch mobile designs.

### G. Suppliers

**Goal:** Find internal supplier records and inspect supported AP context.

**References:** `suppliers_directory`, `suppliers_directory_add_supplier_master_modal`, and `suppliers_directory_blocked_compliance_held_vendor_profile_drawer`.

**Design:** Searchable list with supported risk/status filters; detail header with supplier identity and returned status; concise open invoice/balance or spend values only when the endpoint provides them. Keep supplier editing and blocked/preferred actions behind actual permissions and confirmation. Show relevant invoice history when the current detail route supplies it.

**Exclude:** The desktop statement reconciliation prototype is not an implemented reconciliation workflow; the statement endpoint is read-only. Do not design statement matching actions, bank detail verification, external sanctions/VIES screening, compliance claims, or a supplier self-service portal. Do not label a supplier “verified” without a verified provider-backed state.

### H. Purchase orders and receipts

**Goal:** Let AP staff find a PO and review receipt/matching evidence related to an invoice.

**References:** `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_receipts_evidence_1`, `purchase_orders_receipts_evidence_2`, and `purchase_orders_record_goods_receipt_modal`.

**Design:** PO list cards show PO number, supplier, currency/amount, dates, and open/closed status when returned. Detail presents matching lines and available receipt evidence in a readable vertical sequence; connect to the related invoice where supported. A goods-receipt form may be included only for users with the appropriate action access and must show validation and server-confirmed results.

**Exclude:** No procurement sourcing/request/approval, inventory management, receipt import, receipt update/delete, or matching tolerance editor. The matching tolerance configuration shown in Stitch has no verified UI/API contract for this flow.

## 5. Desktop Stitch reference map

Use reference PNGs and `code.html` only to understand existing content groupings, labels, and workflow intent. They are not responsive specifications and their static controls should not be copied as proof of functionality.

| Mobile group | Existing reference slugs |
|---|---|
| A. Work Queue | `work_queue_invoices`, `work_queue_exceptions`, `work_queue_approvals`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_approvals_history_modal`, `work_queue_claim_group_approval_modal` |
| B. Invoice queue | `work_queue_invoices` |
| C. Invoice detail | `invoice_detail_ap_processing`, `invoice_detail_ap_processing_simplified`, `invoice_detail_line_items_gl_coding_distribution`, `invoice_detail_tier_2_approval_audit_trail`, `invoice_detail_approved_erp_synchronized` |
| D. Exceptions | `work_queue_exceptions`, `invoice_detail_waive_match_exception_modal` |
| E. Approvals | `work_queue_approvals`, `work_queue_approvals_overdue_escalation_queue`, `work_queue_approvals_zero_state_history`, `work_queue_approvals_history_modal`, `work_queue_claim_group_approval_modal` |
| F. Intake | `invoice_upload_intake_hub`, `invoice_intake_active_batch_upload_ocr_ingestion`, `invoice_intake_duplicate_conflict_resolution_drawer`, `invoice_intake_forwarding_security_settings_modal`, `invoice_intake_rotate_email_address_confirmation` |
| G. Suppliers | `suppliers_directory`, `suppliers_directory_add_supplier_master_modal`, `suppliers_directory_blocked_compliance_held_vendor_profile_drawer` |
| H. Purchase orders | `purchase_orders_goods_receipts_register_grns`, `purchase_orders_receipts_evidence`, `purchase_orders_receipts_evidence_1`, `purchase_orders_receipts_evidence_2`, `purchase_orders_record_goods_receipt_modal` |

The exports are not a consistent set of mobile artboards; image dimensions vary. Treat them as desktop/reference exports and create new phone layouts in Stitch rather than scaling or shrinking the existing canvases. The Stitch project contains additional mock concepts (payments, statements, disputes, intake operations, tolerance configuration, and provider operations); these are deliberately excluded unless separately validated and approved.

## 6. API and product limitations to show in Stitch notes

- **No unified queue contract:** invoice, exception, and approval data are separate resources. No combined count, cross-resource sorting, `next_action`, assignment, queue age, or global search.
- **Invoice summary scope:** summary totals are portfolio figures in reporting currency and have a date window. `open_invoices` is not a count of user tasks. Do not present it as a queue count.
- **Invoices:** real pagination is offset-based. Display original amount and currency separately from any reporting-currency amount. Keep computed status and AP stage distinct.
- **Exceptions:** a paginated cursor endpoint exists, but current frontend consumption uses a legacy array endpoint. Do not imply the mobile client has pagination until integrated.
- **Approvals:** visible tasks are user-scoped; no approver display names or workspace-wide task count. Claim is conditional on group eligibility. Current frontend may calculate overdue status locally.
- **Invoice detail:** distinguish document processing, AP stage, exception state, approval state, and ERP sync state. Do not imply fields/actions exist just because they appear in a prototype.
- **Intake:** no durable batch history/controls or operations console for quarantine, allowlist/security, DLQ, or worker control.
- **Suppliers:** no dedicated statement-reconciliation workflow or verified external compliance/bank checks.
- **Purchase orders:** list/detail APIs return purchase-order headers with offset pagination; the matching API returns linked receipt records and their available receipt lines. There is no purchase-order line-item response or reverse query that returns invoices associated with a purchase order, so the UI cannot claim a complete PO-to-invoice relationship or show direct line variance. Reference-document upload/conversion exists, but a standalone manual receipt-create/update contract is not verified. Tolerance administration is not a confirmed flow. Backend follow-up: expose PO lines and tenant-scoped related invoice IDs/details if those relationships must be navigable from PO detail; confirm a receipt write contract before presenting a manual receipt form.
- **Payments and reporting:** AP aging returns five due-date buckets and supplier-aggregated balances, with invoice date, status, supplier, search, original-currency, and reporting-currency filters. It does not return supplier-level invoice IDs or support paging/snapshot export. AP summary supplies monthly billed/paid amounts and top-vendor exposure. The generic insights service mixes AP with receivables and cash estimates, so AP insights must use the AP dashboard endpoints until an AP-only insight contract exists. The payment authorization queue is read-only status data, not a transfer or confirmed payment ledger; there is no global payment-instruction/history endpoint. Do not implement payment execution, bank custody, unsupported SEPA/XML export, or aging snapshot export.

Where the design needs a field or action not listed above, put it in a clearly marked “API/decision gap” note rather than inventing a response field or pretending it works.

## 7. Stitch generation and review sequence

1. **Generate A first:** establish the mobile shell, navigation, typography, surface, status, filter, and row/card patterns. Review it as the visual foundation before generating other groups.
2. **Generate B:** prove financial scanability, filter behavior, list states, and back-to-list continuity.
3. **Generate C:** establish the long-form invoice review hierarchy and evidence-first decision pattern.
4. **Generate D and E:** reuse queue and detail patterns; validate reason capture, permissions, independent history, and human decision safeguards.
5. **Generate F:** design per-file upload and authorized email settings using real intake states.
6. **Generate G and H:** reuse list/detail/form patterns, keeping statement and tolerance prototypes out of scope.
7. **Review all eight together:** check shared navigation, status vocabulary, financial formatting, touch targets, keyboard/screen-reader semantics, narrow widths, reduced motion, and back/return context. Verify each depicted control maps to an existing supported action or is labeled as a future gap.

Use one consistent organization, supplier, invoice, currency, and status set across example screens. Keep sample data explicitly illustrative. Generate only the listed eight groups; do not spend Stitch credits on excluded mockups or duplicate concepts. Product-owner review and approval is required before these designs are treated as approved or additional mobile implementation begins.

## 8. References inspected

- Product audit: product scope, information architecture, workflows, page requirements, API/UI mapping, and design recommendations.
- Design references: `docs/design/README.md`, `docs/design/AP_WORKFLOW_UX.md`, current design system, and Work Queue Stitch reference.
- Stitch source: 86-screen API/screen audit and existing static exports in `docs/design/stitch/invoiai-enterprise-work-queue/`.
- Current frontend: app routes, dashboard layout, AP queue, invoice/AP processing, upload, suppliers, purchase orders, approval and exception API clients, design tokens, and state components.
- Engineering guidance: repository and frontend `AGENTS.md` plus current continuation/phase documentation.

These are static source reviews; this brief does not claim runtime or end-to-end validation of every UI path.
