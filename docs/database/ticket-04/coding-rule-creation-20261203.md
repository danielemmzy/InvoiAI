# Ticket 4 — save-as-coding-rule security boundary

Date: 2026-12-03. Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`.
Ticket 4 remains **OPEN**. Local-only implementation and verification; no hosted
access, staging writes/migrations, deployment, commit, push, merge or subagents.
The completed manual chart-of-accounts implementation was not reopened.

## Boundary selected and completed

POST `/ap/coding-rules` was a reachable unaudited direct insert. It determines
future GL coding suggestions, so it is financial configuration under AC7.
The route now invokes `ticket4_create_coding_rule` through the existing
`APMutationService`, with no direct-write, service-role or older-adapter fallback.
No coding-rule update/delete endpoints or financial approval/reset contracts
were introduced. The existing list route and matching semantics are unchanged.

The additive RPC:

- Is SECURITY DEFINER with `search_path=pg_catalog,public`; only `authenticated`
  has EXECUTE, and JWT role must independently be authenticated.
- Reuses the real `ticket4_assert_caller` for JWT subject/actor binding, active
  membership/profile permissions and `finance:manage`. Fresh MFA follows the
  existing canonical policy (owner/admin step-up, not a new all-role policy).
- Share-locks membership/profile and same-organization GL/vendor references.
  The GL account must explicitly be active and postable. Missing and foreign
  references have equivalent public denials. Permissions/MFA are rechecked
  after reference lock waits.
- Validates JSON fields/types independently of Pydantic. Rule ID, organization,
  creator, activation and initial match count are server-derived. Text matching
  fields, optional vendor and existing priority defaults are preserved.
- Rejects non-null department/cost-center/project/tax IDs. Their authoritative
  tenant/type relationships were not established by the relevant source; no
  guessed tables, silent field dropping or unsupported dimensional authority is
  enabled. Null assignments remain accepted. This is a fail-closed restriction,
  not delivery of those dimension contracts.
- Inserts the rule and required `ap.coding_rule_created` event together, with
  actual full after snapshot, empty before snapshot and actor/org/resource IDs.
  The existing envelope trigger supplies correlation/source/outcome metadata.
  Raising or row-suppressing persistence/audit triggers roll back the transaction.
- Returns the full stored rule. The adapter rejects invalid/foreign response
  identities, mismatched actor/account/vendor and inactive results before success.

The POST still creates a new rule per successful call; the existing API has no
idempotency key. Identical retries and simultaneous calls therefore create
separate rules, each with its own mandatory audit. No deduplication contract was
invented and no existing rule is silently overwritten. Retries after authority
revocation fail. Existing approved invoice coding snapshots remain untouched.
Worker counter updates and downstream automatic coding writes are not certified
or changed by this creation-only configuration boundary.

AP exception resolve/waive was not selected: its current service combines
financial state changes with non-durable task dispatch and workflow resumption.
That requires a separate complete dispatch/state contract rather than a partial
atomic-audit patch. The next independent candidate is starter-chart seeding.

## Verification actually executed

Python 3.13.9 and existing scratch PostgreSQL 16.15 were reused without installing
or rebuilding infrastructure. The existing fixture creates identity-verified,
private Unix-socket clusters with TCP disabled and libpq routing/options stripped.
Tests used `/dev/null` configuration and inert synthetic service settings; live
staging opt-in and remote-parity URL were unset. Source/default environment files
were not opened or modified. Failure injection and synthetic writes were local
and disposable only; this is not full clean-install or hosted-schema proof.

- Initial tracer: **1 failed**, because the old route touched the forbidden
  direct-table seam. It passed after RPC conversion.
- Initial route regression: **4 failed / 13 passed**; four legacy fake-database
  tests still asserted direct persistence. They were retargeted to explicit RPC
  results/denials and no-fallback assertions.
- First focused module run: **59 passed**, subsequently expanded with active
  custom-profile/revocation and mismatched-vendor response cases.
- First broader regression: **145 passed**, before a second legacy test module
  was discovered by the full suite.
- First full run: **4 failed / 1730 passed / 1 skipped**, solely in
  `test_approval_rules_configuration.py` (despite its name, these are coding-rule
  tests). Four more tests were retargeted to the RPC seam; the former acceptance
  of arbitrary dimension IDs now verifies an explicit 422 rather than silently
  enabling unsupported cross-tenant references. Each dimension denial also has
  real PostgreSQL coverage. No security permission/MFA/reference check was relaxed.
- Final targeted/regression: **152 passed, zero failures/errors/skips**, 24.05s.
- Final full suite: **1734 passed, 1 skipped, zero failures/errors**, 95.46s.
  Independent JUnit parsing confirms 1735 cases, including **61 passing cases**
  in the new module. The only skip is the opt-in live staging API test. One
  upstream Starlette/httpx deprecation warning remains. No exclusions or
  deselections were used in the final runs.

Coverage includes successful audited creation; forged caller/tenant/authority;
active and revoked custom profiles; AAL1, missing and stale MFA; symmetric
foreign/missing GL/vendor references; inactive/nonpostable/null account flags;
all four unsupported dimensions; malformed direct-RPC payloads; actual anon and
service-role EXECUTE denial; malformed/foreign RPC results; raising/suppressed
persistence and audit rollback; retries; migration replay/ACL/search path;
concurrent POSTs; tenant/account changes committed during independently observed
lock waits; and MFA expiring while waiting for the account lock.

Commands from `backend/`, after the same isolated synthetic environment and
existing scratch PostgreSQL bin/library paths were exported:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_coding_rule_creation.py tests/test_ap_manual_gl_coding_api.py tests/test_approval_rules_configuration.py tests/test_ap_gl_coding_suggestions.py tests/test_ap_coding_batch_queries.py tests/test_ap_gl_coding_rule_match_batching.py tests/test_ticket4_gl_coding_boundary.py tests/test_ticket4_ap_line_coding.py tests/test_ticket4_caller_permissions_postgres.py tests/test_ticket4_ac2_caller_write_boundary.py tests/test_ticket4_audit_envelope_postgres.py --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-coding-rule-regression-final.xml
    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-coding-rule-full-final.xml

Root checks:

    .venv/bin/ruff check --no-cache backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

All pass. Manifest: **66** migration files, exact local coverage and lexical
ordering; hosted comparison explicitly skipped. Replay preserves existing rows
and the intended ACL/search path. Teardown inspection found **zero** disposable
cluster directories and **zero** scratch PostgreSQL server processes.

Migration SHA-256:
`6fb99c4bf6ebd21f054da6b2c82b49cedae969960328e75d4ca16c4341969b28`.
JUnit reports and preservation hashes remain scratch artifacts, not tracked data.

## Exact repository files changed

- `backend/app/routers/ap.py` (coding-rule creation only)
- `backend/app/services/ap/mutation_service.py` (new coding-rule method only)
- `backend/migrations/20261203_ticket4_save_coding_rule.sql` (new)
- `backend/schema.sql` (one appended manifest entry)
- `backend/tests/test_ticket4_coding_rule_creation.py` (new)
- `backend/tests/test_ap_manual_gl_coding_api.py` (four coding-rule seam tests)
- `backend/tests/test_approval_rules_configuration.py` (four coding-rule seam tests)
- `docs/database/ticket-04/coding-rule-creation-20261203.md` (new)
- `docs/database/ticket-04/ac7-mutation-inventory.md`
- `docs/database/ticket-04/acceptance-closure-checklist.md`

The inherited 191 status entries were preserved; no unrelated files or manual
COA functions/tests/migration/evidence were changed. Previously clean
`test_approval_rules_configuration.py` is now modified for the same route seam.

## Acceptance and remaining blockers

The supported save-as-coding-rule creation boundary now meets its local atomic
mutation/audit obligations. No complete canonical criterion is promoted:
AC1/AC5 retain historical evidence; the other six remain partial/blocked.
Ticket 4 stays **OPEN**.

The new RPC is **undeployed**. Approved compatibility review of actual target
columns/defaults/constraints/triggers, additive deployment and body/ACL readback,
real PostgREST/JWT/MFA/session behavior, symmetric API/storage isolation, isolated
worker/queue/sink coverage, fixture cleanup and current CI evidence remain
required. There was no hosted verification, deployment or CI-success claim.
Unverified rule dimensions remain restricted. Seed/provider-sync/billing and
other remaining mutation paths still need their own complete boundary review;
exception resolution/waiver and approval/reset/dispatch contracts are not
silently solved by this slice.
