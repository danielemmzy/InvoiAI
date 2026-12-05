# Desktop UI state gap matrix

“Design gap” is distinct from “implementation gap.” API capability is summarized from the product audit and inspected frontend contracts; a prototype alone is not evidence. Priority: P0 launch workflow, P1 supporting workflow, P2 conditional/administrative.

| Screen/workflow | Required state | Stitch coverage | Frontend coverage (route/source review) | API evidence / limitation | Gap and action | Priority |
|---|---|---|---|---|---|---|
| Work Queue | Loading, refresh, populated, empty, filtered-empty, failure/retry | Populated and approval zero state; not full state set | Route implemented; exact behavior is implementation-specific | Queue APIs | Add variants to existing queue reference where missing; no new screen | P0 |
| Work Queue | Search, filters, pagination, preserved context | Populated only | Implemented controls must remain contract-backed | Search/pagination support varies by endpoint | Verify supported params; do not imply unsupported pagination | P0 |
| Work Queue | Separate invoice/exception/approval counts | Separate screens | Independent data sources | Separate queue endpoints | No universal combined count; audit implementation | P0 |
| Document Intelligence | Upload handoff, processing, extraction success | Upload and active batch references | `/dashboard/document/[id]` exists | Per-document lifecycle supported; no persistent batch controls | Add states to existing references; batch monitor remains blocked | P0 |
| Document Intelligence | Low confidence, incomplete fields, manual correction | Manual workbench variants | Route exists | Only actual confidence/field data may render | Missing state design if fields are supported; use actual payload | P0 |
| Document Intelligence | Preview unavailable/expired, OCR failure, retry | Failure/repair references partial | Route exists | Signed source URL can expire; retry capability varies | Add preview/error/retry variants consistent with actual operations | P0 |
| Document Intelligence | Save validation, saving, save error/success, handoff | Not fully represented | Existing form behavior varies | Correction/save/workflow APIs | State variant gap; no fabricated success | P0 |
| AP processing | Populated detail, line items, GL coding | Detail and line/GL references | Route implemented | Invoice/line/GL API | Covered for core visual state; state outcomes partial | P0 |
| AP processing | Suggested code vs human decision | GL reference | Coding panel exists | Coding suggestion is not approval | Ensure pending/saved states distinguish suggestion from accepted code | P0 |
| AP processing | Missing PO/receipt evidence, match unavailable | Receipt evidence references | Detail route exists | PO headers and receipts; no established PO-line comparison | Add empty/missing evidence variant; exclude unsupported variance | P0 |
| AP processing | Exception resolve, waive reason, stale, permission, failure | Waiver and rejection references | Exception actions exist | Resolve/waive APIs | Add distinct confirmations and results; do not merge resolve and waive | P0 |
| AP processing | Approval history, submit readiness, failure, saved state | Tier-2/audit and approved variants | Workflow history and transitions exist | Approval history supported; no general audit API | Add state variants using workflow events only | P0 |
| Exceptions | Queue empty/loading/error/no search results | Queue reference only | `/dashboard/ap/exceptions` exists | Exception queue API | Missing applicable variants; existing design state extensions | P0 |
| Exceptions | Investigation evidence and correction/re-evaluation | Detail/waiver refs partial | Exception route exists | Existing exception fields/actions | Determine exact payload context; no invented fields | P0 |
| Approvals | Empty, overdue, history, claim | Dedicated references exist | `/dashboard/approvals` exists | Pending/overdue/history/group claim supported | Core design exists; add stale/concurrent/failure/permission outcomes | P0 |
| Approvals | Reject reason, decision confirm/result | Rejection/detail refs | Decision flow exists | Human decision APIs | State coverage partial; add variants to same workflow | P0 |
| Approvals | Reassignment | Drawer reference | Not implemented as action | Direct pending-step reassignment unavailable; decision gate | Block design/action | Blocked |
| Upload | Invalid file, uploading, partial failure, completed | Upload/active/completed refs | Upload route exists | Upload/document status supported | Add state variants; distinguish per-file status from persistent batch | P0 |
| Intake administration | Allowlist, quarantine, DLQ, pause/resume | Many references | Admin routes/actions not established | Security/admin/worker controls missing | Keep only design references; no functional screen claim | Blocked |
| Suppliers | Directory populated, empty, add validation/save fail | Directory/add modal | Vendor routes exist | Supplier read/create | Add state variants to existing refs | P1 |
| Supplier detail | Profile, AP history, blocked/held | Blocked drawer only | Detail route exists | No verified external compliance checks | Ordinary profile design may be missing; blocked state only if backend says so | P1 |
| Supplier statements | Reconciliation/import/matching | Statement design | Read-only statement data; reconciliation unsupported/conditional | No reconcile/import contract | Block all reconciliation actions pending decision/API | Blocked |
| PO/receipts | Empty, no linked PO, no receipts, create validation/success/failure | Register/modal/evidence refs | List/detail routes exist | Receipt read/create supported; direct line comparison unverified | Add supported states; don't fabricate variance | P1 |
| Integrations | No provider, connect, connected, expired, reconnect/disconnect | Connect/sync references | Settings routes exist | Provider-specific status APIs; shared sync history/retry contract pending | Existing references partial; defer unsupported sync recovery claims | P1 |
| Payments | Prepare, prepared, manual handoff, customer status absent/recorded | Instruction/status refs | Payment page exists | Instruction export/status supported; no bank execution | Keep in-scope states, exclude SEPA execution | P1 |
| Payments | Persistent batch lifecycle/history | Batch design | No approved implementation | D12 Option B not approved; Ticket 31 interim deterministic grouping only | Block lifecycle design | Blocked |
| Aging/insights | Populated, zero/filter, loading/error, freshness/export | Aging and zero-state refs | Reports routes exist | Basic aging/insights APIs; snapshots conditional | Existing designs partial for operational states | P1 |
| Billing | Pricing/usage/plan state | No exact reference | Billing route exists | Price/allowance decisions unresolved | Missing but decision-gated; no invented prices | Blocked |
| Auth | Reset form, email OTP verification, invalid/expired/rate limited | Login/forgot/MFA references; not exact reset/verify | Routes exist | Auth endpoints supported | Missing desktop variants; email verification distinct from MFA | P1 |
| Auth | FIDO2 / generic SSO | References exist | Not supported | No provider/contract | Out of scope; do not implement from mockup | OOS |

Implementation columns are a route/source review, not a claim that browser-tested state coverage passed. The audit intentionally did not edit application code.
