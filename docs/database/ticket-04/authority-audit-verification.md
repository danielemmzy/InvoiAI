# Ticket 4 — dedicated authority endpoint audit verification

Date: 2026-12-01. Backend/API only. Ticket 4 remains in progress.

## Scoped implementation

`PUT /api/v2/organization-access/authorities` previously called a plain upsert
with no durable audit. It now calls `ApprovalAuthorityRepository.upsert_with_audit`
and `public.upsert_approval_authority_with_audit` in one PostgreSQL transaction.
Creation records `approval.authority_created`; update records
`approval.authority_updated`, with actual persisted before/after state and the
server-context actor, organization, resource ID and timestamp. Any required audit
insert failure aborts the authority mutation; there is no unaudited fallback.

The RPC rechecks an active same-organization owner/admin actor under lock, scopes
the target membership and rejects foreign/missing IDs without disclosing their
existence. It uses explicit columns, ignoring payload tenant/actor/identity and
active-state overrides. Upsert preserves the row ID and existing inactive state.
The request amount travels as a decimal string to PostgreSQL numeric(18,2), never
through float on this new write path. Tests verify exact database storage; this
does not claim that JSON numeric responses or legacy approval comparisons are
Decimal-safe end to end.

The additive migration is
`backend/migrations/20261201_atomic_approval_authority_audit.sql`. It changes no
tables, existing constraints, policies, approval decisions/history, frontend,
providers or CI configuration. The manifest now lists 32 migrations. Deploy the
RPC before the changed backend; an absent RPC fails closed. A backend code
rollback can leave the additive function installed unused.

This slice covers only the dedicated authority endpoint. Legacy `upsert` and
`deactivate` calls used by member-limit/invitation synchronization remain unchanged
and explicitly incomplete; this is not completion of all authority audit work
or Ticket 11. The previously verified delegation slice is preserved.

## Pinned local verification

Python 3.13.9 and existing exact `backend/requirements.txt` pins. Commands from
`backend/`, with CI-equivalent dummy settings, never hosted/source credentials:

    ruff check .
    python ../scripts/check_migration_parity.py
    pytest tests/test_authority_audit.py tests/test_authority_audit_postgres.py -q
    pytest --cov=app --cov-report=term-missing

Ruff and the 32-migration manifest check passed. The focused run passed 23 tests:
9 HTTP/repository tests and 14 disposable PostgreSQL tests. Full suite: 414 passed,
1 existing opt-in live API test skipped, 1 upstream Starlette/httpx warning.
JUnit collection confirmed 415 tests and that both new modules executed.

Red/green was observed for route dispatch to the atomic operation, actor/amount
RPC mapping, a target disappearing during the transaction, and the initially
absent SQL function. Regression tests additionally cover create/update audit
before/after values, stable resource identity, inactive-state preservation,
foreign/missing targets, current actor denial, malicious payload overrides,
finite/nonnegative limits and restricted execution grants.

The tests reuse the prior hardened disposable PostgreSQL 16.15 fixture: private
new cluster/socket, no inherited PG* routing/options, identity check before any
write, assertions enabled, and shutdown/directory deletion verified. Audit-failure
injection exists only inside rolled-back disposable transactions. It proves
that failed creation leaves no authority/audit and failed update preserves the
entire original authority row plus its prior audit. It is not a full migration
replay or hosted audit-failure injection claim.

## Hosted staging verification

The staging connector returned `https://woobcttpojvnegwnheds.supabase.co` immediately
before applying this migration. Source/production was not accessed. No customer
data was copied or used.

Hosted ledger readback: `20261201165822`, `atomic_approval_authority_audit`.
The connector assigns its own version; historical discrepancies were not
rewritten and full hosted ledger parity is not claimed. `pg_proc` readback
confirmed SECURITY DEFINER, pinned `search_path=pg_catalog, public`, execute for
`service_role` only (not PUBLIC/anon/authenticated), and exact body equality to
the repository (MD5 `20a3f1c2b17dccbe956d243fbf948857`, equality only).

Executed `backend/tests/sql/ticket4_authority_staging.sql` through the verified
staging connector. It creates two synthetic organizations/users inside a
transaction and checks creation/update with attributed before/after audit,
exact numeric database storage, ignored payload identity overrides, safe foreign
and missing membership IDs, foreign/inactive/unprivileged actor denial, and one
stable authority resource. All assertions passed. The transaction rolled back;
post-rollback readback returned:

    synthetic_users=0
    synthetic_organizations=0
    synthetic_authorities=0
    synthetic_audits=0

Hosted checks exercise the actual database RPC, not live FastAPI/auth/worker
integration. HTTP tests use isolated dependency overrides. Staging runtime
credentials are still absent, so live API/worker verification remains blocked.

## Review, CI and remaining gates

Independent standards/security and spec reviews of the staged diff against
`28105c8678503b971f5bc5e312e8d461aedeb735` found no new bugs, security blockers,
or scope violations. Implementation commit
`aa3ef7cd3ee767efb9ca0c7c631b2ecb1925f59d` passed GitHub Actions run `46698352301`
on 2026-12-01: backend, frontend and both Docker builds succeeded, without changes
to frontend/CI files. Backend logs confirm all 23 new tests executed, including
14 actual PostgreSQL tests: 415 collected, 414 passed, 1 opt-in live test skipped,
1 upstream warning. Ruff and the 32-migration manifest check passed.
`gh pr checks 9` confirmed the implementation checks passed.

The clean starting checkpoint was `28105c8678503b971f5bc5e312e8d461aedeb735`, whose
Actions run `46695004400` passed before this slice. Previous CI/frontend fixes
and the delegation audit implementation were not repeated or undone.

Ticket 4 stays open for live two-tenant workers and remaining role/access-profile,
member-limit/legacy-authority synchronization, group and invitation audit paths.
Ticket 11 Decimal comparison/response behavior is not completed by this change.
Draft PR #9 remains the existing integration PR, with conflicts against main;
no merge, rebase or force-push is part of this unit.
