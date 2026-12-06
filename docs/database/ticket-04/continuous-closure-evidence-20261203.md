# Ticket 4 — consolidated continuous-execution evidence and acceptance review

2026-12-03, branch `feat/backend-implementation-cloud`, HEAD `a9caf89`.
Ticket 4 remains **OPEN**. Scope/sequence: `closure-plan-20261203.md`.
No production or hosted database access, staging mutations, deployment,
commit/push/merge, destructive Git operation or subagents occurred.

## Reconciled scope and completed local batches

The eight canonical acceptance bullets remain authoritative. Completed inherited
member/invitation/group/role/settings/approval/authority/delegation/vendor/PO/
receipt/capture/GL/coding-rule slices were retained, not reimplemented. Historical
claims that these were all unmigrated are not the current backlog. This effort
completed the independent boundaries below and the review-package defect in one
continuous run, without requiring another routine approval between boundaries.
It does not certify every product workflow or claim universal local completion.

### 1. Starter-chart seeding

The existing seed route now passes the verified actor and caller database into
`ticket4_seed_chart_of_accounts`. The fixed 24-row catalog is defined server-side
and checked against the unchanged Python catalog by an execution test. SQL uses
typed record population, inserts only missing tenant account codes and preserves
all existing rows, including renamed/inactive accounts. It uses the completed
manual-writer advisory-lock key without changing the manual COA implementation.
Bulk persistence and one mandatory event containing the actual inserted account
snapshots commit together. Suppressed single rows, whole inserts or audit writes
abort the entire bulk change. Replay returns zero creations and no duplicate
audit, but still rechecks active authority and wall-clock MFA. Concurrent seeds
and seed/manual-writer contention preserve one row per starter code.

### 2. Additive AP selection

`ticket4_select_ap_invoice` turns on enrollment for an early invoice and
initializes a missing AP state to `received`, including the existing partially
initialized `ap_enabled=true, ap_status=null` case. It does not dispatch, change
financial values/references, reset coding/matching, cancel approvals or rewrite
history. Existing selected advanced state is read-only/idempotent. New selection
of protected, posted, active/advanced or financially referenced records is denied
rather than inventing a reset contract. Both selection and actual full
before/after audit share the transaction. Existing capture finance-child parent
locks serialize selection against dependency insertion; an observed two-session
race proves the selection waits and rejects the committed dependency.

### 3. Forwarding-address create and rotation

The new authenticated-only `ticket4_manage_ap_email_address` wraps the existing
serialized persistence helper. It checks the current JWT actor, active
membership, canonical permission/fresh-MFA policy and owner/admin role in SQL,
not only the route. Create/get retries are read-only when already configured;
rotations remain new-address-per-request, not an invented exactly-once contract.
All changed address rows and the required event commit together. Address values
are capability material and are excluded from audit snapshots; real IDs, scope,
creator and activation history remain, with explicit redacted-field metadata.
The original helper is now owner-only: authenticated, anonymous and service-role
execution are revoked, so there is no publicly executable unaudited alternative.
The existing API still generates its candidate address using the configured
inbound domain. This is not a new domain-verification/provider-activation claim.

All three boundaries reuse `ticket4_assert_caller`, membership/profile locks,
current permissions, the existing owner/admin fresh-MFA policy and the audit
envelope. Their SECURITY DEFINER functions pin `search_path=pg_catalog,public`
and grant EXECUTE only to authenticated. API adapters reject incomplete,
malformed/foreign and contradictory success results with no privileged/direct
fallback. No completed manual COA/coding-rule implementation was reopened.

### 4. Complete, ordered review inventory

The AC8 package tool previously selected only migrations dated December 1/2 and
used filesystem enumeration order. Two RED tests reproduced omitted newer files
and nondeterministic order. It now includes all filename-tagged Ticket 4 dates,
sorts entries, binds the full manifest hash and explicitly disclaims atomicity
or deployed-delta proof from SQL text scans.

`proofs/ac8-package-20261203-closure.json` contains **37 filename-tagged Ticket 4
files**, with **69 total manifest migrations**, hashes, pinned-function names and
conservative text markers. It is not a hosted migration ledger comparison or an
approval to deploy every listed file. Prerequisites remain in the full manifest;
actual staging deployment deltas need catalog/ledger/body reconciliation first.
Earlier review artifacts were not rewritten.

### 5. Prevent partial approval submission before its contract is resolved

Final review identified that the legacy submit route can create an audited
workflow before later caller-mode AP/progress writes are denied. A required
nonconfigurable dependency now returns a nonretryable
`409 AP_SUBMISSION_CONTRACT_UNAVAILABLE` after authorization but before the
endpoint enters persistence or dispatch. The legacy body is retained for later
contract work, not exposed as a working transaction. Three RED HTTP cases failed
500 before the gate and pass afterward, with forbidden database/worker contexts
untouched and permission denials still 403. This is safe denial, not an approval
workflow implementation or an invented reset contract.

## RED and actual verification

- Seed tracer: one failure on the old direct-table seam after correcting its
  transport injection. An earlier loopback-only configuration failure was not
  used as evidence of a persistence/audit defect.
- Selection tracer: one failure on direct-table persistence before conversion.
- Forwarding tracer: one caller EXECUTE denial of the old unaudited helper before
  the secure wrapper was installed and the adapter switched.
- Package regression: **2 failed / 2 passed** before fixing dates/order.
- Missing early AP-state initialization: **1 failed / 1 passed** before fixing
  the new selection no-op branch (no completed boundary was reopened).
- Incomplete/extra response checks: **3 failed / 2 passed** before tightening the
  three new adapters. Final success-field validation rejects false success.
- Initial broad related regression: **330 passed**, 59.15s.
- Final focused/new + retargeted adapters/package: **114 passed**, 33.85s.
- Pre-gate consolidated backend suite: 1834 passed / one live skip, 119.88s.
- Gate/adapter regression: **19 passed**, 2.07s, overlapping prior adapters.
- Final consolidated backend suite: **1837 passed, 1 skipped, zero failures or
  errors**, 117.56s. Independent JUnit parse: **1838 collected**, including
  **98 passing new closure-boundary cases** and three submission-gate cases.
  The package module adds two new cases. No exclusions/deselections in the final suite. The only skip is the
  opt-in live staging API test; one existing Starlette/httpx warning remains.

Overlapping runs are not added as unique test totals. Legacy seed/email doubles
were retargeted to explicit caller RPC results; real SQL now proves the
idempotency, inserted data, rollback and tenancy those doubles cannot establish.

Python 3.13.9; existing scratch PostgreSQL 16.15 reused. All SQL writes and fault
injection used newly initialized identity-verified private Unix-socket clusters,
TCP disabled and inherited libpq routing/assertion overrides stripped by the
existing fixture. `/dev/null` configuration and inert synthetic service settings
were exported; live staging opt-in and remote-parity URL were unset. Source and
production settings were not opened/modified. Final independent inspection
found **zero** disposable cluster directories and **zero** scratch PostgreSQL
server processes. These are minimal composed fixtures, not a clean-install or
hosted schema-parity claim.

Commands from `backend/` after isolated test configuration:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_closure_boundaries.py tests/test_ap_chart_of_accounts_seed.py tests/test_ap_email_address.py tests/test_ticket4_ac8_package.py tests/test_ticket4_chart_of_accounts.py tests/test_ticket4_document_actions.py tests/test_ticket4_caller_permissions_postgres.py tests/test_ticket4_ac2_caller_write_boundary.py tests/test_ticket4_ac3_isolation_matrix_postgres.py tests/test_ticket4_ac6_non_disclosure_matrix.py tests/test_ticket4_worker_process_integration.py --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-closure-regression.xml
    ../.venv/bin/python -m pytest -q tests/test_ticket4_closure_boundaries.py tests/test_ap_chart_of_accounts_seed.py tests/test_ap_email_address.py tests/test_ticket4_ac8_package.py --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-closure-focused-final.xml
    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no -p no:cacheprovider --junitxml=/home/developer/.hermes/cache/scratch/ticket4-closure-final-integrated.xml

Root checks pass:

    .venv/bin/ruff check --no-cache backend scripts/ticket4_ac8_package.py
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

Manifest: **69**, exact local coverage and lexical ordering; remote comparison
explicitly skipped. One initially unused test import was removed after Ruff
reported it; no unrelated lint cleanup was performed.

Read-only configuration preflight:

    .venv/bin/python scripts/ticket4_staging_preflight.py --env-file backend/.env.staging.local

Observed **exit 2: dedicated staging configuration absent**. No network/database
operation follows from this preflight. Existing runtime/worker runbook is
prepared, not executed or accepted by local tests.

Migration SHA-256 values:

- `20261203_ticket4_seed_chart.sql`:
  `06d6fe71fbb69da63bf68a02b100d28e695c978f66015a53efcdd451379cfbce`
- `20261203_ticket4_select_invoice.sql`:
  `b30434ac5d5f40bd3eca9667f6581dd535f1c1887f98416a22fbcf7dd0ecabc2`
- `20261203_ticket4_secure_email_address.sql`:
  `4567522a1b3196d82d3dfdd7d0f2b71fccfe0780496fd4aaebe0558cc8f078ee`

Full manifest hash:
`e62debf782b8716401370f8e7c2c861fcf7b9d002fddfbbfc72039175e0ee048`.

## Consolidated canonical acceptance review

| AC | Current defensible status | Exact remaining gate |
|---|---|---|
| 1 — AP-table RLS enabled | Historical PASS retained; no new application table added | No fresh hosted enabled-state/readback claimed; inspect actual target delta during approved deployment |
| 2 — active membership and worker-only service privilege | Local caller/RPC/worker-process proofs pass | Actual separated runtime credential boundary, JWT membership/profile/session revocation and deployed grants |
| 3 — symmetric API/storage/jobs isolation | Local PostgreSQL/HTTP matrices retained, not hosted acceptance | A-only/B-only real identities, storage/download/export negatives and isolated real worker/queue/sink observations |
| 4 — record-derived worker tenant | Existing local worker proofs retained | Real producer/envelope/queue/provenance checks across the documented worker families using restricted synthetic scans |
| 5 — audit query index coverage | Historical PASS retained | No new performance/exact hosted-index-parity claim invented |
| 6 — indistinguishable foreign/missing denial | Local boundary tests pass; no blanket endpoint claim | Complete real HTTP/storage/mutation response-pair matrix, including stale/revoked access |
| 7 — mandatory durable financial/access audits | Completed slices plus three new local boundaries verified | Remaining state/dispatch/reset/provider contracts and hosted behavior; disabled/direct-denied paths are not delivered workflows |
| 8 — same-org authority references | Historical deployed slices retained; local expanded references pass | Approved compatibility/deployment and exact body/ACL/search-path readback for the real delta, then actual runtime checks/cleanup |

No new complete canonical criterion is promoted. AC1/AC5 retain historical
support; the other six remain partial/blocked. The ticket is not a percentage of
implementation effort or a launch-readiness measure.

## Remaining engineering and external decisions — not credential-only claims

1. AP prepare/run, reference upload processing and exception resolve/waive use
   in-process dispatch plus state changes; the retained submit-for-approval body
   composes workflow creation, AP transition and a later direct progress update,
   but its new contract gate now prevents entry. These are **not
   certified atomic successful paths**. Caller-mode direct-write denial remains
   in force; no service fallback was introduced. Defining an atomic durable
   dispatch/reset/routing contract and approval/history semantics requires the
   separate contract approval already identified by prior evidence. Do not patch
   just an audit insert and call these workflows complete.
2. Advanced/referenced capture corrections and coding approval remain denied
   pending their financial approval/reset contract. Selection above deliberately
   does not solve or enable those corrections.
3. Provider COA/accounting synchronization and billing/provider effects remain
   outside this AP tranche's successful-mutation certification. Actual provider
   provenance, sandbox/runtime permissions and applicable product scope must be
   approved/verified, not simulated as production integration success.
4. W-9/banking is deferred/disabled; unverified vendor/receipt/capture/rule
   dimensions remain restricted pending authoritative relationships.
5. Staging action approval remains absent: additive deployment requires target
   compatibility inspection and separately approved migration-owner access.
   Runtime fixtures require separate approval plus privately configured real
   test identities/MFA, isolated API/worker/scheduler/queue and controlled sinks.
   Verify project `woobcttpojvnegwnheds` immediately before any authorized hosted
   action; production is never necessary.
6. Current CI evidence requires an authorized way to test this exact worktree.
   Historical CI is not evidence for these uncommitted changes. Commit/push and
   workflow mutations remain prohibited; no CI success is claimed.

These are explicit unresolved gates, including genuine engineering contract
work, not a claim that credentials alone close Ticket 4. No unsupported contract
was invented to force closure. See the updated staging runbook for execution
order and cleanup requirements once approvals/private runtime access exist.

## Files changed in this continuous effort

Implementation/tooling:

- `backend/app/routers/ap.py` (seed/selection routes and submission contract gate)
- `backend/app/services/ap/chart_of_accounts_seed.py`
- `backend/app/services/ap/email_address_service.py`
- `backend/app/services/ap/mutation_service.py` (new adapters only)
- `backend/migrations/20261203_ticket4_seed_chart.sql` (new)
- `backend/migrations/20261203_ticket4_select_invoice.sql` (new)
- `backend/migrations/20261203_ticket4_secure_email_address.sql` (new)
- `backend/schema.sql`
- `scripts/ticket4_ac8_package.py`

Tests:

- `backend/tests/test_ticket4_closure_boundaries.py` (new)
- `backend/tests/test_ticket4_submission_contract_gate.py` (new)
- `backend/tests/test_ap_chart_of_accounts_seed.py`
- `backend/tests/test_ap_email_address.py`
- `backend/tests/test_ticket4_ac8_package.py`

Evidence/continuation:

- `docs/database/ticket-04/closure-plan-20261203.md` (new)
- `docs/database/ticket-04/continuous-closure-evidence-20261203.md` (new)
- `docs/database/ticket-04/proofs/ac8-package-20261203-closure.json` (new)
- `docs/database/ticket-04/ac7-mutation-inventory.md`
- `docs/database/ticket-04/acceptance-closure-checklist.md`
- `docs/database/ticket-04/staging-matrix-runbook.md`
- `docs/engineering/AGENT_CONTINUATION_GUIDE.md`
- `docs/engineering/IMPLEMENTATION_CONTINUATION.md`

The inherited 195 status entries and prior evidence are preserved; scratch
hashes check unrelated files and missing paths. No environment file, database
dump, synthetic fixture data, secret, runtime log or scratch ticket artifact is
added to the repository. No universal closure or production-readiness claim.

Final preservation comparison: 14 intentionally changed inherited files, eight
new files (22 task paths), no unexpected inherited changes and no missing
inherited files. Git status now has 206 entries: 60 tracked modifications and
146 untracked entries. The stored 69/37 review package exactly matches a fresh
read-only recomputation. Final JUnit independently confirms 1838 cases, zero
failures/errors and one opt-in live skip. The new boundary/gate modules contain
98 and three passing cases respectively; old proof files remain unchanged.
