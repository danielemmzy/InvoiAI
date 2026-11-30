# InvoiAI backend/API ticket split — review draft

> **Status:** Core Tickets 1–39 are documented in `docs/AP_MVP_TICKET_PROPOSAL.md` and await product-owner approval. Current phase is BACKEND/API ONLY. Tickets 40–44 are conditional only, remain outside that core backlog, and are not ready for implementation.
>
> This file preserves the descriptions and coverage notes for conditional Tickets 40–44, along with earlier review detail for Tickets 34–39. The proposed core backlog and acceptance-criteria transfers for Tickets 1–39 are in `docs/AP_MVP_TICKET_PROPOSAL.md`; they await product-owner approval. This is not a second specification and does not authorize implementation of conditional tickets.

## Proposed supplemental tickets

The provisional IDs from the prior review have been compressed to preserve the repository's sequential numbering convention: prior 34/35 remain 34/35, and prior 40–43 map to draft 36–39. The new conditional workflows introduced by this coverage check are draft Tickets 40–44.

| Draft ID | Title | Blocked by | Epic |
|---:|---|---|---|
| 34 | Verify matching schema and allocation runtime state | None | Matching foundation |
| 35 | Add tenant-scoped matching-tolerance storage and API | 34; decisions D1 and D2 | Matching foundation |
| 36 | Align approval due dates and escalation behavior | Existing Ticket 23; decision D9 | Approval reliability |
| 37 | Add tenant-scoped intake security, allowlist, and quarantine APIs | Existing Tickets 5 and 16; decision D5 | Intake security |
| 38 | Add durable batch progress and retry status | Existing Ticket 15; decision D6 | Intake operations |
| 39 | Add accounting sync history and recovery APIs | Existing Ticket 25 | Integration recovery |
| 40 | Add supplier statement import and reconciliation | Existing Ticket 19; decision D3 | Supplier workflows; conditional |
| 41 | Add point-in-time AP aging snapshot/export | Existing Ticket 32; decision D8 | Reporting; conditional |
| 42 | Add supplier dispute tracking workflow | Existing Tickets 18 and 19; decision D11 | Invoice/supplier workflows; conditional |
| 43 | Add operator-only intake worker and DLQ controls | Existing Tickets 5, 6, 16 and 38; decisions D6/D10 | Intake operations; conditional |
| 44 | Add persistent payment instruction batch lifecycle | Existing Ticket 31; proposed decision D12 | Payment operations; conditional |

Existing Ticket 22 will consume the tolerance contract from draft Ticket 35. Existing Tickets 26, 27 and 29 will consume the provider-neutral status/retry contract from draft Ticket 39; they are not prerequisites to build the generic API. Draft Tickets 40–44 are explicit conditional owners: they are blocked until the listed product decisions approve their scope. If a decision rejects a workflow, its screen is out of the MVP backend coverage commitment and the final backlog must say so.

## Draft ticket 34 — Verify matching schema and allocation runtime state

### Context

The matching service queries `matching_tolerances`, but source review found no checked-in creation migration or `backend/schema.sql` table definition. A tenant migration references the table conditionally. The `document_match_allocations` migration exists, but no backend application reference was found. Deployed database state remains unknown.

### Verified current state

The matching service reads scope, vendor, document type, quantity/price percentages, absolute amount tolerance and match mode; source defaults are quantity 5%, price 2%, amount 50. The allocation migration creates a tenant-protected table, but runtime use is unverified. No tolerance CRUD API exists.

### Goal and scope

Produce a source-backed evidence note that settles what can be established about the checked-in schema, runtime reads/writes, migration chain and any available non-production database. This is an investigation only; it must not change application code, schema, migrations or a database.

### Acceptance criteria

1. Inventory every checked-in definition, alteration, policy and index for both tables, with migration order and dependencies.
2. Trace the tolerance query and match allocation write/read paths through service, repository and tests; record exact fields and defaults.
3. If an authorized read-only non-production database connection is available, record catalog/RLS evidence and migration version. If not available, explicitly retain deployed existence as unknown and state what evidence is needed; do not infer it.
4. Run or specify a migration-backed integration check that proves the tolerance query and allocation persistence behavior; record results or the blocker.
5. Recommend whether to add/fix the tolerance migration and whether allocation persistence should be wired or the schema design revised. Do not implement that recommendation in this ticket.
6. Record the D1/D2 product decisions that the investigation cannot settle.

### Testing and verification

Review migration-chain checks and existing matching/receipt tests. No production connection, migration, or data mutation. Attach evidence to this investigation ticket when the final ticket files are created.

### Dependencies

None. Related specs: 05 and 10. Existing proposal cross-reference: Ticket 22 and foundation Ticket 3.

### Out of scope

Creating a migration, adding endpoints, changing matching logic, querying production, or selecting tolerance precedence on behalf of the product owner.

### Implementation notes

Investigate `MatchingService`, matching/receipt repositories, `backend/schema.sql`, migrations `20261012_tenant_isolation_rls_and_audit_indexes.sql`, `20261110_purchase_order_lines_and_atomic_receipts.sql`, `20261111_document_match_allocations.sql`, and matching/receipt tests.

## Draft ticket 35 — Add tenant-scoped matching-tolerance storage and API

### Context

Existing Ticket 22 already owns two-way/three-way matching and states that tolerances are configurable per organization and transaction. It does not define a tolerance persistence migration or configuration API. This ticket owns only the persistence and API contract; Ticket 22 owns match execution and must consume this ticket's effective rules.

### Verified current state

The matching service expects tolerance rows and applies vendor > document-type > organization precedence, but the table's checked-in creation migration is missing. D1 (scope/precedence) and D2 (tax tolerance) remain unresolved.

### Goal and scope

After Ticket 34 and product decisions D1/D2, administrators can read and change the approved matching policy for their organization, and matching consumers can retrieve one deterministic effective policy with its source/version.

### Proposed API surface

These routes do not exist today and must not be implemented until D1/D2 are resolved:

- `GET /api/v2/ap/matching/tolerances` — list configured rules and effective policy for the requested supported scope.
- `POST /api/v2/ap/matching/tolerances` — create a scoped rule.
- `PATCH /api/v2/ap/matching/tolerances/{id}` — update a rule with optimistic concurrency.
- `DELETE /api/v2/ap/matching/tolerances/{id}` — deactivate/remove a rule according to the approved history policy.

Candidate fields, subject to D1/D2: scope; optional vendor/document-type/transaction selector; Decimal quantity and price percentages; Decimal absolute amount tolerance; supported match mode; version and audit metadata. Requiredness, maxima, uniqueness, tax semantics and precedence must come from product decisions and the verified schema, not this draft.

### Acceptance criteria

1. Ticket 34 evidence is resolved and decisions D1/D2 are recorded before the persistence contract is frozen.
2. A versioned migration creates or reconciles the tolerance table, constraints, indexes and org RLS; down/forward migration behavior is documented and CI verifies the canonical migration chain.
3. Reads and writes resolve organization from server context, enforce an approved admin permission, and reject cross-tenant references without leaking existence.
4. API request/response schemas validate the approved fields using Decimal-safe financial types and return the configured rule plus effective rule/source/version.
5. Concurrent edits produce a conflict instead of silently overwriting a newer policy; all changes are auditable.
6. The service's documented effective-policy resolver is deterministic and has tests for every approved precedence boundary, defaults, invalid values and organization isolation.
7. Existing Ticket 22 consumes this effective-policy interface; it does not create a duplicate tolerance store or precedence implementation.
8. Tests cover route permissions, RLS, org isolation, invalid scope IDs, Decimal boundaries, optimistic concurrency, migration behavior and match-service integration.

### Dependencies

Blocked by draft Ticket 34 and product decisions D1/D2. Ticket 22 is a consumer and should be blocked by this ticket; Ticket 35 does not depend on Ticket 22's matching algorithm.

### Out of scope

Changing the matching algorithm, line allocation behavior, automatic approval, frontend settings, or assuming transaction-level overrides/tax tolerance before the decisions are made.

### Implementation notes

Investigate `MatchingService`, `APRunRequest`, AP exception/matching router patterns, migration/RLS conventions, audit service and queue pagination conventions.

## Draft ticket 36 — Align approval due dates and escalation behavior

### Context

The existing Ticket 23 includes approval limits, SOD, reapproval and overdue escalation, but does not specify the current mismatch between workflow dates, step dates and the scheduled worker. This ticket is a narrow correction after the product owner resolves D9.

### Verified current state

AP approval bridge sets the workflow due date to creation +2 days, workflow `escalation_due` to +3 days, and the first approval step due date to +2 days. The escalation worker runs every 15 minutes, selects pending steps whose step `due_date` is earlier than now, marks them `ESCALATED`, and notifies the existing approver; it does not reassign. Its query does not use workflow `escalation_due`. Payment approval sets workflow dates +2/+3 but creates steps without step `due_date`, so they may not enter step-level overdue processing. There is no configurable SLA API.

### Goal and scope

Implement the exact policy approved for D9 consistently across AP and payment approval workflows, queue overdue responses, and the escalation worker. Do not add configurable SLA settings unless D9 explicitly approves them.

### Acceptance criteria

1. D9 records the approved due-date and escalation timing semantics before behavior changes.
2. Every relevant pending approval step receives the approved due-date state; payment and AP workflows do not silently diverge.
3. Overdue listing and scheduled escalation use the same approved step/workflow time boundary and handle null dates consistently.
4. Automatic escalation records history/audit, sends the intended notification, is idempotent under retries, and does not reassign an approver unless separately approved.
5. `workflow.escalation_due` is either used consistently by the approved policy or is no longer presented as an operative deadline; no unused conflicting date remains without explanation.
6. Tests cover exact before/at/after deadline boundaries, null dates, AP and payment workflows, worker replay/concurrency, tenant scope, audit, and notification failure.

### Dependencies

Blocked by existing Ticket 23 and decision D9. No dependency on provider integration tickets.

### Out of scope

Configurable SLA policy, direct approver reassignment, customer-defined escalation matrices, or changing approval authority rules.

### Implementation notes

Review `APApprovalBridge`, `PaymentApprovalService`, `ApprovalStepRepository`, `ApprovalStepService`, `EscalationWorker`, `periodic_jobs`, approval queue repository/response and existing approval workflow tests.

## Draft ticket 37 — Add tenant-scoped intake security, allowlist, and quarantine APIs

### Context

The scanner and storage flow can quarantine files, but no tenant API lists quarantine records or releases them. Ticket 5 establishes private storage/scanning and Ticket 16 establishes forwarding-email intake. Release permissions are security-sensitive and unresolved in D5.

### Goal and scope

After D5 specifies actors and permissions, authorized tenant administrators can manage sender-domain allowlist entries and inspect quarantined intake records; authorized reviewers can release eligible documents only after required security checks. SPF/DKIM/DMARC are server-observed authentication evidence and policy outcomes, not customer-editable DNS settings. This ticket does not provide platform-wide DLQ controls.

### Proposed API surface

- `GET /api/v2/ap/quarantine` — cursor-paginated, org-scoped quarantine items with safe file metadata, source, reason, state, timestamps and retry/release eligibility.
- `GET /api/v2/ap/intake/events` — cursor-paginated intake events with safe outcome/error metadata.
- `POST /api/v2/ap/quarantine/{document_id}/release` — typed body with required reason and expected version; release re-runs the required scanner/policy gates.
- Proposed tenant-scoped allowlist read/create/update/deactivate operations under `/api/v2/ap/email-domains`; exact verbs and resource shape follow the D5-approved policy. Include read-only effective sender-authentication status for the forwarding address. These APIs do not change DNS or claim successful SPF/DKIM/DMARC configuration.

These are proposed routes, not current behavior. Do not expose raw email, raw documents, object paths, signed URLs or cross-tenant event data in list responses.

### Acceptance criteria

1. D5 defines who may administer sender domains, inspect/release quarantine, and the allowed states; configuration changes are admin-only and release requires the separately approved reviewer permission.
2. Every query and mutation is scoped to current organization and permission-checked server-side; unauthorized/cross-org requests return safe denial/not-found behavior.
3. Release requires a nonblank reason, expected version and a passing security rescan; scanner failure leaves the item quarantined.
4. Release is idempotent/concurrency-safe and cannot create duplicate document processing jobs.
5. Intake event records expose stable error codes, attempts, source, timestamps and masked metadata without raw content/secrets.
6. Inspection, release, denied release and retry actions have durable actor-attributed audit events.
7. Domain allowlist changes are versioned, tenant-scoped, audited and applied consistently to inbound email; malformed domains, duplicate entries and concurrent edits return stable errors.
8. SPF/DKIM/DMARC evidence is derived from verified inbound authentication/DNS observations; no API accepts a claim that a domain is verified or mutates DNS policy.
9. Sender allowlisting never bypasses malware scanning, sender-authentication policy, or any quarantine requirement; allowlisted messages still pass every configured gate and remain quarantined when a gate fails.
10. Tests cover upload and email origins, sender allow/deny, scanner outcomes, allowlisted malicious/unauthenticated/quarantined messages, rescan timeout, stale version, duplicate release, permissions, pagination, RLS and tenant isolation.

### Dependencies

Blocked by existing Tickets 5 and 16 and product decision D5. Ticket 5 owns scanner/private storage; Ticket 16 owns email intake/quarantine ingress and consumes the approved allowlist. This ticket owns tenant-scoped allowlist administration, intake-event visibility and customer quarantine review/release APIs.

### Out of scope

Changing malware providers, customer mutation of SPF/DKIM/DMARC DNS settings, exposing a platform-wide DLQ, or bypassing security checks.

### Implementation notes

Investigate document upload/email intake services, attachment scanner, quarantine metadata, `ap_email_intake_events`, document workflow/retry routes, audit service and RLS.

## Draft ticket 38 — Add durable batch progress and retry status

### Context

Batch upload exists, but no durable batch resource exposes per-file progress or a safe retry reference. Stitch's active/completed batch states do not themselves establish product scope. Decision D6 must confirm customer-visible batches and retry semantics.

### Goal and scope

If D6 approves customer-visible batches, users can inspect durable per-file progress and retry only eligible failures. This ticket excludes global worker pause/resume and platform operations controls.

### Proposed API surface

- `GET /api/v2/documents/batches/{batch_id}` — org-scoped batch summary and paginated/per-file outcomes as approved.
- `POST /api/v2/documents/batches/{batch_id}/retry` — idempotently enqueue only retryable failed members, with explicit selection/version rules from D6.

Neither route exists today; exact batch state names, retention and retry selection remain contingent on D6.

### Acceptance criteria

1. D6 defines whether batches persist, their user-visible states, retention, partial-failure behavior and retry semantics.
2. A batch and its items are tenant-owned and linked to the current upload/documents without creating a second document lifecycle.
3. Status reflects accepted, scanning, queued, processing, quarantined, succeeded, failed-retryable and failed-terminal outcomes only as approved and actually supported.
4. Retry is authorized, idempotent, bounded and restricted to eligible items; duplicate or concurrent retries do not create duplicate documents/jobs.
5. Response includes safe item IDs, status, attempt count, timestamps and error codes; it excludes raw document/email content and storage secrets.
6. Tests cover partial batch failure, size/plan limits, retry exhaustion, replay, concurrent retry, tenant isolation, permissions and compatibility with single-document status.

### Dependencies

Blocked by existing Ticket 15 and decision D6. Ticket 15 establishes upload/document lifecycle; Ticket 6's infrastructure metrics are not a prerequisite for customer-visible batch state. Any later global worker controls require separate scope/operations approval.

### Out of scope

Global worker pause/resume, operator-only DLQ tools, arbitrary retry of terminal failures, or a new invoice/document state machine.

### Implementation notes

Investigate single/batch upload handlers, document/job models, OCR/analysis workers, retry-processing route, plan batch limits and existing queue/event storage.

## Draft ticket 39 — Add accounting sync history and recovery APIs

### Context

Existing Ticket 25 establishes provider-neutral approved-bill write-back, and Tickets 26/27/29 prove provider-specific writes. Source has connection status and worker code, but no general sync-attempt history/detail/retry API. Ticket 39 owns the shared attempt history, retry policy and orchestration contract; provider tickets consume it and must not implement duplicate retry state machines, retry APIs or policy.

### Goal and scope

Give authorized AP users a tenant-safe, traceable view of bill-sync attempts and a safe retry action for retryable failures, without creating duplicate provider bills.

### Proposed API surface

- `GET /api/v2/integrations/{connection_id}/sync-runs` — cursor-paginated attempts for the selected connection.
- `GET /api/v2/integrations/{connection_id}/sync-runs/{run_id}` — attempt detail with sanitized provider error and retryability.
- `POST /api/v2/integrations/{connection_id}/sync-runs/{run_id}/retry` — idempotent retry of an eligible attempt, with expected invoice/version context.
- `GET /api/v2/ap/documents/{document_id}/accounting-sync` — current sync state and attempt summary for the tenant's document.

All routes are proposed. Responses expose provider, entity/document reference, status, attempt count, timestamps, safe error code, retryable flag and external reference where safe; never credentials or raw provider payloads.

### Acceptance criteria

1. The Ticket 25 provider-neutral sync state/idempotency model is the sole source of attempt records; no second competing job history is introduced.
2. List/detail endpoints enforce `MANAGE_INTEGRATIONS` or the approved AP read/retry permissions and scope connection/document/run to the current organization.
3. Cursor order is stable and bounded; filters include only supported provider/status/document selectors.
4. Retry is rejected for succeeded, ambiguous, unsupported or non-retryable states; idempotency and provider pre-flight reconciliation prevent duplicate bills after timeout or replay.
5. Provider errors are sanitized and mapped to stable codes; 401/403, 429, retryable 5xx and ambiguous timeout are distinguishable without exposing secrets.
6. Every attempt/retry records correlation ID, actor/system actor, timestamps, outcome and audit data; retry responses do not claim success until provider outcome is confirmed.
7. Tests use fake transports for provider boundary failures and a migration-backed database for tenant filtering, attempt ordering, retries and duplicate prevention.
8. Active attempts expose a bounded, sanitized, ordered progress/event timeline suitable for polling; they do not expose raw logs or provider payloads.
9. Ticket 39 owns retry eligibility, orchestration, idempotency and retry history. Provider verticals supply provider-specific adapter behavior and error mapping, consume the shared retry contract, and do not implement duplicate retry policies, state machines or APIs.

### Dependencies

Blocked by existing Ticket 25 only. Tickets 26, 27 and 29 are consumers and should depend on this API contract if their user-facing recovery states require it; they are not prerequisites for the provider-neutral query/retry API.

### Out of scope

New ERP providers, global sync triggers, UI redesign, autonomous bill creation, payment execution or any provider-specific behavior not verified by its vertical ticket.

### Implementation notes

Investigate `BillSyncWorker`, integration connection/sync models and schemas, provider repositories, retry infrastructure, audit events, idempotency keys and provider contract tests.

## Conditional draft ticket 40 — Add supplier statement import and reconciliation

### Context and current state

Ticket 19 owns supplier master/import. The existing supplier statement API is read-only; there is no statement import or ledger reconciliation mutation. Stitch depicts statement reconciliation, but D3 leaves whether this workflow belongs in AP MVP undecided.

### Goal and scope

If D3 approves the workflow, add tenant-scoped statement intake, normalized statement lines, candidate matching against that supplier's invoices/payments, and explicit human confirmation of reconciliation outcomes. This ticket must not create a bank feed, execute payments, or silently alter invoice/payment records.

### API and acceptance criteria

1. D3 must define supported statement sources/formats, matching authority, permitted adjustments, and whether reconciled records can be reopened before implementation.
2. Define import/list/detail and candidate-match/confirm/reject contracts using the existing document intake and supplier identity boundaries; exact route names and persistence changes are selected only after D3 and source-schema review.
3. Every statement and line is tenant-owned and tied to one supplier; imported data is immutable evidence, while matches and reconciliation decisions are separately audited.
4. Matching is advisory and deterministic; a human confirms each proposed match. No automatic payment state change, balance write-off, or invoice mutation occurs.
5. Duplicate imports, ambiguous matches, currency differences, missing invoices, partial payments and stale invoice state produce explicit recoverable outcomes.
6. Tests cover parsing/validation, duplicate import, partial and ambiguous matches, permission/SOD, tenant isolation, audit, and no financial side effects before confirmation.

### Dependencies, blockers, and out of scope

Depends on Ticket 19 and is blocked by D3. If D3 rejects statement reconciliation for MVP, do not implement this ticket and mark the Stitch workflow explicitly out of scope. Bank feeds, cash application automation, payment execution, and supplier portal access are out of scope.

## Conditional draft ticket 41 — Add point-in-time AP aging snapshot/export

### Context and current state

Ticket 32 owns dashboard, search and operational aging. Existing APIs do not provide a dedicated point-in-time audit snapshot/export. D8 leaves the Stitch snapshot workflow undecided; advanced/custom reporting remains outside roadmap scope.

### Goal and scope

If D8 approves an MVP aging snapshot, provide a deterministic export of the supported aging report with a reproducible point-in-time scope. This ticket does not add custom BI or risk scoring.

### API and acceptance criteria

1. D8 defines whether the deliverable is CSV, an immutable generated artifact, or both, plus retention and who may export.
2. If approved, implement the spec 09 export contract (candidate `GET /api/v2/ap/reports/aging/export`) with `generated_at`, effective filters, currency/source scope and snapshot/version metadata.
3. Snapshot totals reconcile to the same tenant-scoped source rows and documented aging/status boundaries used by Ticket 32; currencies are not silently combined or converted.
4. Export access is permission-checked and audited; the response cannot expose another tenant's records or an unbounded dataset.
5. Tests cover reproducibility, boundary dates/timezones, filters, currencies, pagination/size limits, tenant isolation and export audit.

### Dependencies, blockers, and out of scope

Depends on Ticket 32 and is blocked by D8. If D8 rejects the feature, keep ordinary dashboard/aging only and mark snapshot/export screens out of scope. Custom reports, cross-currency consolidation, delinquency risk scoring and BI are out of scope.

## Conditional draft ticket 42 — Add supplier dispute tracking workflow

### Context and current state

Ticket 18/Ticket 23 provide invoice review, rejection reasons and approval history. There is no dedicated supplier dispute state or notice/response API. D11 leaves the Stitch vendor-dispute workflow undecided.

### Goal and scope

If D11 approves a supplier dispute workflow, add a separate auditable dispute record linked to the invoice and supplier. The exact actors, states and communication boundary must come from D11; this draft does not assume a vendor portal or outbound email.

### API and acceptance criteria

1. D11 defines whether MVP is internal-only tracking or includes supplier notice/response, supported states, evidence, permitted roles, and invoice/approval effects before implementation.
2. Define tenant-scoped create/read/update/resolve contracts only for the approved scope; rejection remains an approval decision and is not silently converted into a dispute.
3. Every transition records actor, timestamp, reason, prior/new state and evidence references; no transition auto-approves, pays, or changes invoice amounts/coding.
4. Dispute and invoice status interactions are explicit, concurrency-safe, and preserve the original approval/audit history.
5. Tests cover allowed transitions, stale updates, duplicate requests, permission/SOD, tenant isolation, audit, and prohibited financial side effects.

### Dependencies, blockers, and out of scope

Depends on Tickets 18 and 19; blocked by D11. If D11 rejects this workflow, keep rejection reason/history and mark supplier dispute actions out of scope. Automated collections, supplier portal, payment execution and unapproved outbound communications are out of scope.

## Conditional draft ticket 43 — Add operator-only intake worker and DLQ controls

### Context and current state

Tickets 5/16 provide secure intake, Ticket 6 provides observability/runbooks, and Ticket 38 conditionally provides customer-visible batch status/retry. There is no verified customer-facing or platform-operator API for worker congestion control, pause/resume, or DLQ inspection/replay. D6 and D10 leave ownership, access and operational policy unresolved.

### Goal and scope

If D6/D10 approve these operational capabilities, provide a restricted operator surface for intake worker health and bounded pause/resume/replay operations. This is a platform operations capability, not a tenant-user feature. Do not expose cross-tenant diagnostics to tenant APIs.

### API and acceptance criteria

1. D6/D10 define the owning operations role, permitted environments/queues, pause/resume semantics, replay bounds, retention, alert thresholds and cross-tenant visibility before implementation.
2. Specify operator-only telemetry for queue age/congestion and worker state plus DLQ list/detail/replay controls; tenant APIs never expose worker controls or other organizations' event data.
3. Every control is strongly authorized, reasoned, audited and idempotent; replay is bounded, deduplicated and cannot bypass malware scanning, tenant routing, or document validation.
4. Worker pause/resume cannot strand active jobs without visible recovery state; failures leave a safe, observable state and operator recovery path.
5. Tests cover operator denial, tenant denial, cross-tenant isolation, pause/resume races, replay limits/idempotency, scanner enforcement, audit, and worker failure recovery.

### Dependencies, blockers, and out of scope

Depends on Tickets 5, 6, 16 and (if customer batch records are approved) Ticket 38; blocked by D6/D10. If either decision rejects this capability, do not add worker-control endpoints and keep platform-only operations in runbooks. Customer global pause/resume, arbitrary terminal-job replay and bypassing safety checks are out of scope.

## Conditional draft ticket 44 — Add persistent payment instruction batch lifecycle

### Context and current state

Ticket 31 owns approved-invoice CSV/PDF handoff and customer-reported status. The crosswalk verifies instruction creation/list/export, but does not establish a persistent server-side batch resource. The Stitch batch-management screen could represent export grouping or a distinct lifecycle; D12 records that ambiguity. Remittance CSV matching remains out of scope under spec 08.

### Goal and scope

If D12 approves persistent server-side batches, provide a tenant-scoped batch record that groups instruction exports and exposes their lifecycle without claiming funds were sent, settled, or reconciled. If the screen only groups a deterministic export, Ticket 31 owns that behavior and this ticket is dropped.

### API and acceptance criteria

1. D12 defines whether batches persist, their states, whether contents are immutable, membership rules, retention, and the user actions allowed after export.
2. If approved, define tenant-scoped create/list/detail/export contracts that reuse payment instruction records and do not duplicate amount/status authority.
3. Batch and instruction membership is concurrency-safe and audited; exported content is reproducible and labeled as an instruction handoff, not payment execution.
4. Changes to an instruction after export are surfaced as stale/re-export-required according to the approved policy; no batch action initiates or confirms a transfer.
5. Tests cover duplicate/concurrent creation, membership integrity, stale instructions, export determinism, permission/SOD, audit and tenant isolation.

### Dependencies, blockers, and out of scope

Depends on Ticket 31 and is blocked by proposed decision D12. Remittance matching/import, bank-file transfer execution, settlement reconciliation and provider webhooks are out of scope.

## Acceptance-criteria transfers into existing tickets

These are proposed additions to the existing proposal, not separate tickets. They must be preserved when the final backlog files are created.

### Existing Ticket 4 — Tenant isolation, RLS, and audit indexes

- Access-control and financial-authority mutations use durable audit events; a request cannot report success while silently losing a required audit event. Use the existing audit architecture; choose transaction/outbox semantics during implementation based on current persistence seams.
- Tests prove same-organization references for memberships, groups, delegations, authorities and their audit rows; cross-tenant IDs do not disclose existence.

### Existing Ticket 11 — AP roles, invitations, approver assignment, and seat usage

- Member approval limits and authority limits use Decimal-safe request, storage and comparison behavior end-to-end; no float conversion changes a limit at currency precision boundaries.
- Authority/delegation create, update, role change and revoke operations produce the durable audit events required by Ticket 4, including actor, target, scope, before/after, time and outcome.
- Access changes do not rewrite pending approval history; approval/claim actions re-evaluate current effective membership/authority.

### Existing Ticket 18 — Single document review surface

- Exception resolve/waive operations use typed request schemas. A waiver requires a nonblank reason; resolve/waive return distinct resulting states and stable validation/conflict errors.
- Mutations verify document/exception organization ownership and expected state/version; retries do not duplicate events or erase exception history.
- Route-level tests cover malformed bodies, empty reason, stale state and same/cross-tenant IDs.

### Existing Ticket 19 — Vendors and provider-neutral supplier import seam

- Ticket 19 remains owner of supplier master/block state and provider-neutral supplier import. If D3 approves statement reconciliation, conditional Ticket 40 owns statement intake, matching and reconciliation; Ticket 19 remains its supplier identity dependency and does not absorb ledger reconciliation.

### Existing Ticket 21 — Purchase orders, goods receipts, and CSV import

- Goods-receipt requests are typed and validate PO/line ownership, organization, positive Decimal quantities and available allocation.
- Receipt header and all receipt lines commit atomically; failure leaves neither a partial header nor partial lines.
- Repeated receipt requests are idempotent or conflict explicitly; partial receipts preserve remaining quantities and all edits/voids are audited.
- Migration-backed integration tests cover line insert failure, cross-org PO/line IDs, over-receipt, concurrent receipt writes and retry.

### Existing Ticket 22 — Two-way and three-way matching with line allocation and tolerances

- Ticket 22 owns the matching evaluator and line-allocation behavior. It consumes the single effective-tolerance API/storage delivered by supplemental Ticket 35 and does not create a second tolerance table or resolver.
- Its dependency list includes supplemental Ticket 35. Tests cover tolerances at exact boundaries, partial/multiple allocation conservation, source changes and re-match behavior.

### Existing Ticket 20 — Chart of accounts, GL coding, and provider-neutral COA import seam

- Own coding-rule update/deactivate and the proposed bounded `POST /ap/coding-rules/simulate` dry-run contract from spec 06. Simulation is deterministic, tenant-scoped, side-effect-free, uses allowlisted conditions, and returns matched rules/order, proposed coding and conflicts without approving or posting.
- Own COA sync-conflict visibility and human resolution. Preserve both local/provider references, never silently overwrite; expose stable tenant-scoped conflict details and allow only provider-supported resolution actions. Where a provider cannot apply a resolution, preserve unresolved state and surface the limitation. Confirm provider-specific action semantics and evidence before freezing the contract.
- Tests cover rule CRUD/simulation determinism and no-write behavior; provider conflict, duplicate IDs, stale resolution, unsupported resolution, audit, permissions and tenant isolation.

### Existing Ticket 23 — Approval workflow, limits, separation of duties, and reapproval

- Waiver requires a currently authorized approver, a nonblank reason, the configured SOD checks and durable audit; general `MANAGE_FINANCE` access alone is not treated as approval authority.
- Approval limit comparisons use Decimal and explicit currency; test immediately below, at and above limits, including supported FX comparison behavior.
- Due-date/escalation policy is the D9-approved policy and is implemented by supplemental Ticket 36; Ticket 23 does not independently invent a second SLA rule.
- Direct pending-step reassignment is conditional on D4. If approved, Ticket 23 owns a typed, version-checked reassignment action restricted to eligible same-organization approvers, authority/SOD rules and durable reasoned audit; delegation remains a separate access feature. If D4 rejects it, keep reassignment controls out of the MVP flow.

### Existing Tickets 25, 26, 27 and 29 — Provider write-back

- Ticket 25 establishes the provider-neutral sync-attempt state consumed by supplemental Ticket 39.
- Provider vertical tickets depend on supplemental Ticket 39 for shared status/retry behavior and record provider outcomes in that shared contract; they do not add duplicate history endpoints.

### Existing Ticket 31 — Payment instruction export and customer-reported status

- D7 must resolve the allowed status set and whether any inbound payment webhook is permitted before enabling status transitions from provider events.
- Default to customer-entered, explicitly unverified status only. Any approved status-only webhook must have a verified provider signature, replay/idempotency protection, tenant/instruction binding and a durable source-attributed event; it cannot authorize, initiate, execute, or claim settlement of a transfer.
- Disable or guard existing payment execution/provider paths in the MVP. Tests prove disallowed provider events cannot change instruction status and no code path initiates a money movement.

### Existing Ticket 32 — AP dashboard and search

- Ticket 32 owns current dashboard/aging filter and freshness semantics. Conditional Ticket 41 owns a separate immutable aging snapshot/export only if D8 approves it; Ticket 32 does not imply snapshot availability.

### Existing Tickets 5, 6, 16 and 38 — Intake and operations

- Ticket 16 owns inbound email processing and consumes domain policy; conditional Ticket 37 owns tenant allowlist/security administration and quarantine review/release.
- Ticket 6 owns baseline metrics, alerts and runbooks. Conditional Ticket 43 owns operator-only worker pause/resume and DLQ controls if D6/D10 approve them; Ticket 38 remains customer-visible batch progress/retry only.

### Existing Tickets 18 and 19 — Rejection and suppliers

- Ticket 18 owns rejection reason/history. Conditional Ticket 42 owns a distinct supplier dispute record/notice/response workflow only if D11 approves its actors, states and communication boundary.

## Epic summary and proposed order

1. **Foundations:** existing 3/4/5/6; matching 34 → D1/D2 → 35 → existing 22; coding/COA simulator and conflict resolution in existing 20.
2. **AP workflows:** existing 18/19/21/23 receive the criteria above; D4 gates reassignment in 23; existing 23 → D9 → 36.
3. **Intake:** existing 5/16 → D5 → 37; existing 15 → D6 → 38; D6/D10 → conditional operator Ticket 43.
4. **Accounting:** existing 25 → 39 → provider verticals 26/27/29 consume it; Ticket 30 verifies cross-provider behavior.
5. **Conditional extensions:** D3 → 40; D8 → 41; D11 → 42; D12 → 44. Do not start these until the decisions approve scope.

No ticket in this draft authorizes frontend redesign, authentication/onboarding UI work, bank custody/payment execution, unsupported provider claims, or product behavior that remains undecided.

## Coverage matrix — 86-screen crosswalk backend workflows

This assigns a ticket owner to each backend workflow marked existing-partial or proposed in `SCREEN_CROSSWALK.md`. A conditional owner is not authorization to implement; its decision gate must be resolved. UI-only states, reference maps and explicitly excluded screens are listed as exclusions rather than represented as backend work.

| Crosswalk workflow | Ticket owner | Coverage / gate |
|---|---|---|
| Work queues, approval history, group claims, exceptions and invoice lists | 18, 23, 32 | Existing API contracts; queue pagination/client integration remains frontend work. |
| Invoice review, extraction, duplicate handling, coding, waiver/rejection and approval history | 17, 18, 20, 22, 23 | Existing; folded typed waiver/reason, authority/SOD, audit and matching criteria apply. |
| Approval due dates/escalation | 23, 36 | 36 blocked by D9; direct reassignment is separately gated by D4 in 23. |
| Upload, OCR, per-document retry and duplicate conflict | 15, 17, 18 | Existing; persistent batch state/retry separately gated by 38/D6. |
| OCR failure review, manual extraction correction and capture repair | 15, 17, 18 | Existing correction/retry lifecycle; no dedicated de-skew API unless separately justified. |
| Email forwarding, sender-domain allowlist, authentication evidence, quarantine/events/release | 5, 16, 37 | 37 blocked by D5; allowlist administration included; SPF/DKIM/DMARC are observed evidence, not DNS mutation. |
| Batch progress and bounded retry | 15, 38 | 38 blocked by D6. |
| Worker congestion, pause/resume and DLQ inspection/replay | 5, 6, 16, 43 | 43 blocked by D6/D10; operator-only. Otherwise platform runbooks, no tenant API. |
| Supplier master, blocked state, provider import and statement read | 19, 26–29 | Existing supplier workflow and provider verticals. |
| Supplier statement intake/reconciliation | 19, 40 | 40 blocked by D3; if declined, explicitly out of scope. |
| Purchase orders, goods receipts and allocation | 21, 22 | Existing; atomic typed receipt criteria folded into 21. |
| Matching tolerance persistence/configuration and evaluation | 34, 35, 22 | 35 blocked by D1/D2; 22 consumes 35. |
| Coding rules, simulator, COA catalog and provider sync conflicts | 20, 26–29 | Simulator and human conflict handling added to 20; provider-specific resolution only where supported/evidenced. |
| Accounting connection, bill sync, status/history and retry | 24–30, 39 | 39 blocked by 25; provider verticals consume common contract. |
| Payment instruction preparation/export and customer-reported statuses | 23, 31 | 31 owns allowed status and webhook boundary; D7 must resolve provider-event scope. |
| Payment export batches | 31, 44 | 31 owns instruction export; 44 is conditional on D12 if a persistent server-side batch lifecycle is required. |
| Remittance CSV import/matching | None (excluded) | Explicitly out of scope in spec 08; no ingestion/reconciliation work without a scope change. |
| Aging/insights and ordinary dashboard filters | 32 | Existing; no risk scoring. |
| Point-in-time aging snapshot/export | 32, 41 | 41 blocked by D8; if declined, snapshots are out of scope. |
| Invoice rejection and supplier dispute workflow | 18, 23, 42 | Rejection remains 18/23; distinct dispute workflow 42 blocked by D11. |
| Organization members, approval groups, roles, authority, delegation and workspace access | 4, 10, 11, 23 | Existing tickets; folded durable audit and Decimal authority criteria apply. |

Auth/onboarding redesign, architecture-map artifacts, delinquency-risk scoring, transfer execution, SEPA/XML, sanctions/bank verification, remittance matching, and unsupported provider actions remain intentionally out of scope under the approved boundaries. They have no backend ticket owner because the product scope excludes them.

## Blocked-ticket and decision register

| Draft ticket | Gate | Classification | Required before implementation |
|---:|---|---|---|
| 34 | None | Investigation | Source and available non-production schema evidence only. |
| 35 | D1 tolerance scope/precedence; D2 tax tolerance | Product decisions | Decide persisted scopes, precedence, transaction override and tax tolerance. |
| 36 | D9 approval dates/escalation | Product decision | Confirm AP/payment due-date and escalation semantics; no SLA settings by implication. |
| 37 | D5 intake security permissions | Product/security decision | Define who administers domains and who reviews/releases quarantine; confirm fail-closed and authentication-evidence policy. |
| 38 | D6 customer-visible batch behavior | Product/operations decision | Decide durable batch UX/API, retry bounds and whether global worker controls remain excluded. |
| 39 | Existing Ticket 25 | Implementation prerequisite | Provider-neutral attempt/idempotency state exists. |
| 40 | D3 supplier statement reconciliation | Product decision | Decide MVP scope, sources/formats, matching and reconciliation effects. |
| 41 | D8 aging snapshot/export | Product decision | Decide artifact format, retention, filters/currency scope and export permissions. |
| 42 | D11 supplier dispute workflow | Product decision | Decide internal/vendor actors, states, evidence and communication boundary. |
| 43 | D6/D10 worker controls | Product/operations decision | Name owner and access model; decide queues, pause/resume/replay bounds, retention and cross-tenant diagnostics. |
| 44 | D12 persistent payment batches | Product decision | Decide whether generated batches are only deterministic export groupings or persistent server-side resources with lifecycle/status/history. |

Additional existing-ticket gates: D4 controls whether Ticket 23 includes direct reassignment; D7 controls Ticket 31's permitted statuses and inbound status-only webhook behavior; provider-specific COA conflict actions require evidence of provider support before the Ticket 20 contract is frozen. D12 is now recorded in `OPEN_DECISIONS.md` and blocks conditional Ticket 44. The D3/D8/D11/D6/D10/D12 items are conditionally assigned above, not treated as approved scope. No decision is inferred from a Stitch mockup.

## Verification notes

- Existing Tickets 1–33 remain unchanged in the proposal file; proposed criteria transfers are recorded in this review draft for approval and later incorporation.
- Relevant source findings were rechecked against the current worktree. The repository has unrelated pre-existing modifications; this draft does not alter them.
- Core Tickets 1–39 and their proposed acceptance transfers are documented in `docs/AP_MVP_TICKET_PROPOSAL.md` and await product-owner approval. Conditional Tickets 40–44 remain descriptions only in this review draft and are not finalized, published, or ready for implementation.
