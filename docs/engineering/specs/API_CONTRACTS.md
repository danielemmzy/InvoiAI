# Focused API contract reference

This supplement expands high-priority HTTP contracts for later ticket breakdown. Existing behavior is separated from intended changes. The backend is mounted at `/api/v2`; paths below omit that prefix. Checked-in Pydantic models and route handlers remain the final source for details not transcribed here. Any TBD is a verification item, not permission to invent behavior.

## Common HTTP and tenant rules

- Authenticate using the existing verified-user dependency. Resolve organization from server context; never accept `org_id` as authority from request JSON or query parameters.
- Check the operation permission in the handler/service. RLS is additional protection. Cross-tenant resource IDs behave as not found.
- Stable errors: `401` unauthenticated; `403` capability denied; `404` absent/out-of-org; `409` state, idempotency or version conflict; `422` field/domain validation; `429` rate/plan limit. Existing handlers may not yet use one common error envelope; don't assume this is implemented.
- Financial values use Decimal and retain invoice currency. Use UTC-aware timestamps. Mutation retries must be idempotent or explicitly conflict.

## Approvals and queue

| Operation | Verified contract |
|---|---|
| `GET /approvals/queue?limit=25&cursor={opaque}&due=all\|overdue` | `limit` integer 1–100, default 25; cursor optional, max length 2048; `due` only `all` or `overdue`. Requires `VIEW_APPROVALS`; `due=overdue` additionally requires `APPROVE_DOCUMENTS`. Response `{items: ApprovalQueueResponse[], page:{limit,total,next_cursor,has_more}}`. Cursor is scoped to org, user and due filter; malformed/mismatched cursors return 422. Stable cursor uses due-date/null marker, initiation timestamp and step UUID. No general search/sort parameters were observed. |
| `GET /approvals` | Legacy unpaginated list of current user's queue rows; requires `VIEW_APPROVALS`. Response is array of `ApprovalQueueResponse`. Preserve until client migration is separately planned. |
| `GET /approvals/overdue` | Legacy array response of the current user's approval rows filtered to non-null `due_date` earlier than current UTC time (strict `<`, not `<=`). Requires `APPROVE_DOCUMENTS`. |
| `GET /approvals/document/{document_id}/history` | Current-org document approval history; exact response schema/error contract must be transcribed from handler/schema when ticketed. |
| `POST /approvals/{step_id}/decide` | Body is `decision` string (`approved` or `rejected`) and optional `comment`; router validates values and requires `APPROVE_DOCUMENTS`, checks the step belongs to current org, then routes through `ApprovalEngine`. Permission errors map to 403 and domain `ValueError` to 422. Comment is not required by the request model; whether rejection needs a nonblank reason remains a product/API rule to resolve. |
| `POST /ap/steps/{step_id}/claim` | Group step claim; body/response schema and precise conflict status must be transcribed from route. Claim is not a decision. |

No reassignment/escalation mutation is verified. See decision D4.

## Organization authority and access

Existing request fields, validation and routes are documented in [11-organization-access.md](11-organization-access.md). Key route permission names are `MANAGE_APPROVAL_AUTHORITY`, `MANAGE_DELEGATIONS`, `MANAGE_ROLES`, and `MANAGE_SOD`. Membership/org ownership checks and effective permission behavior need contract tests; route presence alone is insufficient.

## Exceptions and invoice processing

| Operation | Verified contract and gaps |
|---|---|
| `GET /ap/exceptions/queue` | Query: `limit` 1–100 (default 25), opaque `cursor` max 2048, optional `status` in `open|in_review|escalated`, optional `exception_type` enum, `severity` string length 1–32, optional `vendor_id` UUID. Requires `VIEW_FINANCE`. Response is `{items:[exception rows with nested document context],page:{limit,total,next_cursor,has_more}}`; cursor is filter-scoped and malformed cursors return 422. No explicit sort/search parameter exists. |
| `POST /ap/exceptions/{exception_id}/resolve` and `/waive` | Current body is an untyped JSON object; only `note` is read and defaults to empty string. Requires `MANAGE_FINANCE`; service `ValueError` maps to 409. Returns `resolved` or `waived` plus service result. **Gap:** current contract does not validate or require a note/reason; proposed contract should use a typed body and require a nonblank waiver reason if that rule is approved. |
| `POST /documents` | Multipart fields: required file; `industry` default `general`; `document_type` enum default `unknown`; `currency` default `USD`; optional `financial_account_id`; `allow_duplicate` default false. Requires `UPLOAD_DOCUMENTS`; exhausted monthly allowance returns 429. Returns `DocumentResponse`; duplicate conflict and file policy errors must preserve the existing handler's exact status/code at ticket breakdown. |
| `POST /documents/batch` | Multipart `files[]` required; `industry`, `document_type`, `currency`, `allow_duplicate` defaults as single upload. Requires `UPLOAD_DOCUMENTS`; max count comes from current plan; too many files returns 400. Current result is per upload request, not a durable batch resource. |
| `POST /ap/documents/{document_id}/run` | JSON `APRunRequest`: optional `purchase_order_id`, optional `goods_receipt_id`, `match_mode` enum `auto|non_po|two_way|three_way` default `auto`. Exact route permission and response should be copied from handler when ticketed; source uses org context. No separate match API exists. |

## Purchase orders and receipts

| Operation | Verified contract and gaps |
|---|---|
| `GET /purchase-orders` | Optional `vendor_id`, `is_open`, `search`, `date_from`, `date_to`; `limit` defaults 25 and is capped at 200; `offset` defaults 0 and must be nonnegative. Requires `VIEW_VENDORS`. Offset pagination; no cursor contract. |
| `POST /purchase-orders` | `{po_number:string, vendor_id?:UUID, amount:Decimal, currency:string default USD, description?:string, issued_date?:date, expiry_date?:date}`. Requires `MANAGE_VENDORS`. |
| `PATCH /purchase-orders/{id}` | Optional `description`, `amount:Decimal`, `expiry_date:date`, `is_open:boolean`; requires `MANAGE_VENDORS` and same-org PO. Add optimistic concurrency and validation for mutable/closed/matched records before broad use. |
| `GET /goods-receipts/po/{purchase_order_id}` | Requires `VIEW_FINANCE`; returns receipt rows including nested `goods_receipt_lines`, scoped to current org. |
| `POST /goods-receipts` | Current body is untyped dict with optional `lines` array; handler inserts receipt header then lines in a separate call. Requires `MANAGE_FINANCE`. **Integrity gap:** route-level operation is not atomic; if line insert fails, header can remain. Define a typed contract and transactional/RPC implementation before treating receipt creation as production-ready. |

## Email intake, suppliers and chart of accounts

| Operation | Verified contract and gaps |
|---|---|
| `GET /ap/email-address` | Requires `VIEW_FINANCE`; returns active organization address or `{configured:false}`. |
| `POST /ap/email-address` and `/email-address/rotate` | No request body; requires `MANAGE_FINANCE` and workspace role owner/admin. Returns managed address record. No allowlist/SPF policy is represented. |
| `GET /vendors` | Query `query?`, `risk_level?` (`low|medium|high|critical`), `limit` default 50 clamped to 1–100; requires `VIEW_VENDORS`; response array of `VendorResponse`, org-scoped. |
| `POST /vendors`, `PATCH /vendors/{vendor_id}` | Typed `VendorCreate`/`VendorUpdate`, require `MANAGE_VENDORS`; create trims/validates name and maps duplicate/domain `ValueError` to 409; update first checks same-org vendor and returns 404 if absent. Responses are `VendorResponse`. Copy exact field constraints from those schemas during ticket decomposition. |
| `GET /ap/chart-of-accounts` | `include_inactive` bool default false; requires `VIEW_FINANCE`; active accounts by default, org-scoped. |
| `POST /ap/chart-of-accounts` | `{account_code:string(1–32), account_name:string(1–200), account_type:asset|liability|equity|revenue|expense (default expense), account_subtype?, external_id?, is_active=true, is_postable=true}`; requires `MANAGE_FINANCE`; trims code/name and returns 409 on org duplicate code. |
| `PATCH /ap/chart-of-accounts/{account_id}` | Optional fields account_code/name/type/subtype/is_active/is_postable; empty updates return 400; requires `MANAGE_FINANCE` and org account; returns 404 if missing, 409 duplicate code. |
| `POST /ap/chart-of-accounts/sync` | No body; requires `MANAGE_FINANCE`; org lock prevents concurrent sync (409), absent provider is 409, provider failure is 502. Provider-specific status history is not exposed by this endpoint. |

## AP dashboard and accounting connection

| Operation | Verified contract and gaps |
|---|---|
| `GET /ap/dashboard/summary`, `/top-vendors`, `/aging` | Shared optional filters: `date_from`, `date_to`, `vendor_id`, `status`, `priority`, `currency`, `reporting_currency`, `search`; require `VIEW_FINANCE`. Summary/aging return 503 when required FX rate is unavailable. Define supported status/priority values and FX source/freshness before relying on reporting semantics. |
| `GET /ap/dashboard/invoices` | Same filters plus `ap_status`; `limit` default 50, range 1–200; `offset` default 0; `sort_by` one of `issue_date|created_at|due_date|amount` default issue_date; `sort_order` `asc|desc` default desc. Response `{items,total,limit,offset}`; each item has invoice/vendor IDs and names, invoice number, amount/currency/status/AP status/priority/tags, issue/due date, health/risk and optional reporting amount/currency/FX rate/date. Requires `VIEW_FINANCE`. **Integrity gap:** current schema exposes financial amounts and FX values as floats; specify Decimal-safe serialization and regression tolerances before financial reconciliation use. |
| `GET /integrations` | Returns `IntegrationConnectionResponse` list; ensure token secrets are excluded from serialization. |
| `POST /integrations/quickbooks/connect`, `/xero/connect` | No body; requires `MANAGE_INTEGRATIONS` and fresh MFA; responds with 307 OAuth redirect. Callback routes are provider-specific and rate-limited 20/minute. Sage route is absent despite approved scope. |
| `POST /integrations/{provider}/sync/vendors` | No body; requires `MANAGE_INTEGRATIONS`; unsupported/no active provider errors are 422/409. Route does not provide a general sync-run list/retry contract. |

## Payment instructions

| Operation | Verified contract and gaps |
|---|---|
| `GET /ap/payments/{document_id}/instructions` | Requires `AUTHORIZE_PAYMENTS`; returns that tenant's instruction models for document. |
| `POST /ap/payments/{document_id}/instructions` | Optional body: `payment_method?:string` max 40, `scheduled_date?:string`, `idempotency_key?:string` length 1–200. Requires `AUTHORIZE_PAYMENTS`; response is payment initiation result. Service is idempotent on document ID. Date format currently needs explicit validation. |
| `GET /ap/payments/instructions/{instruction_id}/events` | Requires `VIEW_FINANCE`; org checks the instruction before returning event array. |
| `POST /ap/payments/instructions/{instruction_id}/cancel` | Body `{reason:string}` length 3–500; requires `AUTHORIZE_PAYMENTS`; domain validation failures return 422. |
| `POST /ap/payments/instructions/{instruction_id}/reconcile` | Requires `AUTHORIZE_PAYMENTS`; service result; `ValueError` maps to 404. Semantics must be constrained to customer-reported status, not independent bank reconciliation. |
| `POST /ap/payments/webhook/{org_id}` | Present but deliberately disabled; always returns 503 until a signature-verifying provider exists. Never treat path `org_id` or payload status as evidence of payment. |

Keep preparation and customer-reported status separate. See spec 08 for boundary. Do not treat route presence as authorization for money movement.

## Proposed contracts still requiring product/schema approval

These are proposals, not existing routes:

| Capability | Proposed shape | Required behavior before approval |
|---|---|---|
| Matching tolerance configuration | `GET/POST /ap/matching/tolerances`, `PATCH/DELETE /ap/matching/tolerances/{id}` | Candidate fields from runtime read: scope (`org|document_type|vendor`), optional `document_type`/`vendor_id`, quantity and price percentages (Decimal), absolute amount tolerance (Decimal), and match mode (`two_way|three_way`). Request requiredness, maxima, transaction override, precedence and amount currency semantics remain undecided. Response should show configured rule and effective rule/source/version. Do not freeze or implement until table schema, scope policy and validation limits are approved. |
| Intake review | `GET /ap/intake/events`, `GET /ap/quarantine`, `POST /ap/quarantine/{document_id}/release` | Define event privacy, reviewer/admin permissions, scanner re-run and release state machine. |
| Batch status | `GET /documents/batches/{batch_id}` and retry only if persistent customer-visible batch is approved | Define durable batch semantics, partial result states, retention, idempotency and operator/customer boundary. |
| Integration recovery | Sync-run list/detail/retry and per-document accounting-sync status | Provider-specific idempotency, retry eligibility, safe error mapping and accepted-write timeout reconciliation. |
| Coding-rule simulation | `POST /ap/coding-rules/simulate` | Deterministic allowlisted conditions; no invoice persistence or provider side effect. |

## Contract test seam

Use one primary external seam: HTTP route tests with auth/org dependencies overridden, running real authorization/domain service and repository query code. Fake only external provider, email, storage and queue boundaries. Add migration-backed integration tests for tenant/FK/RLS behavior. Existing queue pagination tests are prior art. Do not test only frontend button behavior or mock route handlers in place of business behavior.
