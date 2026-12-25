# Batch V3-2 gated schema and contract proposals

Status: **proposal only — not authorized, not applied, not added to
`backend/migrations/`**. Batch V3-2 added no migration and performed no durable
financial or case write. Existing migration parity remains 113 files. Each
proposal below is the smallest schema/API extension identified by the Batch
V3-2 source trace; it must not be implemented until the Product Owner authorizes
the requirement, the exact durable semantics are accepted, and the disposable
PostgreSQL plan is executed with evidence under `docs/database/ticket-*`.

General rules for every proposal:

- No proposal creates a second ledger, balance store, double-entry system,
  payment execution path, provider writeback or accounting-period lock.
- Reads remain read-only and side-effect free. Existing financial engines and
  tables are reused; expected credits/refunds/statements never reduce AP unless
  a separately qualified accounting workflow authorizes an actual application.
- Every write RPC is `security definer`, pinned `search_path`, service-role only
  or caller-bound with active-membership permission checks, and written with its
  audit row in one transaction (rollback on audit failure).
- Rollback drops the new functions/policies/tables in reverse order. No existing
  financial row is deleted or rewritten by rollback.
- Disposable verification uses the private Unix-socket fixture in
  `backend/tests/test_delegation_audit_postgres.py` (no source env, no hosted
  DB, no existing PostgreSQL instance), with a fresh migration parity run.

## 1. Durable case/review identity, immutable evidence and idempotent review

### Existing persistence reused

`organizations`, `org_members`, `audit_logs`; source rows stay in
`documents`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`,
`goods_receipt_lines`, `payments`, `payment_allocations`, `vendor_credits`,
`vendor_credit_applications` and `vendor_credit_events`. Case identity and
evidence digests remain deterministic (UUID5/content SHA-256); a durable row
only records the case anchor, immutable evidence snapshots already reviewed and
human review annotations. It has **no financial effect**: no approve/pay/apply/
close/accounting write, no update to any financial table, no period lock.

### Minimal proposed migration (file name only after authorization)

`20270105_ticket55_reconciliation_case_reviews.sql`

```sql
-- Sketch, not applied. IDs are computed by the API and rechecked by the RPC.
create table public.reconciliation_cases (
    id uuid primary key,                       -- stable UUID5 from org+workflow+source identity
    org_id uuid not null references public.organizations(id),
    supplier_id uuid,
    purchase_order_id uuid,
    workflow text not null check (workflow in
      ('supplier_advances','credits_and_refunds','delivery_vs_invoice','statements_close')),
    case_key text not null check (length(case_key) between 1 and 256),
    latest_evidence_version text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (org_id, case_key)
);

create table public.reconciliation_case_evidence (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    case_id uuid not null references public.reconciliation_cases(id) on delete restrict,
    evidence_version text not null,
    payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
    payload jsonb not null,
    observed_at timestamptz not null default now(),
    unique (case_id, evidence_version),
    unique (id, org_id)
);

create table public.reconciliation_case_reviews (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    case_id uuid not null references public.reconciliation_cases(id) on delete restrict,
    actor_id uuid not null references public.org_members(user_id),
    idempotency_key text not null check (length(idempotency_key) between 1 and 128),
    request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
    expected_version text not null,
    action text not null check (action in
      ('inspect','acknowledge_review_only','request_evidence')),
    note text check (note is null or length(note) <= 4000),
    created_at timestamptz not null default now(),
    unique (org_id, actor_id, idempotency_key)
);
```

The evidence payload is append-only (update/delete revoked from all roles;
only the service role can insert through a server RPC). Review rows are
append-only too; a review never mutates evidence. `audit_logs` receives a
matching event in the same transaction (`reconciliation.review_recorded`,
`old_values`/`new_values` excluding raw notes beyond the reviewed bounds).

`public.record_reconciliation_review(p_org_id uuid, p_case_id uuid,
p_actor_id uuid, p_idempotency_key text, p_request_sha256 text,
p_expected_version text, p_action text, p_note text)` returns the original
review on identical `(org,actor,idempotency_key,request_sha256)` replay even
if the status later changed (lost-response recovery), raises `22023` when the
same key carries a different request hash, raises `40001`/`409`-equivalent
`P0001` on stale `expected_version`, locks the case row `for update`, checks
the actor's active membership and existing `finance:view` permission, and
verifies the case's org/supplier scope matches the caller. The source-derived
version remains the optimistic concurrency token; recording a review never
changes a financial version and never sets `is_lock=true`.

RLS: enable on all three tables. `authenticated` gets `select` only with
`org_id in (select org_id from public.org_members where user_id = auth.uid()
and is_active)`; no direct insert/update/delete grants. All mutations go
through the RPC or service role. Add `ticket4`-style caller guard/identity
checks rather than trusting `p_org_id`/`p_actor_id` from the body.

### Rollback

```sql
revoke all on function public.record_reconciliation_review(
  uuid, uuid, uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
drop function public.record_reconciliation_review(
  uuid, uuid, uuid, text, text, text, text, text);
drop table public.reconciliation_case_reviews;
drop table public.reconciliation_case_evidence;
drop table public.reconciliation_cases;
```

### Disposable PostgreSQL verification plan

1. Apply existing 113 migrations in an ephemeral Unix-socket cluster, then this
   migration; assert function ACL (`anon`/`authenticated` cannot execute),
   `security definer`, pinned `search_path`, and RLS enabled on all three tables.
2. Seed two orgs/actors/suppliers/cases. Verify same-org read, foreign-org and
   foreign-supplier denial, and no exposure through an unrelated case ID.
3. Fire two concurrent identical review requests with one idempotency key;
   assert exactly one review/audit row and identical returned review.
4. Fire the same key with a changed request hash; assert conflict and no row.
5. Fire a stale `expected_version`; assert refusal and no audit mutation.
6. Inject an `audit_logs` trigger failure; assert the review and case header
   update roll back entirely.
7. Snapshot counts/values of every financial table before/after; assert no
   financial write. Assert close/period-lock fields do not exist.
8. Attempt direct authenticated insert/update/delete on all three tables; assert
   denied by grants/RLS.

## 2. Expected credit/refund lifecycle (requires qualified authority)

Existing `vendor_credit_events` supports only recorded `created`, `applied` and
`cancelled` events and has no authoritative return, refund request,
acknowledgement, booked-refund or cash-receipt source. Reading those events is
already implemented as non-authoritative evidence only. New durable lifecycle
states must wait for Product Owner/authority qualification; **do not**
repurpose credit events as refund or cash proof.

### Minimal proposed persistence (separate from vendor credit ledger)

`20270106_ticket56_reconciliation_refund_evidence.sql`

```sql
create table public.reconciliation_refund_claims (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    supplier_id uuid not null,
    credit_note_id uuid references public.vendor_credits(id),
    claim_kind text not null check (claim_kind in
      ('expected_credit','refund_requested','refund_acknowledged',
       'refund_overdue','refund_received_booked')),
    currency text not null check (currency ~ '^[A-Z]{3}$'),
    amount numeric(18,4) not null check (amount > 0),
    due_date date,
    evidence_sha256 text not null check (evidence_sha256 ~ '^[0-9a-f]{64}$'),
    evidence jsonb not null,
    created_by uuid not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (claim_kind <> 'refund_received_booked' or credit_note_id is not null)
);

create table public.reconciliation_cash_receipt_evidence (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    refund_claim_id uuid not null references public.reconciliation_refund_claims(id),
    source_kind text not null check (source_kind in ('bank_statement','provider_import')),
    source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
    amount numeric(18,4) not null check (amount > 0),
    currency text not null check (currency ~ '^[A-Z]{3}$'),
    received_on date not null,
    observed_at timestamptz not null default now(),
    unique (org_id, refund_claim_id, source_sha256)
);
```

No money movement is created. `cash_received_proven` is true only when a
qualified `reconciliation_cash_receipt_evidence` row exists for the same
org/supplier/currency/claim; a credit event or `refund_received_booked` state
alone never sets it. Transitions are restricted by an RPC, not direct table
updates, with idempotent keys and audit rows. AP netting remains forbidden here.

Rollback: drop the two tables and any transition function; no existing
`vendor_credits`/`applications` rows are modified. Disposable PG tests mirror
section 1 plus cross-currency/amount mismatch, duplicate evidence idempotency,
and assertion that expected/requested/booked states do not change any payable
or AP balance.

## 3. Supplier statement imports and line reconciliation

No authoritative supplier-statement table exists; `VendorStatementService` and
`ticket41_vendor_statement_aggregate` are internal read models over documents
and payments and must not be substituted for supplier statement evidence.

`20270107_ticket57_reconciliation_statement_imports.sql`

```sql
create table public.reconciliation_statement_imports (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    supplier_id uuid not null,
    currency text not null check (currency ~ '^[A-Z]{3}$'),
    statement_period_start date,
    statement_period_end date,
    source_file_sha256 text not null check (source_file_sha256 ~ '^[0-9a-f]{64}$'),
    imported_by uuid not null,
    imported_at timestamptz not null default now(),
    unique (org_id, supplier_id, currency, source_file_sha256)
);

create table public.reconciliation_statement_lines (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    import_id uuid not null references public.reconciliation_statement_imports(id) on delete cascade,
    row_number integer not null check (row_number > 0),
    line_date date,
    reference text,
    description text,
    amount numeric(18,4) not null,
    currency text not null check (currency ~ '^[A-Z]{3}$'),
    unique (import_id, row_number)
);

create table public.reconciliation_statement_matches (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations(id),
    statement_line_id uuid not null references public.reconciliation_statement_lines(id) on delete cascade,
    target_kind text not null check (target_kind in ('invoice','payment','credit_note')),
    target_id uuid not null,
    match_status text not null check (match_status in
      ('matched','partial','missing_in_system','missing_on_statement','duplicate','discrepancy')),
    matched_amount numeric(18,4),
    evidence_sha256 text not null check (evidence_sha256 ~ '^[0-9a-f]{64}$'),
    reviewed_by uuid,
    reviewed_at timestamptz,
    unique (statement_line_id, target_kind, target_id)
);
```

RLS is org-membership scoped; imports/lines/matches are inserted by a server
import/reconciliation RPC only. Statement rows and matches never update
documents, payments, credits, balances or period status. Close checklist/export
remains read-only; no accounting-period lock is implied. Rollback drops matches,
lines, imports and their functions. Disposable PG tests cover mixed currencies,
duplicate lines/imports, partial match evidence, cross-org/supplier isolation,
and no financial-table mutation.

## 4. FreePi 2: purchase-order create idempotency and lost-response recovery

Current contract: `POST /purchase-orders` creates a new UUID and calls
`create_purchase_order_with_audit`; there is no server idempotency key, so two
identical POSTs create two rows (proved in
`tests/test_v3_batch2_closure.py`). `GET /purchase-orders/{id}` is org-scoped
and returns the record; the frontend fence + attempt store remains necessary
until this proposal is authorized and implemented.

`20270108_ticket58_purchase_order_idempotency.sql`

```sql
create table public.purchase_order_create_requests (
    org_id uuid not null references public.organizations(id),
    actor_id uuid not null,
    idempotency_key text not null check (length(idempotency_key) between 1 and 128),
    request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
    purchase_order_id uuid not null references public.purchase_orders(id),
    created_at timestamptz not null default now(),
    primary key (org_id, actor_id, idempotency_key)
);
```

Add `public.create_purchase_order_idempotent_with_audit(p_org_id uuid,
p_actor_id uuid, p_payload jsonb, p_idempotency_key text, p_request_sha256 text)
returns jsonb` (reusing the existing identity/permission/vendor checks and
audit insert). It takes a transaction advisory lock on the key or inserts the
claim row with `on conflict do nothing`; on replay it returns the original PO
when the request hash matches, raises `22023` on a mismatched hash, and never
creates a second PO/audit row. Request hash binds normalized org, actor,
vendor_id, po_number, amount, currency, description, issued_date, expiry_date
and is_open. The HTTP router sends a server-computed hash from the parsed
payload; `idempotency_key` is optional for compatibility, with existing
behaviour unchanged when absent. `GET /purchase-orders/{id}` remains the
readback proof; add an exact-identity lookup helper by `(org_id, po_number,
vendor_id)` only if a later contract requires it.

Rollback: drop the new RPC and table. Disposable PG tests: two concurrent
requests with one key create one PO and one audit row; identical retry returns
the same PO; same key with changed amount/vendor/number refuses; key is scoped
to org+actor; foreign vendor still refuses before insert; audit failure rolls
back request row and PO; inactive actor refused; legacy RPC unchanged.

## 5. FreePi 3: onboarding/auth additive requirements

Existing contract-ready behavior is verified locally (synthetic tests plus
disposable PostgreSQL): resumable draft ownership, atomic completion with
duplicate prevention, member invitation/acceptance, membership-derived
workspace listing/switching and MFA factor/recovery security. The three gaps
below are not invented in backend code ahead of authorization.

### 5a. Terms consent at onboarding completion

`OnboardingComplete` has no terms field today (a frontend checkbox would be
silently dropped by the current Pydantic model). Proposed minimal persistence:
`terms_acceptances(id uuid pk default gen_random_uuid(), user_id uuid not null
references auth.users(id), org_id uuid not null references
public.organizations(id), terms_version text not null, accepted_at timestamptz
not null default now(), unique (user_id, org_id, terms_version))` with RLS
own-user select and service-role-only insert. Extend the request contract with
`terms_accepted: true` + `terms_version` after Product Owner supplies the
approved Terms text/version; `complete_onboarding_workspace` validates the
version and inserts the acceptance row in the same transaction (rolling back
the workspace on failure) and writes the version into the audit event. Do not
add acceptance to signup unless separately approved. Rollback drops the table
and restores the RPC signature. Disposable PG tests verify required version,
atomic rollback on failure, no duplicate acceptance, and no role/permission
side effect from any onboarding answer.

### 5b. Onboarding invitation acceptance

The existing authenticated endpoints are `POST /api/v2/members/accept-invite`
(`{"token": ...}`) and `GET /api/v2/workspaces`; there is no onboarding-scoped
route or pre-signup invitation preview. Smallest contract addition needs **no
schema migration**: add an authenticated, non-enumerating
`GET /api/v2/onboarding/invitations/{token}` preview (org display name, invited
email masked, role, expiry/status; 404 for unknown/expired without revealing
which), then direct the user through existing sign-in/verification and reuse
`POST /members/accept-invite`, followed by `GET /workspaces` to select the new
workspace. If a pre-auth preview is required, cap it by signed token and rate
limit and do not return tenant financial data. No onboarding answer grants a
role beyond the invitation's server-side membership role.

### 5c. MFA recovery-code acknowledgement

`POST /api/v2/auth/mfa/verify` returns newly generated recovery codes once on
enrollment, but factor verification only proves TOTP; it does not prove the
user saved the codes and nothing persists acknowledgement. Minimal proposal:
add `auth_mfa_recovery_batches(user_id uuid primary key references
auth.users(id) on delete cascade, batch_id uuid not null, created_at timestamptz
not null default now(), acknowledged_at timestamptz)`; change
`replace_auth_mfa_recovery_codes` to rotate `batch_id` and clear
`acknowledged_at`, return the batch ID to the verify response alongside codes,
and add service-role/caller-bound `acknowledge_auth_mfa_recovery_codes(p_user_id,
p_batch_id)` plus `POST /api/v2/auth/mfa/recovery-codes/acknowledge` (authenticated
user, matching current batch only). Acknowledgement is an explicit user
declaration, **not** proof codes were stored offline; keep wording honest.
Rollback drops the new table/function and restores the old replace function
signature. Disposable PG tests cover batch rotation invalidating old
acknowledgements, idempotent ack, wrong-user/batch refusal, and no secrets in
audit logs.

## Explicitly not proposed

No durable financial mutation, allocation reservation, refund cash movement,
accounting entry, QuickBooks/AP-credit vs prepaid mapping, accounting-period
close, provider POST/PUT/DELETE, deployment or hosted migration. D1/D5/D7/D9
holds remain open; independent acceptance (Kevin) and production readiness are
separate from producer verification.
