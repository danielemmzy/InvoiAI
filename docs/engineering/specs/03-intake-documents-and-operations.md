# 03 — Intake, documents and operational recovery APIs

## Problem

Secure upload and forwarding-email intake create documents asynchronously. Operators need honest progress and recoverable failures, while security and tenant boundaries prevent unsafe files or senders from entering processing.

## Current state — verified

`POST /documents` and `/documents/batch`, list/detail/summary, capture, analyze, OCR and retry-processing routes exist. Upload service hashes content, validates file policy and invokes a deterministic signature scanner; quarantine objects are stored under a private quarantine prefix. Email intake provides per-org address GET/POST/rotate and inbound `POST /ap/email/inbound`, with idempotency/rate-limit migrations and event rows. Duplicate conflicts are returned during upload with explicit allow-duplicate handling. Document retry exists. The checked-in routers do not provide persistent batch resource CRUD/status, pause/resume worker controls, intake-event list/detail, quarantine list/release, DLQ replay, domain allowlist CRUD or SPF/DKIM configuration. No evidence supports declaring deployment scanning or provider authentication live.

## Desired behavior and business rules

Preserve source files; never silently discard duplicates or release quarantined files. A batch is an operational grouping with per-item terminal/current status, not a new invoice lifecycle. Email sender authentication and allowlist decisions are server-side. Quarantine release requires an authorized review and a clean re-scan; release must not bypass file type, malware/policy checks, or normal duplicate handling. Retry is bounded, idempotent and only for retryable errors. Operational pause/resume is not customer-facing by default; deployment operator controls and customer-level document retry are distinct.

## Workflow

Upload/email accepted → persist intake event and file → scan/authenticate → quarantine or create document → enqueue OCR/extraction → record stage/result → retry recoverable failure or release after review → normal AP processing. Email dedupe key is provider message plus intake address; attachment identity includes content hash and tenant. Partial batch failure returns per-file outcomes and retry references.

## API contract

**Verified:** existing document upload/batch, list/detail/workflow, OCR/analyze/retry and email address/inbound routes.

**Proposed gaps:** `GET /ap/intake/events` cursor list/detail; `GET /ap/quarantine` cursor list; `POST /ap/quarantine/{document_id}/release` with reason and expected version; `GET /documents/batches/{batch_id}` only if persistent batch status is approved; `POST /documents/batches/{batch_id}/retry` for retryable members; admin-only allowlist `GET|POST|DELETE /ap/email-security/domains` only after policy decision. SPF is DNS evidence to observe, not a setting to mutate; expose verified check state only if a real verification process exists. Worker pause/resume and DLQ replay are proposed operational controls only after owner/role and deployment boundary are decided.

Proposed event fields: event/document/batch IDs, stage, outcome, safe error code/message, received/processed timestamps, attempt count, sender domain (appropriately masked), file metadata/hash, quarantine reason and next action. Never return raw email bodies or signed object URLs to unprivileged users.

## Data, permissions and tenancy

Reuse documents, storage metadata and `ap_email_intake_events`; verify if a batch table is necessary before adding it. Tenant admins configure intake security; reviewers may inspect/release quarantine if expressly authorized; platform operators control shared workers. Every object key and lookup is org-scoped; quarantine bucket is private. Cross-org email ingress must derive org from opaque intake address, not request-supplied org ID.

## Failure, audit and tests

On storage/queue/OCR failure retain a recoverable event and source object; expose terminal vs retryable. Inbound replay returns prior result without duplicate docs. Scanner timeout fails closed into quarantine/unprocessed state. Audit allowlist changes, rotations, inspection, release, retry, and worker control with actor/source/reason. Tests: file size/type/hash, malicious content, storage timeout, duplicate upload/email, auth failure, rate limit, partial batch, retry exhaustion, quarantine release re-scan, cursor isolation, permissions, tenant-crossing object IDs and event replay.

## Dependencies and out of scope

Depends on spec 10 tenant/audit guarantees and spec 02 lifecycle. Cross-reference Tickets 15–18 and 33. No Gmail/Microsoft mailbox OAuth, invented malware provider, automatic sender trust, public storage, unbounded retry, UI or global worker controls without explicit operations policy.
