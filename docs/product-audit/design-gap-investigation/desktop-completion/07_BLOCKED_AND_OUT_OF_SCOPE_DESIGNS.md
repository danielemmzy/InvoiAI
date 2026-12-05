# Blocked and out-of-scope designs

This document prevents prototype concepts from being mistaken for approved product capability. **Blocked** means wait for capability or product decisions. **Out of scope** means do not design it for the current AP desktop product.

## Blocked or conditional

| Prototype concept / workflow | Why blocked | Boundary / next condition |
|---|---|---|
| Sender-domain allowlist and intake security administration | Allowlist/security configuration APIs are not established | Require backend contract and security acceptance. Allowlisting never bypasses malware scanning, authentication policy, or quarantine requirements. |
| Quarantine release, quarantine administration, DLQ management | Administrative APIs and operational policy are not established | Do not show release/delete/retry controls as live until APIs and permissions exist. |
| Worker congestion, pause/resume, persistent batch monitor | Worker operations and durable batch lifecycle are not established | Keep per-document processing status distinct; require an operational contract first. |
| Coding-rule simulator | Simulation endpoint not established | Show only configured rules/current coding capability until simulation exists. |
| COA ERP conflict resolution | Conflict-resolution flow/API not established | Wait for conflict payload and mutation contract. |
| Supplier statement reconciliation/import | Reconciliation behavior and APIs are not established; existing statement view is read-only | Keep any existing statement view read-only pending scope and API decision. |
| Payment batch lifecycle/history | D12 unresolved; Ticket 31 interim scope is deterministic export groupings only | No persistent batch resource, lifecycle, membership management, or batch history unless D12 Option B is approved. |
| Aging report snapshots | Snapshot persistence/export semantics are conditional | Use current report output only pending decision/API. |
| Delinquency-risk scoring | No verified supported model/API | Do not imply risk prediction or automated prioritization. |
| Vendor dispute workflow | Dispute ownership/process decision and API are not established | Wait for scope and data contract. |
| Approval reassignment | Direct pending-step reassignment is unsupported; delegation is distinct | Do not show “reassign approval” as an action. |
| ERP sync recovery/retry | Ticket 39 owns shared sync history/retry contract; provider tickets consume it | Do not duplicate retry semantics or claim provider success without evidence. |
| Billing price/allowance details | Prices, invoice allowances, add-on rates and proration are unresolved | Use only confirmed plan/seat structure; no invented monetary amounts or limits. |
| FIDO2 hardware key | Not supported by current auth implementation/product boundary | Exclude as an operational feature despite the export. |
| Generic enterprise SSO | No approved provider/implementation | Exclude as a working flow. |
| Provider-specific unsupported claims | Provider verification is external and separate from this design audit | Do not assert connection/sync state without verified implementation evidence. |

## Out of scope for current AP desktop product

| Concept | Reason |
|---|---|
| Accounts receivable lifecycle | Product is AP-first; no AR lifecycle |
| Vendor portal/self-service and bank-detail collection | Explicitly deferred from MVP |
| Payment execution, custody, bank transfer, verified settlement | InvoiAI prepares instructions and may record customer-reported status; it does not transfer funds |
| SEPA payment execution or sanctions/bank-screening claims | Unsupported capability and outside payment boundary |
| Automatic AI approval/rejection/waiver/posting | Humans retain financial authority |
| Automatic sanctions, tax, VAT advisory, bank or supplier verification | No verified integration or approval for claims |
| Personal finance in AP shell | Explicitly excluded and must not mix with business AP |
| Mobile receiving, barcode scan, inventory integration | Explicitly deferred |
| PO authoring/procurement request workflow | Outside current AP scope |
| Unsupported SAP/NetSuite/provider availability | Do not infer providers from prototype screens |
| Tablet-specific layouts | Desktop is the current design scope; dedicated mobile Stitch work is deferred |

## Decisions affecting design

- D12: whether persistent payment-batch resource/lifecycle/history is approved (Option B) or excluded under the deterministic-export-grouping interim boundary.
- Whether `/dashboard/ap` is a distinct AP control center or should be consolidated with another overview destination.
- Whether `/dashboard/settings` and `/integrations` are distinct destinations or aliases.
- Final billing prices, allowances, add-ons and proration.
- Supplier statement reconciliation and vendor dispute scope.
