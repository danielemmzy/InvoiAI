# Ticket 4 — proposed bootstrap RPC remediation (NOT APPLIED)

Later explicit owner approval and execution supersede the proposal-only status:
see `../approved-remediation-rollout-20261203.md`. This exact SQL/hash was applied
as separate migration `20261203231308 / ticket4_claim_onboarding_workspace_guard`
and verified, followed by package migrations 14–31. Ledger now 49 rows. Do not
apply this file again; its safety precondition rejects replay by design. The SQL
file and historical local proof below remain unchanged.

Status: investigation and disposable local proof complete; approval required.
No staging SQL mutation, migration-ledger write, migration 13 replay, or migration
14–31 execution is included. This directory is deliberately outside both
`backend/migrations/` and `corrected-package/`; do not register or deploy it by
assuming the prior package authorization covers this proposal.

## Root cause and exact current boundary

A scoped, repeatable-read READ ONLY inspection on December 3, 2026 at
22:51:23 UTC confirmed the same deployed SQL-language function body, MD5
`d9d3585875152e4e4747b3f311b78f4b`. The exact function/helper definitions and
related table/policy metadata are in `scoped-catalog-20261203.json`. Only the
approved staging connection was used. No backup, decryption or migration-prefix
checks were repeated; no behavior probe was sent to hosted staging.

The bootstrap loop in both canonical and corrected migration 13
(`20261202_ticket4_z_caller_permissions.sql:360–383`) searches for a BEGIN token
before injecting a PL/pgSQL guard. The actual SQL-language UPDATE body has no
BEGIN. Replacement changes nothing, yet execution is granted to authenticated.
The original service-only grant is in
`backend/migrations/20261109_resumable_business_onboarding.sql:26–34`.
The existing fixture at `backend/tests/test_ticket4_caller_permissions_postgres.py:52`
uses a PL/pgSQL dummy and therefore did not reveal the defect.

Current deployed metadata:

- Signature/return: `public.claim_onboarding_workspace(p_user_id uuid) RETURNS uuid`.
- LANGUAGE sql; SECURITY DEFINER; owner postgres; VOLATILE; CALLED ON NULL INPUT;
  PARALLEL UNSAFE; search_path `public, pg_temp`; no function comment.
- Exact ACL: `{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}`.
  No anon or PUBLIC EXECUTE. These API roles are NOLOGIN. Hosted postgres is
  BYPASSRLS but not a superuser.
- `onboarding_drafts`: postgres-owned, RLS enabled, not forced; owner policy,
  caller own-draft policy and restrictive own-draft ceiling. Authenticated has
  SELECT/INSERT/UPDATE only; service_role retains its existing broader table ACL.
- The definer bypasses that table's RLS; adding another row policy would not fix
  this RPC. A caller identity decision must precede its privileged UPDATE.
- Deployed constraints have a user FK and unique user_id but NO workspace_id FK.
  The old canonical CREATE TABLE's workspace FK does not describe this target.
  The new fixture preserves the deployed constraint shape, allowing a UUID to
  be reserved before an organization row exists.

The intended boundary is the existing bootstrap contract, not tenant membership
or finance authority: a new user may have no workspace membership yet. A trusted
service-role JWT may intentionally lack sub and act for another user. Checking
only `auth.uid() = p_user_id` would break that existing trusted-service contract;
using only IS DISTINCT FROM also fails to reject two NULLs without explicit
non-null requirements for authenticated identity.

The proposal uses the same `auth.role()` / `auth.uid()` trust convention as the
already guarded bootstrap siblings. Captured helper definitions support both
legacy `request.jwt.claim.role/sub` GUCs and JSON `request.jwt.claims`; both paths
were tested. The role context must come from verified PostgREST JWT processing.
It is not a defense against a holder of arbitrary SQL credentials setting GUCs,
or against compromise of the trusted service credential. Current user API scopes
use caller JWTs; service clients are denied in the public API process
(`backend/app/core/supabase.py:129–141, 231–268, 301–329`). No new trust in a
user-supplied header or RPC argument is added.

The retained adapter is `OnboardingDraftRepository.claim_workspace_id`
(`backend/app/repositories/organization/onboarding_draft_repository.py:51–62`).
Static call tracing found no active application caller of that method; the
current complete-onboarding path uses the separate atomic
`complete_onboarding_workspace` RPC (`organization_service.py:83–205`).
The proposal preserves the existing service grant for compatibility rather than
inventing a new worker workflow. Verified-user HTTP dependencies and sibling
workspace ownership/membership checks are not changed. The RPC does not create
an organization or grant membership and does not newly require membership/MFA.

## Smallest correction and before/after behavior

Replace only the target function, using CREATE OR REPLACE so its OID, owner and
ACL survive. Switch its implementation language deliberately to PL/pgSQL for
an explicit 42501 exception before accessing the draft. This is not a test
substitution: each test fixture first installs and verifies the exact deployed
SQL predecessor, then applies this exact draft only inside a fresh local cluster.

| Execution context | Before | Proposed behavior |
| --- | --- | --- |
| Authenticated, own non-null sub/target | Reserve or reuse one UUID | Same; update timestamp remains transaction `now()` |
| Authenticated, foreign existing/missing/completed target | Returns foreign UUID or NULL; may mutate foreign row | Same `42501 / Not authorized` before any lookup/update; no workspace ID in diagnostics |
| Authenticated, missing role/sub or NULL target | Could succeed or return NULL | Deny 42501 |
| anon, including a supplied sub | EXECUTE denied | Unchanged grant denial |
| Trusted service role, absent or different sub | Operate on supplied user | Preserved; missing/completed/NULL target still returns NULL |
| Own missing/completed draft | NULL; no update | Preserved |

Before and after EXECUTE privileges remain exactly: postgres, authenticated,
service_role. No grants, revokes, role memberships, policies, table definitions,
constraints, triggers or sibling functions are changed. The tightened function
search_path is `pg_catalog, pg_temp`; table/auth references are schema-qualified,
and UUID/time functions explicitly use pg_catalog. Unrelated function definitions
and ACLs, target OID/owner/ACL/return/volatility/strictness/parallel/comment and all
fixture table policies/ACLs/constraints were compared before/after and matched. The comparison covers loaded helper/fixture functions,
not the captured onboarding siblings (which are not installed in this minimal
fixture). Their preservation follows from the target-only DDL and the separate
existing onboarding/bootstrap regression run, not an exaggerated sibling snapshot
claim. Replay comparison also includes the target's full definition, language
and path; the intended-change comparison excludes only those three fields.

The precondition deliberately refuses drift in the captured body, language,
owner, security mode, strictness, volatility, parallel mode, path or ACL ordering.
These are explicit checked attributes, not a claim to compare every pg_proc
column or the full hosted schema. This also makes
accidental repeat application fail safely. It does NOT repair a mismatch or
rewrite a ledger. The local fixture's first GREEN setup had 17 errors because
its equivalent ACL was in a different order; the fixture was corrected to match
staging exactly, and the draft's safety check was not relaxed.

## Exact proposed SQL (full file)

```sql
-- DRAFT ONLY: separate Ticket 4 remediation; NOT approved for staging execution.
-- Do not add to the approved 31-file package or replay migration 13.
-- Expected predecessor is the exact halted SQL-language function. Preserve its
-- OID, owner and ACL through CREATE OR REPLACE; do not broaden any privilege.
begin;

do $precondition$
begin
    if not exists (
        select 1
        from pg_catalog.pg_proc p
        join pg_catalog.pg_language l on l.oid = p.prolang
        where p.oid = pg_catalog.to_regprocedure('public.claim_onboarding_workspace(uuid)')
          and l.lanname = 'sql'
          and p.prosecdef
          and not p.proisstrict
          and p.provolatile = 'v'
          and p.proparallel = 'u'
          and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
          and pg_catalog.md5(p.prosrc) = 'd9d3585875152e4e4747b3f311b78f4b'
          and p.proconfig = array['search_path=public, pg_temp']::text[]
          and p.proacl::text = '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'
    ) then
        raise exception 'Unexpected claim_onboarding_workspace predecessor'
            using errcode = '55000';
    end if;
end;
$precondition$;

create or replace function public.claim_onboarding_workspace(p_user_id uuid)
returns uuid
language plpgsql
volatile
called on null input
parallel unsafe
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
    v_workspace_id uuid;
begin
    -- Explicitly retain trusted service-role calls without a JWT user subject.
    if auth.role() is distinct from 'service_role' then
        if auth.role() is distinct from 'authenticated'
           or auth.uid() is null
           or p_user_id is null
           or auth.uid() is distinct from p_user_id then
            raise exception 'Not authorized' using errcode = '42501';
        end if;
    end if;

    update public.onboarding_drafts as d
       set workspace_id = coalesce(d.workspace_id, pg_catalog.gen_random_uuid()),
           updated_at = pg_catalog.now()
     where d.user_id = p_user_id
       and d.completed = false
    returning d.workspace_id into v_workspace_id;

    return v_workspace_id;
end;
$function$;

commit;
```

Draft SHA-256:
`36652d982c30d8cda7c57092c880ec2b1aaa5ca181096fa9132a9b8e720ec0ca`

## Executed RED / GREEN proof

- RED, exact deployed SQL predecessor, foreign-user case: **1 failed, 0 errors**
  in 0.96 s, `FOREIGN_SQL_BOOTSTRAP_ACCEPTED: expected caller identity denial`.
  This was reproduced before writing the draft and repeated after correcting
  fixture ACL ordering.
- First focused GREEN (before adding metadata/replay checks): **17 passed**.
- Initial integrated focused/related run: **58 passed, 0 failed, 0 skipped** in
  6.10 s: 19 proposal cases plus 39 existing cases.
- Targeted review then identified missing strictness/volatility/parallel-mode
  predecessor checks. Three new drift tests reproduced acceptance before the
  correction (`DID NOT RAISE`), then passed after explicit checks and declarations
  were added. An earlier concatenation attempt lacked a statement separator and
  failed with a SQL syntax error; it was corrected before the genuine drift RED
  evidence was collected and is not counted as that RED.
- Final reviewed run: **64 passed, 0 failed, 0 skipped** in 9.63 s: **25 proposal
  cases plus 39 existing cases**. Do not add overlapping run counts. One existing
  Starlette/httpx deprecation warning. The three additional legacy-claim tests
  confirm the actual helpers' precedence, including conflicting values; they
  do not prove hosted request-context integrity.
- Final proof: `reviewed-proof-20261203.json`, enumerating all 64 cases and the
  review dispositions. `local-proof-20261203.json` preserves the earlier draft
  hash, initial 58-case run and fixture setup failure as historical evidence;
  its earlier draft hash is not the final SQL hash above. Raw test reports stay
  in private scratch, not Git.
- Tests use actual SET ROLE authenticated/anon/service_role, captured real auth
  helpers, UUID reservation/retry, exact generic denial and diagnostic redaction,
  unchanged state on denial, direct RLS checks, service-without-sub compatibility,
  NULL/no-op semantics, metadata preservation, pinned path, refused replay,
  individual predecessor drift rejection and conflicting legacy/JSON claims.
- Disposable fixture verifies fresh data_directory, private socket/no TCP,
  enabled assertions despite hostile PG environment, stops in finally and
  asserts data-directory removal. No local test accepts a hosted DSN.

Reproduction from the repository root, using only existing binaries/dependencies:

```sh
local_pytest() {
  local mode="$1"
  shift
  env -i HOME=/home/developer \
    PATH=/home/developer/InvoiAI/.venv/bin:/usr/bin:/bin LANG=C.UTF-8 \
    TMPDIR=/home/developer/.hermes/cache/scratch PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/home/developer/InvoiAI/backend INVOIA_ENV_FILE=/dev/null \
    SUPABASE_URL=http://127.0.0.1:1 SUPABASE_ANON_KEY=local-synthetic-anon \
    SUPABASE_SERVICE_KEY=local-synthetic-service \
    SECRET_KEY=local-synthetic-secret-at-least-32-characters \
    OPENAI_API_KEY=sk-synthetic-not-a-real-key \
    STRIPE_SECRET_KEY=sk_test_synthetic STRIPE_WEBHOOK_SECRET=whsec_synthetic \
    REDIS_URL=redis://127.0.0.1:1/0 \
    INVOIA_TEST_PG_BIN=/home/developer/.local/share/invoiai/ticket4-recovery/pgtools/usr/lib/postgresql/17/bin \
    LD_LIBRARY_PATH=/home/developer/.local/share/invoiai/ticket4-recovery/pgtools/usr/lib/x86_64-linux-gnu \
    INVOIA_TEST_CLAIM_REMEDIATION="$mode" \
    /home/developer/InvoiAI/.venv/bin/python -m pytest \
    -q -p no:cacheprovider -p no:randomly --tb=short "$@"
}
# RED: expected failure against unchanged deployed SQL shape.
local_pytest 0 \
  'docs/database/ticket-04/remediation-proposal/test_claim_onboarding_workspace.py::test_authenticated_foreign_existing_missing_completed_have_same_denial[victim]'
# GREEN: load the draft only into the disposable cluster.
local_pytest 1 -rs \
  docs/database/ticket-04/remediation-proposal/test_claim_onboarding_workspace.py \
  backend/tests/test_ticket4_caller_permissions_postgres.py \
  backend/tests/test_ticket4_workspace_bootstrap_postgres.py \
  backend/tests/test_ticket4_ac7_atomic_workspace.py \
  backend/tests/test_ticket4_ac7_workspace_plumbing.py \
  backend/tests/test_onboarding_schema.py
```

This convenience function is equivalent to the executed `env -i` commands. The
recorded RED command omitted the remediation flag; `0` has the same no-apply
behavior. All credential-shaped values above are synthetic test inputs, not
credentials loaded from any environment file.

## Limits, required staging delta and resume decision

Targeted read-only security review found the guard sound under the captured
helper definitions and trusted JWT/GUC context. Its predecessor-check and replay
observer findings were corrected and exercised locally; its sibling-proof
limitation is now stated explicitly above. No reviewer ran hosted behavior tests.
In particular, nonempty legacy role/sub GUCs win over JSON claims: a trusted
legacy service role bypasses the subject check even if JSON says authenticated.
An attacker must not control those GUCs. Neither this proposal nor local tests
certify hosted context setup/reset; that remains a deployment/runtime boundary.

This proves a local correction, not hosted deployment, PostgREST behavior or
Ticket 4 acceptance. The minimal local schema uses PostgreSQL's builtin UUID
column default instead of the hosted extensions-schema alias. The owner is a
local superuser rather than hosted postgres with BYPASSRLS; both bypass owner
RLS. No hosted JWT/request/worker/MFA behavior was exercised, and no broad
backend/frontend rerun or dependency installation was needed for this proposal.

If explicitly approved, the staging operation would be one separate migration
transaction that replaces only this function after the exact predecessor check.
A normal migration runner should append its NEW remediation ledger record
atomically under a separately approved unique version; do not edit migration
13's record, run it again, or place this file inside the approved package. The
payload contains no manual ledger DML. Existing signature/OID is retained; no
PostgREST signature-cache change or application deployment is proposed.

The correction is independent of migration 13 replay and of migrations 14–31.
Static review of those remaining files found no reference to this RPC or the
onboarding_drafts table. That is not proof every remaining migration is safe.
After separate approval/application and exact function/ACL plus security readback,
resume could be considered at migration 14 with the original package untouched,
accounting for the additional legitimate remediation ledger row in subsequent
readback expectations. Do not reuse the old hard-coded expected ledger count
blindly or bypass its mismatch. No resume is authorized by this proposal, and
this correction does not clear unrelated AC7 409 contracts or close Ticket 4.

Staging remains at the user's documented 30-row halted checkpoint; only scoped
read-only metadata was inspected in this task. Production was not accessed.
No package/historical SQL, ledger or database state was modified.
