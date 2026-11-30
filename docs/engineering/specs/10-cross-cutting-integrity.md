# 10 — Cross-cutting authorization, tenancy, audit and financial integrity

## Problem

Every AP capability handles sensitive financial records. Tenant boundaries, server-side authorization, audit continuity and transaction safety must apply consistently through APIs, background jobs, storage, exports and providers.

## Current state — verified

The backend uses organization context and role/permission dependencies in routers; migrations add tenant RLS policies/indexes for many entities and tests cover selected queue/tenant cases. Payment lifecycle has an atomic transition RPC and append-only events. Vendor/AP change audit helpers exist. The checked-in source review does not prove all tables have creation migrations, all policies are correct in deployed schema, every repository query scopes org ID, or all jobs/exports/providers preserve tenant context. The tolerance table mismatch and provider gaps are evidence of schema/runtime drift risk.

## Desired behavior and rules

Resolve org from authenticated membership/context; never trust request-body org selection. Apply authorization at endpoint and service boundary; RLS is defense in depth, not the only check. Every tenant-owned child must reference a parent from the same org. Use least privilege and the three roadmap roles (workspace admin, invoice reviewer, approver) with explicit overlap/SOD rules. Critical financial field changes invalidate approvals. Financial amounts use Decimal, original currency and documented rounding. No privileged service-role query may run without explicit tenant predicate and authorization proof.

## API/data requirements

No new public API is required solely for this spec. Where missing, add consistent request correlation IDs, stable error envelopes, version/ETag on concurrent writes, and append-only audit events. Build a verified table-to-migration/RLS/repository access inventory before schema additions. Audit event minimum: org, actor (or system actor), action, resource type/id, timestamp, before/after or redacted diff, reason, request/job correlation ID, outcome and source. Secrets, full bank data, raw email and document content are excluded from audit payloads.

## Workflow

Request resolves user and organization → route and service authorize the capability → repository scopes the resource by organization → domain operation validates state/version → transaction persists state and audit event atomically → response returns a safe result and correlation ID. Background jobs repeat ownership and state checks at execution time.

## Permissions and tenant isolation

Specify capabilities per action in each API; deny by default. Cross-tenant resource requests return 404. Background job payloads carry org/resource IDs and re-validate ownership at execution time. Storage object keys are tenant-prefixed/private and signed URLs are short-lived, purpose-bound and authorized. Provider tokens are encrypted and org-bound. Webhooks authenticate provider signature and bind to stored connection/org, never trust path org ID alone.

## Failure, audit and tests

Transactions must prevent partial financial transitions; use idempotency for inbound events, provider writes, receipt creation and payment instruction requests. Failure preserves prior valid state and emits safe diagnostic event. Define retention and export/deletion only according to approved policy, not invented durations. Test matrix across every capability: authenticated/unauthenticated, role/action, cross-tenant ID, RLS, worker/service role, storage, export, webhook replay/signature, concurrent version writes, audit completeness/redaction, Decimal/rounding and migration rollback/forward. Run against migration-backed database and validate deployed schema separately before launch.

## Operational observability requirements

**Verified:** background workers and an observability/alerts module exist in source. This does not prove a metrics exporter, tracing backend, alert destination, dashboards, or production retention configuration is installed. Do not name an integration as active without deployment evidence.

**Application responsibilities:**

- Accept or create a request correlation ID; propagate it from API request to domain event, queued job, worker attempt, provider request and callback. Record trace ID only when an actual tracing context exists.
- Make document/job stage, state, attempt number, started/finished timestamps, retryability and safe error code queryable to authorized tenant users for their own documents. Reuse `/documents/{id}/workflow` if it can provide the complete lifecycle; do not create duplicate status resources by default.
- Emit structured audit/domain events for upload, quarantine, OCR/extraction, capture correction, matching, coding, approval, bill sync and payment instruction status changes. Keep business history separate from debug logs.
- Emit operational counters/timers for accepted/completed/failed/retried jobs, processing duration and provider sync outcomes. Labels must be low-cardinality and exclude tenant IDs, invoice numbers, vendor names, email addresses and document contents.
- Log stable error codes and correlation IDs, with redacted provider response summaries. Never log access tokens, signed URLs, raw email bodies, invoice files, full bank details or unrestricted extracted text.

**Infrastructure responsibilities:** queue depth and oldest-job age, worker heartbeat/readiness, dead-letter counts, saturation, database/storage/provider availability, metric collection, dashboards, alert routing, paging and backup/retention enforcement. These are deployment/operations concerns; the application must expose safe signals but must not assume a particular vendor or exporter.

Alert conditions should cover sustained queue age/depth, repeated job failure, retry exhaustion, provider authentication/rate-limit failures and missing worker heartbeat. Numeric thresholds, on-call ownership and retention periods remain operational decisions; do not invent them in API contracts. Cross-tenant diagnostics are restricted to named platform operators and must avoid customer content.

## Dependencies and out of scope

Foundational dependency for all other specs; cross-reference Tickets 1–6 and 33. Does not specify authentication screens, signup/onboarding, MFA UX, subscription billing, retention durations or a general ledger.
