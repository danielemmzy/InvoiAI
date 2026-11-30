# 02 — Invoice processing, coding and exceptions API

## Problem

An invoice needs a controlled lifecycle from extracted data through coding, deterministic checks, human review, approval, and accounting hand-off. Static prototypes expose actions that must map to authoritative backend state.

## Current state — verified

Documents expose `GET /documents/{id}`, `/workflow`, `/intelligence`, capture options and `PATCH /documents/{id}/capture`, analyze/review/OCR/retry routes. AP processing provides `/ap/documents/{id}/prepare|select|run|submit-for-approval|status`; coding uses `GET /ap/codings/{document_id}`, `PUT /ap/codings/{document_id}/line/{line_item_id}`, and coding approval. Exceptions support list/detail, resolve and waive. Current resolve/waive bodies are untyped JSON objects where only optional `note` is read and it defaults to empty; the API does not currently require a waiver reason. Approval history/decision is in spec 01. Existing services perform deterministic validation/matching and AI extraction; exact fields and state transitions are defined by schemas and service enums. The audit found no dedicated vendor-dispute notice/response workflow API.

## Desired behavior and rules

Expose one authoritative status/version at each lifecycle boundary. AI extraction and recommendations are provisional; validate invoice arithmetic, currency, duplicate candidates and required fields deterministically. Coding edits require valid active account IDs and balanced allocations where the domain requires total allocation equality. Critical financial field changes (supplier, invoice number, currency, totals, PO/receipt links and material line changes) invalidate relevant match/coding/approval results and require re-review/reapproval. An exception can be resolved only with evidence or correction; waiver is a separate authorized action with a reason, cannot erase the exception history, and never auto-approves. Vendor dispute notifications are out of scope pending a separate decision.

## Workflow

Upload/extract → validate → reviewer corrects capture → run AP checks/matching → code lines → resolve or explicitly waive exceptions → submit for approval → human decision → approved bill sync handled by spec 07. Every mutation checks expected document version and returns the new authoritative version.

## API contract

**Verified:** existing document, AP lifecycle, coding and exception routes above. Preserve them; define their request/response/error details from Pydantic schemas before frontend adoption.

**Proposed:** add `expected_version` to mutating payloads where absent; if backward compatibility prevents this, use `If-Match`/ETag. Add `GET /ap/documents/{id}/processing-events` only if `/documents/{id}/workflow` does not already return complete, permission-filtered state history. Do not add a second exception API; improve the existing paginated exception contract.

Errors include stale version, invalid transition, inactive/foreign account, unbalanced coding, duplicate conflict, unresolved blocking exception, forbidden waiver, and processing-in-progress. Return stable machine codes and field errors.

## Data, permissions and tenancy

Reuse document, extracted field, line item, coding allocation, exception, approval and audit models. Add no parallel invoice state machine. Reviewer can edit capture/coding and resolve; authorized approver can waive only if policy grants that capability. All reads/writes join through tenant-owned document. Cross-tenant IDs return 404.

## Failure, audit and tests

Processing failure must preserve uploaded source and prior successful extraction, report retryability and never imply approval. Repeated run/retry is idempotent or rejected while active. Record field-level before/after for critical data, coding, exception resolve/waive and transitions with actor, reason, timestamp and version. Test arithmetic/Decimal boundaries, repeated requests, transition matrix, stale writes, reapproval, permission/SOD, tenant isolation, exception reopening policy, line coding constraints and regression against existing AP clients.

## Dependencies and out of scope

Depends on spec 01 approvals, spec 05 matching and spec 06 COA. Cross-reference Tickets 15–18, 20, 22–23. No vendor-dispute service, autonomous decisions, tax determination, ledger or UI redesign.
