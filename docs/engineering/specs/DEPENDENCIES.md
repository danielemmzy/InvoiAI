# Capability dependency overview

This graph describes backend capability order only. It does not authorize implementation or imply a new ticket.

```mermaid
flowchart TD
  I[10 Cross-cutting integrity] --> Q[01 Queue and approvals]
  I --> P[02 Invoice processing, coding and exceptions]
  I --> D[03 Intake, documents and operations]
  I --> S[04 Suppliers]
  I --> M[05 PO, receipts, matching and tolerances]
  I --> C[06 COA and coding rules]
  I --> E[07 Accounting integrations and recovery]
  I --> Y[08 Payment instructions]
  I --> R[09 AP reporting]
  I --> A[11 Organization access]
  A --> Q
  D --> P
  S --> E
  C --> P
  C --> E
  M --> P
  M --> E
  P --> Q
  P --> E
  P --> Y
  Q --> R
  E --> R
```

## Required gates

1. **Schema/runtime reconciliation:** inventory every relevant table, checked-in creation/alter migration, RLS policy, repository query, and deployed-schema evidence. Resolve the `matching_tolerances` table discrepancy before relying on configurable rules.
2. **Authorization/audit baseline:** validate organization context, role capabilities, SOD, audit event coverage and worker/storage/provider tenant propagation (specs 10–11).
3. **Core document pipeline:** establish reliable intake state and recoverability (spec 03), then invoice lifecycle/coding/exceptions (spec 02).
4. **Reference data and deterministic checks:** supplier and COA contracts (specs 04/06), then PO/receipt allocation and tolerance semantics (spec 05).
5. **Approval and operational queues:** use existing cursor queues and human decision policy (spec 01) after core statuses are stable.
6. **Provider write-back:** provider scope is Xero, QuickBooks Online and Sage Accounting. Proceed only after each provider's integration capability and test evidence are verified (spec 07; Sage uses a trial business under ADR 0001).
7. **Payment instructions and reporting:** conform to explicit no-execution boundary (spec 08); derive reporting from stable status definitions (spec 09).

No API in these specifications requires or implies a frontend redesign. Existing frontend consumers can be planned separately after the API contract and decisions are approved.
