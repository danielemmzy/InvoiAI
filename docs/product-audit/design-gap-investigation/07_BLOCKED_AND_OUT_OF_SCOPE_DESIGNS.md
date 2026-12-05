# Blocked and out-of-scope designs

This document prevents prototype concepts from being mistaken for approved product capability. “Blocked” means design and implementation must wait for a capability or product decision. “Out of scope” means no design should be created for the AP desktop product under current direction.

## Blocked or conditional

| Prototype concept / workflow | Why blocked | Exact boundary / next condition |
|---|---|---|
| Sender-domain allowlist and intake security administration | Allowlist/security configuration and policy APIs are not established; sender allowlisting must not bypass malware scan, authentication policy, or quarantine | Require backend/API contract and security acceptance; preserve existing secure ingestion boundary |
| Quarantine release, quarantine administration, DLQ management | Administrative APIs and operational policy are not established | Do not show release/delete/retry controls as live until APIs and permissions exist |
| Worker congestion, pause/resume, persistent batch monitor | Worker operations and durable batch lifecycle not established | Keep per-document processing state distinct; require operational contract before design activation |
| Coding rule simulator | Simulation endpoint not established | Show only configured rules/current coding capability until simulation is available |
| COA ERP conflict resolution | Conflict-resolution flow/API not established | Do not design actionable resolution until conflict payload and mutation contract exist |
| Supplier statement reconciliation/import | Reconciliation behavior and APIs not established; existing statement view is read-only | Keep statement view read-only; await explicit scope/contract decision |
| Payment batch lifecycle/history | D12 unresolved; Ticket 31 interim scope permits deterministic export groupings only | No persistent batch resource, lifecycle, membership management, or batch history unless D12 Option B is approved |
| Aging report immutable snapshots | Snapshot persistence/export semantics conditional | Use current report output only; await decision and API |
| Delinquency-risk scoring | No verified supported risk model/API | Do not imply risk prediction or automated prioritization |
| Vendor dispute workflow | Dispute ownership/process decision and API are not established | Do not model dispute state/actions until scope and data contract are approved |
| Approval reassignment | Direct pending-step reassignment is not supported; delegation is distinct | Do not show “reassign approval” as an action; preserve delegation semantics only where supported |
| ERP sync recovery/retry | Shared history/retry contract is owned by Ticket 39; provider tickets consume it | Do not duplicate retry semantics or claim provider success without evidence |
| Billing price/allowance details | Final prices, invoice allowances, add-on rates/proration unresolved | Use only confirmed plan/seat structure; no invented monetary amounts or limits |
| FIDO2 hardware key | Not supported by current auth implementation/product boundary | Exclude as operational feature despite export |
| Generic enterprise SSO | No approved provider/implementation | Exclude as working flow |
| Unsupported Sage evidence/provider-specific claims | Provider verification is external and separated from this design audit | Do not assert connection/sync state absent verified implementation evidence |

## Out of scope for current AP desktop product

| Concept | Reason |
|---|---|
| Accounts receivable lifecycle | Product is AP-first; no AR lifecycle |
| Vendor portal/self-service and bank-detail collection | Explicitly deferred from MVP |
| Payment execution, custody, bank transfer, verified settlement | InvoiAI prepares instructions and may record customer-reported status; it does not transfer funds |
| SEPA payment-file execution or sanctions/bank screening claims | Unsupported external/provider capability and outside payment boundary |
| Automatic AI approval/rejection/waiver/posting | Humans retain financial authority |
| Automatic sanctions, tax, VAT advisory, bank or supplier verification | No verified integration or approval for claims |
| Personal finance in AP shell | Explicitly excluded and must not mix with business AP |
| Mobile receiving, barcode scan, inventory integration | Explicitly deferred |
| PO authoring/procurement request workflow | Outside current AP scope |
| Unsupported SAP/NetSuite/provider availability | Do not infer providers from prototype screens |
| Tablet-specific layouts | User requested desktop coverage first and dedicated mobile Stitch designs later; no tablet design requested |

## Product decisions still affecting design

- D12: whether persistent payment batch resource/lifecycle/history is approved (Option B) or excluded under the deterministic-export-grouping interim boundary.
- Whether `/dashboard/ap` is a distinct AP control center or should be consolidated with another overview destination.
- Whether the general `/dashboard/settings` and `/integrations` routes are distinct pages or navigation aliases.
- Final billing amounts, allowances, add-ons and proration.
- Supplier statement reconciliation and vendor dispute workflow scope.
