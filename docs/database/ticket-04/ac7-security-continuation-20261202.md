# Ticket 4 — capture and remaining mutation-security continuation

Date: 2026-12-02. Branch `feat/backend-implementation-cloud`, HEAD
`a9caf8958ba6dc68a615fbd93df3321ca09249ee`. Ticket 4 remains **OPEN**.
Supersedes only the local implementation/counts covered below. Historical
hosted evidence remains historical; this continuation made **no hosted access**.

## Checkpoint and scope

First read: `vendor-crud-continuation-20261202.md`. Inspected current Git
status/diffs before implementation and preserved inherited dirty work. The
57-entry manifest and completed migration files were not regenerated or
rewritten. Four new follow-up migrations were registered only after the local
parity tool reported those exact missing entries.

An interrupted preceding turn had dispatched two agents. On receipt of the new
one-agent maximum, the parent stopped the vendor-control child and retained
only the late-RPC/index child; no further agents were spawned. The parent
reviewed the partial vendor-control edit, added HTTP and bypass regressions,
implemented capture and the verification boundary, reviewed the remaining
child's changes and independently ran integrated verification. The final
results below are parent-observed, not merely child self-reports.

## Mutation boundaries now verified locally

### Document capture

`DocumentCaptureService.update_capture` now always invokes
`ticket4_update_document_capture`; there is no direct table, line-item service
or separate audit fallback. Existing router auth/context arguments are retained
and tested; JSON payloads cannot select the actual tenant/actor.

The SECURITY DEFINER RPC pins `search_path=pg_catalog, public`, grants EXECUTE
only to `authenticated`, rejects service-role or forged actors, locks current
membership/profile rows and invokes the real shared current-permission/fresh
MFA helper for `documents:edit`. It locks the document, validates same-org
vendor/PO/header-GL/line-GL references and active GL accounts, and derives GL
labels from the selected account. Financial numbers must be finite and
nonnegative. Client metadata cannot forge line identity, tenancy or actor.
Unverified JSON routing-dimension overrides are rejected rather than trusted.

Header, AP progress, line replacement and real before/after audit snapshots
share one transaction. Audit failure restores the exact original header and
line rows. Source file/OCR data are not rewritten. Header-only edits preserve
lines; an explicit empty line array clears lines with an audit event. AP
exception context is preserved where no protected dependency blocks the edit.

Approved/in-approval/advanced AP, archived/quarantined/active pipeline-status,
ERP-linked, active workflow/allocation, coded, payment-linked or credit-applied
records are blocked. No unsupported approval-revocation/reset workflow is
invented. Finance-child triggers acquire a parent-document SHARE lock, closing
the insertion race against capture's UPDATE lock. Five independent-session
races prove a committed workflow/allocation/coding/instruction/application
cannot slip past the capture state check. A composed fixture applies capture
with actual late credit RPCs and the audit-envelope migration, verifies
correlation/source/reason, and checks migration replay preserves existing RPC
bodies/ACLs. This is not a clean-install or hosted-parity claim.

### Deferred W-9 and bank-change controls

The prior service accepted arbitrary W-9 URLs, performed split unaudited writes,
returned capability tokens, and copied submitted banking data into vendor
metadata. The roadmap defers supplier self-service and bank-change collection;
there is no verified private tenant-bound W-9 evidence contract here.

Every `VendorControlsService` entry point now returns a nonretryable
`403 VENDOR_CONTROLS_DISABLED` before initializing/accessing persistence,
including public lookup/submission, internal request/listing and bank-change
approval/rejection. Existing holds, requests and records are untouched. This is
an implemented fail-closed boundary, **not delivery of those deferred flows**.

A further bypass was reproduced: ordinary vendor updates could set W-9/verified
flags or clear payment holds. An additive follow-up adds an explicit denial of
verification/W-9/payment-hold fields, including null clearing, after the
existing canonical caller check. Ordinary audited contact edits remain usable;
completed vendor CRUD migrations were not edited.

### Late RPC guards and receipt references

An additive migration reviews nine exact signatures: purchase-order
create/update; receipt record/void; credit create/apply/cancel; vendor lifecycle;
and payment-instruction creation. It adds shared caller/current-permission/
fresh-MFA checks before privileged work and rechecks after locked authority
reads. Authenticated default/custom roles follow canonical permissions, while
trusted service calls retain their active actor/authority checks. The two
reviewed legacy vendor/payment RPCs regain authenticated EXECUTE after the
earlier blanket revoke. No unrelated function or table-write grants are added.

Receipt JSON vendor and receiver references now require same-org vendor/active
membership. Non-null `location_id` assignment is rejected because its tenant
relationship is undefined. Read-only idempotent retries preserve legacy stored
references. Canonical permissions are `vendors:manage` for PO/vendor/credit,
`finance:manage` for receipts and `payments:authorize` for instructions.

### Payment-event index coverage

Executed the existing `20261202_ticket4_zz_payment_event_audit.sql` in disposable
PostgreSQL. Five tests verify both actual valid B-tree key orders, descending
time, planner eligibility for tenant-filtered queries, replay safety, table
comment and unchanged rows, function bodies and ACLs. This is not a production
performance benchmark and does not change lifecycle transition semantics.

### Additional exposed GL coding RPC defect

Final reachability inspection found that the existing GL override RPC audited
only an approved-account change, not initial/non-revoking coding. It also lacked
account tenancy/postability and line-to-document ownership checks. A fourth
additive migration replaces that definition without editing the original file.
Every coding write now audits real coding/line/document before-after values;
labels/source are server-derived; current actor/permission/fresh-MFA and
same-org active postable-account/line-parent checks are enforced. Existing
atomic approval cancellation and needs-review reset are retained, and ERP-linked
or payment-ready changes are denied. No legacy AP alias is silently enabled.

## RED evidence

- Capture service: **7 failed** on forbidden unaudited table access before the
  RPC adapter replacement.
- Capture SQL: **1 failed**, missing atomic capture RPC, before implementation.
- Ordinary vendor verification/hold bypass: **6 failed**, assignments accepted
  before the additive denial.
- Parent review of late guards: **9 failed**, missing post-authority-lock
  fresh-MFA recheck; fixed and rerun successfully.
- GL boundary: **7 failed / 5 passed** after applying the real existing caller
  guard injection. This isolates missing audit/reference checks from already
  completed identity/MFA enforcement; an earlier incomplete-fixture run was
  not used as evidence of a deployed caller-guard defect.
- The late-RPC child additionally reported guard RED **49 failed / 50 passed**
  and receipt-reference RED **6 failed / 9 passed**. These are child-reported
  intermediate results, not substituted for the parent GREEN runs below.

## Actual verification

Python **3.13.9**, disposable PostgreSQL **16.15**, private Unix sockets/TCP
disabled, identity/assertion checks and stripped libpq routing/options. Tests
used `/dev/null` configuration, inert synthetic settings and the existing
scratch PostgreSQL binaries. Source/default environment files were not read or
modified. All database writes/fault injection occurred only in disposable
local clusters.

Final new-module results, independently parsed from full-suite JUnit:

| New test module under `backend/tests/` | Passed |
|---|---:|
| `test_ticket4_capture_atomic.py` | 13 |
| `test_ticket4_capture_postgres.py` | 45 |
| `test_ticket4_capture_integration.py` | 2 |
| `test_ticket4_late_caller_guards.py` | 217 |
| `test_ticket4_payment_event_indexes.py` | 5 |
| `test_ticket4_vendor_controls_security.py` | 15 |
| `test_ticket4_vendor_verification_boundary.py` | 7 |
| `test_ticket4_gl_coding_boundary.py` | 17 |
| **New cases** | **321** |

No existing test module was modified in this continuation.

Related regression command (from `backend/`):

    ../.venv/bin/python -m pytest -q tests/test_ticket4_capture_atomic.py tests/test_ticket4_capture_postgres.py tests/test_ticket4_capture_integration.py tests/test_ticket4_vendor_controls_security.py tests/test_ticket4_vendor_verification_boundary.py tests/test_ticket4_late_caller_guards.py tests/test_ticket4_payment_event_indexes.py tests/test_document_capture_options_queries.py tests/test_line_item_service.py tests/test_ticket4_ac7_goods_receipt.py tests/test_ticket4_ac7_purchase_order.py tests/test_ticket4_ac7_vendor_credit.py tests/test_ticket4_ac7_vendor_lifecycle.py tests/test_ticket4_ac7_payment_instruction.py tests/test_ticket4_ac7_vendor_crud.py tests/test_ticket4_vendor_crud_http.py tests/test_ticket4_caller_permissions_postgres.py tests/test_ticket4_ac2_caller_write_boundary.py tests/test_ticket4_ac7_mutation_inventory.py --tb=short --show-capture=no --junitxml=/home/developer/.hermes/cache/scratch/ticket4-ac7-regression-final.xml

Result: **468 passed, 1 upstream warning, 21.68s**.

Additional GL-boundary regression (after the late discovery):

    ../.venv/bin/python -m pytest -q tests/test_ticket4_gl_coding_boundary.py tests/test_ticket4_ac7_gl_coding_audit.py tests/test_ticket4_ac7_financial_plumbing.py tests/test_ticket4_late_caller_guards.py tests/test_ticket4_capture_integration.py --tb=short --show-capture=no --junitxml=/home/developer/.hermes/cache/scratch/ticket4-gl-regression-final.xml

Result: **243 passed, 1 upstream warning, 7.99s**. These overlap the earlier
regression set and must not be added as unique test totals.

Final full backend run:

    ../.venv/bin/python -m pytest -q tests --tb=short --show-capture=no --junitxml=/home/developer/.hermes/cache/scratch/ticket4-ac7-full-final.xml

Result: **1439 passed, 1 skipped, 1 upstream warning, 52.12s**. Independent JUnit
parse: 1440 collected cases, zero failures/errors, only the opt-in live staging
API test skipped, no exclusions/deselections. The warning remains Starlette's
httpx TestClient deprecation. These are local results, **not CI acceptance**.

Root checks:

    .venv/bin/ruff check backend
    git diff --check
    env -u STAGING_DATABASE_URL .venv/bin/python scripts/check_migration_parity.py

All local checks pass. Manifest: **61 migrations in lexical order**. Remote
comparison explicitly skipped. Read-only AC8 package inspection: **29 Ticket 4
migrations**, ordered, no errors/destructive matches, deployment **NOT
PERFORMED**. Prior package artifacts were preserved and must not approve the
changed delta. The package's text-based flags do not identify dynamic function
replacement in DO blocks or prove RPC atomicity.

New migration SHA-256 values:

- Capture: `06ebca0a453c16b1f7e51b4dc3b7e17d88b73734de6973917055123c0ebc1ee7`
- GL boundary: `f8f6286af11eaa89263e9389545be2fe591fa253dc5e1b5fe9a973f6f7da1a8d`
- Late guards: `51b9312866b3f1a08a5c304ff1c43627abfc261517e46a96cbda3ecdd0b3bb09`
- Vendor verification boundary: `83c9b3377bec399eb4525576704847c8a52b30fc3b45057912f8b748f0987b42`

Teardown verification after the full suite found **zero** matching disposable
cluster directories and **zero** matching postmasters. Scratch XML/logs are not
committed artifacts. No hosted reads/writes/DDL, production access, deployment,
commit/push/merge or reset/clean/stash/restore occurred.

## Exact repository files changed in this continuation

Modified implementation/manifest:

- `backend/app/services/document/document_capture_service.py`
- `backend/app/services/vendor/vendor_controls_service.py`
- `backend/schema.sql` (four entries added after demonstrated manifest drift)

Added migrations:

- `backend/migrations/20261202_ticket4_zzz_document_capture_audit.sql`
- `backend/migrations/20261202_ticket4_zzz_gl_coding_boundary.sql`
- `backend/migrations/20261202_ticket4_zzz_late_caller_guards.sql`
- `backend/migrations/20261202_ticket4_zzz_vendor_verification_boundary.sql`

Added tests: the eight modules listed in the result table above.

Documentation:

- `docs/database/ticket-04/ac7-security-continuation-20261202.md` (this evidence)
- `docs/database/ticket-04/ac7-mutation-inventory.md`
- `docs/database/ticket-04/acceptance-closure-checklist.md`
- `docs/engineering/AGENT_CONTINUATION_GUIDE.md`
- `docs/engineering/IMPLEMENTATION_CONTINUATION.md`

Inherited files outside these paths were not intentionally changed by this
continuation. Earlier dirty work remains uncommitted and preserved.

## Acceptance, remaining gaps and completion estimate

New local evidence satisfies the implemented capture transaction's AC7
atomic-audit/no-fallback obligations; the reviewed late RPCs' caller/current
permission/MFA obligations; and the added receipt/capture same-org reference
checks. It strengthens AC2/AC6/AC8 locally, and closes the missing local
payment-event index execution coverage. Denied vendor controls cannot report a
successful unaudited mutation, but their deferred functionality is **blocked**,
not implemented.

Remaining implementation/product-contract gates:

- Approved/advanced or financially referenced capture corrections need a
  separately specified and tested approval-revocation/coding/allocation/payment
  reset contract. The safe boundary currently rejects them; it does not erase
  authority, retained history or references.
- Supplier self-service/W-9/bank-change activation needs an explicit product
  decision and verified private storage/evidence, token/redaction, actor/MFA and
  atomic audit contracts. No raw banking collection or payment execution is
  enabled.
- Vendor default GL/department/cost-center ID assignment and receipt location
  assignment remain fail-closed pending authoritative tenant relationships.
- Capture routing-dimension JSON assignments remain blocked pending their
  verified authority/reference contract.
- Universal AC7 certification is not inferred from these slices. Remaining
  reachable direct-write product surfaces still need functional migration before
  exposure. Concrete source examples: legacy reference-document PO/receipt
  conversion and multi-step coding approval/line save in `app/routers/ap.py`,
  plus intake review/analyze actions in `app/routers/documents.py`. Caller mode
  currently blocks their writes rather than substituting service privilege;
  they are not certified successful audited paths. Coding approval combines
  exceptions/workflow routing; capture/intake approval-state and amount-change
  semantics require a separately verified transaction contract, not reuse of
  a narrower RPC with fields silently dropped. Billing/integration scope also
  needs explicit reconciliation. These remain engineering/functional gaps,
  **not** staging-only missing-credential claims.

Staging-only gates (not attempted or authorized): exact deployed column/enum/
constraint and new-trigger compatibility; approved additive deployment and body/
ACL/search-path readback; actual PostgREST/JWT/MFA/session-revocation behavior;
symmetric API/storage non-disclosure; real isolated worker/queue/sink coverage;
synthetic cleanup; and current CI evidence. Minimal local fixtures are not a
full migration replay or hosted parity proof.

**Estimate:** the prioritized local work has advanced by 321 verified test
cases, with supported early-capture edits, reviewed late guards, index coverage
and explicit vendor fail-closed boundaries. No new complete canonical criterion
is promoted to PASS. The historical acceptance ledger remains **2 of 8 fully
evidenced (25% by criterion count), 6 partial/blocked**; this is not a code-effort
percentage or launch-readiness measure. A credible remaining time estimate
requires scope resolution for blocked contracts plus approved staging runtime
and verification capacity. Ticket 4 stays OPEN.
