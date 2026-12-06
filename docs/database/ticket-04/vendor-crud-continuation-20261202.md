# Ticket 4 — interrupted-session vendor CRUD continuation

Date: 2026-12-02. Branch `feat/backend-implementation-cloud`, HEAD
`a9caf8958ba6dc68a615fbd93df3321ca09249ee`. Ticket 4 remains **OPEN**.
This is local execution evidence, not CI or hosted staging acceptance.

## Recovered checkpoint verified before editing

The supplied OpenCode checkpoint (`ses_dc9adba14ffe36zcN4QCRomuGG`) matched
files on disk: the five-case payment-transition test, the five late migration
manifest entries, and vendor CRUD migration/service/router/repository/test work
were present. The manifest was checked, not regenerated or edited.

The inherited vendor CRUD suite initially returned **12 passed, 1 warning**.
It established basic atomic create/update/preferred behavior, rollback,
foreign/missing equivalence and service RPC preference, but did not substantiate
its concurrency claim or exercise HTTP/repository plumbing. The checkpoint's
payment result was initially treated as supplied history; the later full-suite
JUnit independently contains all five passing payment-transition cases.

## Demonstrated gaps and changes

- All three vendor CRUD RPCs now call the existing `ticket4_assert_caller` with
  `vendors:manage`, including its fresh owner/admin MFA requirement. The
  supplemental locked membership/profile check now matches canonical default
  vendor permissions: owner/admin/finance_manager, not ap_manager. Current
  custom-profile permission and revocation are exercised as well.
- The update RPC rejects non-null `default_gl_account_id`,
  `default_department_id` and `default_cost_center_id` assignments with `22023`.
  The repository has fields but no authoritative target-table definitions for
  these IDs. Tenant-safe assignment cannot be claimed. Unrelated edits preserve
  existing values; explicit null clearing is supported and tested. Enabling
  assignment requires a separately verified same-org reference contract.
- Vendor service RPC failures now map permission, invalid input and conflict
  codes to safe 403/422/409 responses. Audit/storage failures propagate and never
  retry via legacy unaudited writes. Existing router actor forwarding and
  repository adapters were retained and tested rather than rewritten.
- Tests now exercise three concurrent duplicate-create races (name/email/tax
  ID), forged actor, insufficient/stale MFA, canonical and custom permissions,
  reference rejection/clearing, three RPC adapter response shapes plus null,
  real-router/service actor/tenant forwarding, safe errors, foreign/missing
  equivalence (excluding opaque per-response error IDs), permission denial and
  no success/fallback/cache invalidation after audit failure.
- Removed one inherited unused `AsyncMock` import from the goods-receipt test,
  the only repository-wide Ruff failure found during regression verification.

RED evidence: the added SQL regressions produced **13 failed, 15 passed** for
missing MFA/permission/reference safeguards before the migration fix. HTTP
regressions demonstrated eight missing invalid-input/conflict mappings; three
additional comparison failures were test assertions including intentionally
random error IDs, corrected without changing the response contract.

## Actual verification

Runtime: repository `.venv`, Python 3.13.9; PostgreSQL **16.15**, disposable
private Unix-socket clusters with TCP disabled. The shared harness strips libpq
routing/options, verifies its data directory and assertions, and stops/removes
its cluster in teardown. No existing database URL is used.

Commands run from `backend/` with inert local configuration:
`INVOIA_ENV_FILE=/dev/null`, loopback port 1 Supabase URL, synthetic non-secret
settings, `INVOIA_TEST_PG_BIN` pointing to the scratch PostgreSQL 16 binaries,
and matching scratch `LD_LIBRARY_PATH`. Source/default environment files were
not read or modified.

Focused:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_ac7_vendor_crud.py tests/test_ticket4_vendor_crud_http.py --tb=short --show-capture=no

Result: **72 passed, 1 upstream warning** (45 SQL/service/adapter cases and 27
HTTP cases).

Related regression command added these modules to the focused pair:
`test_ticket4_ac7_vendor_lifecycle.py`, `test_ticket4_ac7_vendor_credit.py`,
`test_ticket4_ac7_mutation_inventory.py`, `test_vendor_import_contract.py`,
`test_ticket4_caller_permissions_postgres.py`,
`test_ticket4_ac2_caller_write_boundary.py`,
`test_ticket4_ac7_goods_receipt.py`, `test_ticket4_ac7_purchase_order.py`,
`test_ticket4_ac7_financial_plumbing.py`.
Result: **149 passed, 1 upstream warning**.
JUnit: `/home/developer/.hermes/cache/scratch/ticket4-vendor-regression.xml`.

Full suite (final run after all code/test edits):

    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no --junitxml=/home/developer/.hermes/cache/scratch/ticket4-vendor-full.xml

Result: **1118 passed, 1 skipped, 1 upstream warning, 37.11s**.
The skip is the opt-in live staging API test; no tests were deselected.
The warning is Starlette's existing httpx TestClient deprecation.

Repository-root checks:

    .venv/bin/ruff check backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

Ruff and whitespace checks pass. Manifest check: **57 migrations in lexical
order**. Remote comparison explicitly skipped. The read-only AC8 package
function reports **25 Ticket 4 migrations**, ordered, no errors or destructive
matches, deployment **NOT PERFORMED**. Earlier package artifacts were preserved;
their hashes/counts must not be used as approval for the changed delta.

The updated vendor CRUD migration SHA-256 is
`85e70f03b98eaf9cca5f805bf2362a4dcd8221eef72ed63dd66b6cc4bdfde535`.
Its RPC mutations are transactional; the package's `transactional: false`
field only observes absence of a file-level `BEGIN;`, not RPC atomicity.

Independent JUnit parsing and teardown checks found no failures/errors, all
five payment-transition cases passing, and zero remaining matching disposable
cluster directories/postmasters. Scratch XML/logs are local artifacts, not
committed evidence or CI results.

## Remaining gates and safe next step

The vendor CRUD slice has local SQL atomicity/security and mocked-persistence
HTTP seam evidence, **not** hosted schema compatibility, actual PostgREST/JWT/MFA
execution, or a full clean migration replay. Financial-default assignment stays
fail-closed pending verified tenant relationships. No assertion is made that
other late RPCs have the shared guard merely because the vendor CRUD RPCs do.

Ticket-wide AC2/AC7 mutation coverage, including document capture and vendor
W-9/bank verification, still needs independent completion/review. The inherited
PO/receipt tests passed in this run; that does not certify their deployed state.
The payment-event index migration is present and statically reviewed; the five
transition tests exercise the lifecycle RPC, not that index migration itself.
AC3/AC4/AC6 live API/storage/worker gates and AC8 deployment/readback remain open.

Next local work should review the remaining mutation inventory and late-RPC
caller guards with focused failing tests. Hosted work requires separate approval
and independent verification; it was neither authorized nor attempted here.
No production access, hosted reads/writes/DDL, deployment, commit, push, merge,
reset, clean, stash, restore or discarded inherited changes occurred.
