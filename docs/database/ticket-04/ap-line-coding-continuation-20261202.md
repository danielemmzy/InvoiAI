# Ticket 4 — AP line-coding and coding-approval recovery continuation

Date: 2026-12-02. Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`.
Ticket 4 remains **OPEN**. No hosted access, deployment, commit, push or merge
occurred in this continuation. All database execution below was on a disposable
local PostgreSQL 16.15 cluster.

## 1. Recovery findings as received

`git status --short` showed 54 tracked modifications and ~120 untracked
migrations/tests/documents inherited from earlier work. Nothing was reset,
cleaned, stashed or restored; every inherited dirty change was preserved.

The interrupted run had reported 15 files edited (+306/−455), a focused failure
in `tests/test_ticket4_ap_line_coding.py`, and two delegated tasks. Inspection
found the delegated edits already present in the worktree (AP line-coding RPC
migration, reference-conversion RPC migration, document-action RPC migration and
their router/service adapters). No delegated task was still running and no
second agent was spawned in this continuation.

## 2. What was already implemented by the interrupted run

- `APMutationService` with caller-bound `ticket4_save_ap_line_coding` and
  `ticket4_convert_ap_reference` RPC adapters, no direct-write fallback.
- `DocumentActionService` with the `ticket4_document_action` RPC adapter only.
- `approve_codings` replaced by an intentional fail-closed boundary that raises
  before any persistence.
- Three additive migrations and their `test_ticket4_*` modules.

## 3. What was actually broken

### Defect A — `approve_codings` crashed instead of failing closed (root cause)

`backend/app/routers/ap.py` called `raise AppError(...)` at line 567 but never
imported `AppError`. The statement raised `NameError`, which the generic handler
converted into `500 INTERNAL_SERVER_ERROR`. Reproduced before the fix:

```
tests/test_ticket4_ap_line_coding.py:194: in test_unresolved_coding_approval_routing_fails_before_any_persistence
E   AssertionError: {"detail":{"code":"INTERNAL_SERVER_ERROR",...}}
E   assert 500 == 409
1 failed, 18 passed
```

Fix: one import line, `from app.core.error_handler import AppError`, added beside
the existing authorization import. The pre-existing `AppError` constructor call
(message positional, `code`/`status_code`/`retryable` keyword-only) already
matched the real signature and was not changed.

### Defect B — manifest drift for three files

`scripts/check_migration_parity.py` reported three migration files present on
disk but absent from `backend/schema.sql`:

- `20261202_ticket4_zzzz_ap_line_coding.sql`
- `20261202_ticket4_zzzz_ap_reference_conversion.sql`
- `20261202_ticket4_zzzz_document_actions.sql`

Fix: three manifest entries appended in lexical order after
`20261202_ticket4_zzz_vendor_verification_boundary.sql`. No migration file and
no other manifest entry was rewritten.

### Defect C — nine stale legacy route tests

`tests/test_ap_manual_gl_coding_api.py` still asserted the superseded
direct-write contract: client-supplied `amount` overriding the captured line,
`invoice_codings` rows written directly with `status='approved'`, and
`approve_codings` reading the database and returning 200. Those behaviours were
deliberately removed by the security work, so the module failed 9 cases with
`500` (the fake database had no `rpc`).

These were retargeted to the new seam, not weakened:

- The shared `FakeDatabase` in `tests/conftest.py` gained an additive
  `rpc()`/`set_rpc()` double returning a builder with `execute()`.
- The nine tests now assert the audited RPC is the only persistence path, that
  the router forwards trusted server-side org/actor (never client JSON), and that
  SQLSTATE `55000`/`P0002` map to `409`/`404` with `code=AP_MUTATION_DENIED`.
- The two coding-approval tests now assert the fail-closed `409`
  `CODING_APPROVAL_ROUTING_UNAVAILABLE` with zero RPC calls.

No security check was relaxed and no assertion was deleted to obtain green.

## 4. Mutation boundaries verified in this continuation

| Boundary | RPC | Contract now verified locally |
|---|---|---|
| AP line coding save | `ticket4_save_ap_line_coding` | caller `auth.role()`, `ticket4_assert_caller` for `finance:manage`/`documents:edit`, recheck after locked authority reads, document and line `FOR UPDATE`, GL account same-org/active/postable, saved amount must equal captured line amount, protected AP/payment states rejected, approval revocation resets document to `needs_review` and cancels workflows, one audit row in the same transaction |
| AP coding approval | none (fails closed) | `409 CODING_APPROVAL_ROUTING_UNAVAILABLE` before any persistence or RPC |
| AP reference conversion | `ticket4_convert_ap_reference` | `finance:manage`/`vendors:manage` caller checks, SECURITY DEFINER, pinned `search_path`, EXECUTE revoked from `public,anon,service_role`, granted to `authenticated` |
| Document intake/review | `ticket4_document_action` | trigger `ticket4_document_action_active_parent`, authenticated-only EXECUTE, `documents:delete` for delete, fail-closed on missing durable dispatch |

All three migrations were applied and exercised inside their own disposable
PostgreSQL test modules — not merely inspected.

## 5. Actual verification run in this continuation

Environment: Python 3.13.9, disposable PostgreSQL 16.15, private sockets,
`/dev/null` configuration with inert synthetic settings.

Focused module:

    ../.venv/bin/python -m pytest -q tests/test_ticket4_ap_line_coding.py \
      --tb=short --show-capture=no

Result: **19 passed** (after Defect A was fixed; 1 failed / 18 passed before).

Related regressions:

    ../.venv/bin/python -m pytest -q \
      tests/test_ticket4_ap_line_coding.py \
      tests/test_ticket4_ap_reference_conversion.py \
      tests/test_ticket4_document_actions.py \
      tests/test_ticket4_gl_coding_boundary.py \
      tests/test_ticket4_ac7_gl_coding_audit.py \
      tests/test_ticket4_ac7_financial_plumbing.py \
      --tb=short --show-capture=no

Result: **179 passed**, one upstream Starlette/httpx warning.

Legacy route module after retargeting:

    ../.venv/bin/python -m pytest -q tests/test_ap_manual_gl_coding_api.py

Result: **16 passed** (was 9 failed / 7 passed on receipt).

Full backend suite, run once:

    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no

Result: **1594 passed, 1 skipped, 1 upstream warning, 69.06s**. The skip is the
opt-in live staging API test. No exclusions or deselections.

Static checks:

- `.venv/bin/ruff check backend` — **All checks passed**.
- `git diff --check` — clean.
- `env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py`
  — `[OK] manifest OK: 64 migrations listed in lexical order`; staging branch
  comparison skipped because no staging URL was configured.

## 6. Exact files changed in this continuation

- `backend/app/routers/ap.py` — added the missing `AppError` import.
- `backend/schema.sql` — registered the three existing migrations (64 total).
- `backend/tests/conftest.py` — additive `rpc`/`set_rpc` fake support.
- `backend/tests/test_ap_manual_gl_coding_api.py` — nine legacy tests
  retargeted to the RPC seam.
- `docs/database/ticket-04/ap-line-coding-continuation-20261202.md` (this file).
- `docs/database/ticket-04/ac7-mutation-inventory.md` and
  `docs/database/ticket-04/acceptance-closure-checklist.md` — evidence updates.

Inherited dirty and untracked work outside the above was not rewritten.

## 7. New migration digests

- `20261202_ticket4_zzzz_ap_line_coding.sql` —
  `a260ec57337c3b3c7ce20d59e36fff417c888c912f7ceea9c986a5f2a4db19d2`
- `20261202_ticket4_zzzz_ap_reference_conversion.sql` —
  `a7ef74f7dfee6bf6d3014cef6c0d1c8d199635ac860a9a76d7148b8b796758c3`
- `20261202_ticket4_zzzz_document_actions.sql` —
  `68045fc45f80be7cb60f9a16e94d7af9cd2eb1a9c8d9cae83a51c795c054939c`

## 8. Acceptance and remaining gaps

This continuation closes the local implementation contract for AP line coding,
AP reference conversion and document intake/review actions, and restores the
coding-approval fail-closed boundary. No canonical acceptance criterion is
promoted to PASS by it.

- Fully evidenced: still **2 of 8** (AC1, AC5). Unchanged.
- AC7: remains **PARTIAL/FAIL**. The line-coding, reference-conversion and
  document-action slices are locally atomic and audited; vendor create/update/
  preferred, W-9/bank-change, purchase-order, goods-receipt and billing routes
  remain direct writes without a transactional audit boundary. Reason/source/
  correlation envelope propagation remains open.
- AC2/AC3/AC4/AC6/AC8: unchanged, partial or blocked by missing staging
  runtime, live-worker and hosted verification. The three new RPCs are
  undeployed.
- Coding approval is now an explicit fail-closed boundary, **not** a delivered
  approval workflow. The multi-step approval/line-save transaction contract is
  still unimplemented and needs a separately specified product decision.

Staging-only verification still required before any closure: approved additive
deployment and function body/ACL/search-path readback, actual PostgREST/JWT/MFA
session behaviour, live-worker tenant isolation, symmetric API/storage
non-disclosure, and current CI evidence.

Ticket 4 stays **OPEN**.
