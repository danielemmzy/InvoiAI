# Desktop workflow coverage

This compares supported product workflows with inspected desktop Stitch exports and actual route/API evidence. “Covered” means a visual reference exists for the named step, not that the prototype action is implemented or API-supported.

| Workflow and step | Existing Stitch references | Route / implementation | Supported evidence and gap |
|---|---|---|---|
| Work Queue: review invoice queue | `work_queue_invoices` | `/dashboard/work-queue` | Queue API exists. Search/filter/page states depend on supported query contract; loading/error/filtered-empty variants are not all represented. Keep queue counts independent. |
| Work Queue: exceptions | `work_queue_exceptions` | `/dashboard/work-queue`, `/dashboard/ap/exceptions` | Exception queue and resolve/waive APIs exist. Investigation context and stale/failure/permission results need applicable variants. |
| Work Queue: approvals | approvals, overdue, history, zero-state, claim modal | `/dashboard/approvals` | Pending/overdue/history/decision and group claim are present. Reassignment is not available; do not imply it. |
| Invoice intake: select/upload | `invoice_upload_intake_hub` | `/dashboard/upload` | Upload API exists; design covers entry. Invalid file, network failure, duplicate, partial success and retry should be represented as states where supported. |
| Intake: processing/OCR | active batch, drawer, extraction failure | `/dashboard/upload`, `/dashboard/document/[id]` | Per-document processing/intelligence exists. A durable batch monitor/pause-resume lifecycle is not established. |
| Intake: duplicate conflict | duplicate resolution drawer | `/dashboard/document/[id]` or upload context | Existing duplicate resolution capability exists; ensure conflict identity and outcomes reflect actual API. |
| Document Intelligence: inspect/correct extracted data | manual extraction workbench variants, OCR repair modal | `/dashboard/document/[id]` | Extraction/correction capabilities exist. Source preview availability is signed/expiring; save, validation, confidence and failure states should use actual response fields. |
| AP processing: code invoice | detail, simplified, line/GL distribution | `/dashboard/document/[id]/ap-processing` | Invoice/line/GL coding exist. AI suggestions remain recommendations; human authorization is required. |
| AP processing: match evidence | detail, receipt evidence, variance/tolerance designs | `/dashboard/document/[id]/ap-processing`, PO routes | PO headers and receipt evidence exist. Direct PO-line comparison/tolerance evaluation is not fully established; no fabricated variance. |
| AP processing: exceptions and approval history | waiver, rejection, tier-2/audit, approved/synced variants | AP processing route | Workflow history is supported. A general invoice audit-log API is unavailable. Waive/reject require permission and recorded reason as applicable. |
| AP processing: submit/continue | AP detail variants | AP processing route | Workflow transitions exist; preserve return target, saved work and stage state. Confirmation and failed transition states need accurate variants. |
| Supplier management: list/create | directory, add supplier modal | `/dashboard/vendors` | Supplier read/create supported. Empty, validation, duplicate, permission and failed-save states are not all visible. |
| Supplier management: detail/history | blocked profile drawer, statement reconciliation | `/dashboard/vendors/[vendorId]` | Vendor detail route exists. Statement screen is conditional/read-only; no reconciliation/import backend capability. External verification claims unsupported. |
| PO and receipt evidence | PO/GRN register, receipt modal, evidence variants | `/dashboard/purchase-orders`, `/dashboard/purchase-orders/[id]` | PO headers and receipt read/create exist. Missing receipt, validation and save failure should be represented. No mobile receiving or invented line variance. |
| Accounting connection/sync | connect modal, sync hub, live logs, recovery designs | `/dashboard/settings/accounting`, `/integrations` | Xero/QBO code exists; shared sync-history/retry contract belongs to Ticket 39. Sage is product-scoped but separate provider evidence was not verified here. |
| Payment instruction/status | instruction generation, manual status, remittance, SEPA, exception variants | `/dashboard/ap/payments` | Prepare/export and customer-reported status are in scope. No transfer execution, custody, verified settlement, or persistent payment batch unless D12 Option B is approved. |
| AP aging/insights | aging insights, empty/filter, deep dive, snapshot | `/dashboard/ap/aging`, `/dashboard/insights` | Aging/insight APIs exist. Snapshot and delinquency risk are conditional. Display freshness/filter states only where returned. |
| Rules/COA/admin | AP rules, threshold, simulator, COA, manual override, conflict, flags | settings/COA routes | Rules and COA exist. Simulation and conflict-resolution APIs are not established; mark as blocked rather than functional. |
| Authentication/workspace | login/signup/forgot/MFA/onboarding/workspace refs | `/(auth)/*`, `/onboarding`, `/workspace` | Email/password, OTP, Google/TOTP and workspace flow are supported in scope. FIDO2 and generic enterprise SSO are not. Reset and email verification deserve explicit desktop state references if absent. |

## Cross-workflow requirements

- Render API-backed loading, populated, empty, failure, retry, stale/concurrent and permission states only where meaningful.
- Keep exception, approval and invoice counts distinct.
- Do not let AI perform financial decisions.
- Preserve workspace context, permissions and return navigation.
- Designs containing unsupported prototype data/actions remain references only until actual contracts support them.
- No mobile or tablet design work is included.
