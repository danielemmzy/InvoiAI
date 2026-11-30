# Backend/API gap summary

Source review covered the screen audit, FastAPI routers/services/repositories/schemas, migrations, tests, current API clients, roadmap and existing AP MVP planning docs. Findings mean checked-in source only, not deployed-state verification.

## Existing capability — retain and verify contracts

- **Queues/approvals:** invoice dashboard, exception queue pagination, approval queue pagination, overdue list, approval history, decision and group claim. Frontend wrappers still use some legacy list contracts. No combined work queue should be added.
- **Invoice processing:** upload/capture/analyze/OCR/retry, AP prepare/select/run/submit/status, coding reads/line updates/approval, exception resolve/waive and approval history.
- **Intake:** single/batch upload, email forwarding address and rotation/inbound, duplicate conflict response, file scanner/quarantine storage behavior, email idempotency/rate-limit migrations, per-document retry.
- **Suppliers:** master CRUD, block/preferred operations, read-only statement and document requests. No evidence of external compliance/bank-verification provider.
- **PO/receipts/matching:** PO CRUD, receipt list/create, line-aware deterministic match service; receipt/allocation migrations are present.
- **COA/accounting:** COA CRUD/seed/sync; coding-rule list/create; tax mappings. Do not confuse approval rules with coding/matching rules.
- **Integrations:** QuickBooks Online/Xero connection routes, vendor sync and disconnect; AP bill creation route. No audited Sage/SAP/NetSuite routes, sync attempt history/retry contract, or proof of live provider success.
- **Payments/reporting:** instruction lifecycle/events and queue/evaluation routes, summary/invoice/top-vendor/aging, insights. These require boundary verification; route presence does not authorize money movement or prove report semantics.
- **Cross-cutting:** org context, permission dependencies, numerous RLS migrations, selected audit helpers, append-only payment events, and selected tests exist. Coverage is not demonstrated end-to-end for every table/job/export.
- **Team and organization access:** member invitation/removal/role/approval-limit routes, authority/delegation/role/SOD APIs, AP groups and workspace routes exist. Their permission lifecycle and financial side effects are specified in spec 11; audit completeness and some route contracts remain to be verified.

## Improvements to existing APIs

1. Align exception and approval consumers with existing paginated queue response contracts while preserving legacy compatibility until separately migrated.
2. Add consistent optimistic concurrency/idempotency to critical capture, coding, exception, approval and provider mutations where currently absent.
3. Make lifecycle state, retryability, stage timestamps and error codes consistent across upload/OCR/AP/provider sync.
4. Verify and enforce consistent permission, org scoping, audit and error semantics across handlers and background work.
5. Restrict payment routes/workers/webhooks to the approved preparation/export/customer-reported status scope.
6. Clarify provider write-back status/recovery using provider-specific evidence rather than mock UI claims.
7. Verify PO and goods-receipt partial allocation constraints are actually used by runtime services, not only defined in migrations.

## Genuinely missing or unverified API/data capabilities

- **Matching tolerances:** runtime service queries tenant tolerance rows and applies precedence/defaults; no tolerance CRUD or query endpoint was found, and checked-in migrations/schema do not create the table. This is a runtime/schema discrepancy, not simply “no matching code.”
- **Persistent intake operations:** no event/quarantine list, quarantine review/release, domain allowlist API, or documented SPF/DKIM state API.
- **Persistent batch operations:** upload batch endpoint exists; no durable batch status resource, per-batch retry status, worker telemetry or pause/resume API found.
- **Coding-rule lifecycle:** no rule update/delete/simulation API found.
- **Supplier statements:** read-only statement endpoint; no statement import/reconciliation action.
- **ERP recovery:** no sync-attempt history/retry API or provider-specific operation telemetry found; only QuickBooks Online/Xero routes observed.
- **Invoice reassignment/escalation:** no direct pending approval reassignment or escalation mutation; claiming and delegation exist but are distinct.
- **Approval due dates:** overdue filtering uses nullable step `due_date`; no configurable SLA policy API was found. The upstream date calculation/default remains unverified.
- **Reporting:** no audit snapshot export or delinquency-risk service; both are outside confirmed roadmap scope unless decision changes.
- **Tenant assurance:** code review cannot prove deployed schema/RLS, all org predicates, storage policies, worker authorization or provider callback tenancy. Must verify as a gate.

## Excluded despite Stitch presence

Authentication/onboarding screens, SAML/FIDO2, supplier portal, procurement request authoring, bank custody/transfer execution, SEPA/XML transfer, sanctions/bank/tax verification, advanced delinquency risk, unsupported ERPs, and architecture-map screens are not backend requirements under current scope.

## Existing planning crosswalk

The existing proposal already covers the major workstreams in Tickets 1–6 and 15–33. This specification set adds contract-level clarification and verified source findings; it intentionally creates no tickets and does not modify the proposal. Use the ticket numbers listed in each spec when the owner later approves ticket refinement.

The [screen crosswalk](SCREEN_CROSSWALK.md) maps all 86 coded screens and the two standalone authentication screenshots to a capability, current API support, proposed delta, or explicit exclusion/reference-only disposition.
