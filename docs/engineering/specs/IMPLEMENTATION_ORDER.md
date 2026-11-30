# Proposed implementation sequence

This sequence is for later planning. It is not an implementation ticket list; existing ticket numbers are cross-references only. Resolve the decisions in `OPEN_DECISIONS.md` before starting dependent work.

| Order | Capability | Why here | Existing proposal cross-reference |
|---:|---|---|---|
| 0 | Schema, migration, RLS and runtime reconciliation | Prevent specs from relying on tables/services absent from the checked-in schema; establish security gates | 1–6, 33 |
| 1 | Cross-cutting integrity, organization access and audit coverage | Required by every financial mutation, worker, export and provider callback; includes role, authority, delegation and SOD policy | 1–6, 23, 33 |
| 2 | Intake/document lifecycle and operational recovery | Supplies durable, secure documents and honest processing state | 15–18, 33 |
| 3 | Supplier master and COA/coding rules | Reference data needed by invoice review; provider sync can follow | 19–20 |
| 4 | PO, receipt allocation and matching tolerance persistence/API | Core launch matching depends on verified schema, partial allocations and deterministic rules | 21–22 |
| 5 | Invoice processing, coding and exception mutations | Depends on documents, reference data and matching; defines approval-ready state | 15–18, 20, 22 |
| 6 | Approval/queue contract hardening | Existing pagination/claim/history can be aligned after invoice state and authorization invariants | 23, 33 |
| 7 | Provider-specific accounting write-back/recovery | Scope is approved for Xero, QuickBooks Online and Sage; requires provider implementation evidence, customer selection and complete approved-bill state | 24–30 |
| 8 | Payment instruction boundary hardening | Reconcile current provider-oriented code with prep/export/customer-reported product boundary | 31, 33 |
| 9 | AP reporting/aging contract hardening | Relies on stable lifecycle, sync, approval and customer-reported payment states | 32 |

## Gates for advancing

- API contract and migration source agree; if production schema differs, record evidence and resolve before implementation.
- Permission matrix, tenant isolation and audit event requirements are testable.
- Each proposed route is checked against existing router/client contracts to avoid duplicate endpoint families.
- Provider work has contract and environment-specific evidence: Xero/QuickBooks sandbox and Sage trial business under ADR 0001. Manual workflow remains available.
- Frontend route integration is a later, separate task; Stitch prototypes alone are not acceptance criteria for backend scope.
