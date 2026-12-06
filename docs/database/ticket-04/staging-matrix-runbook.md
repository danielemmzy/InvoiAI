# Ticket 4 AC3/AC4/AC6 staging matrix runbook

Status: PREPARED, NOT EXECUTED. Executing this runbook performs hosted staging
writes and requires explicit staging deployment approval plus private test
identities. Do not paste secret values into chat, tickets, logs or Git.

Current handoff (2026-12-03): [takeover verification](takeover-verification-20261203.md)
supersedes the older 69-entry review inventory for rollout. It contains exact
read-only, offline apply-plan, post-apply and separately gated runtime commands.
The verified pending set is 31 files, not all filename-tagged Ticket 4 files.
No hosted action is authorized by this runbook.

## Isolation and configuration

Only project `woobcttpojvnegwnheds` is allowed. Do not access production. Use
separate process environments:

- Public API: `PROCESS_ROLE=api`, anon key, no service key, fixed HTTPS
  `TRUSTED_WORKER_URL`, private `TRUSTED_WORKER_KEY` (32+ random characters).
- Trusted worker: `PROCESS_ROLE=worker`, service key only in this process.
- Scheduler: `PROCESS_ROLE=worker`, service key; never starts inside the API.

The API refuses service-role database construction. Privileged Auth, verified
webhook, payment webhook and vendor-portal prefixes are delegated by
`PrivilegedIngressMiddleware` to the worker's fixed router. There is no local
fallback; unconfigured ingress returns 503. The worker rejects missing/wrong
internal keys and every non-allow-listed path.

## Preflight (read-only, secret-safe)

    cd /home/developer/InvoiAI
    .venv/bin/python scripts/ticket4_staging_preflight.py \
      --env-file backend/.env.staging.local

Current result: exit 2, staging runtime values absent. The native DSN is present
and verified separately with `--probe-database` and `--tls-ca-file`. A zero
configuration exit proves presence only, not MFA, queue/sink isolation,
deployment approval or any matrix cell.

## Processes (separate terminals; loopback only locally)

    cd backend
    INVOIA_ENV_FILE=.env.staging.api.local uvicorn app.main:app --host 127.0.0.1 --port 8000
    INVOIA_ENV_FILE=.env.staging.worker.local uvicorn app.trusted_worker:app --host 127.0.0.1 --port 8001

Do not start a broad scheduler against hosted staging. Use approved run-scoped
entrypoints, isolated synthetic queue/tenant enumeration, and no-effect sinks;
setting a scan limit does not restrict a scan to fixture tenants.

## Required two-tenant matrix cells

| Area | Tenant A vs B checks |
|---|---|
| API list/detail | A sees A; A receives 404 for B and random UUID with equivalent body/headers. |
| Mutations | A cannot update/delete/approve B or random resources; both produce the same non-disclosing denial. |
| Storage | A signed URL only for `{orgA}/...`; B object and malformed/traversal keys denied; upload path is org/actor scoped. |
| Approvals/authority | SOD denial is committed; B approver and removed member denied; direct table writes denied. |
| Worker | Enqueue only in a synthetic namespace; worker derives tenant from stored row; inject a B job into A context and prove no B read/write/sink. |
| Sinks | Controlled test webhook/queue receives only the fixture tenant payload; verify no cross-tenant reference. |
| Cleanup | Delete fixture documents/storage/auth users/orgs/members/settings/queues/sinks; independently read back zero by fixture namespace. |

Local pre-staging proofs (not a substitute): `test_ticket4_ac3_isolation_matrix_postgres.py`
(real-PostgreSQL two-tenant rows across documents/line items/workflows/vendors/POs/storage
and stale-claim revocation), `test_ticket4_ac6_non_disclosure_matrix.py` (HTTP
foreign/missing equal-denial for status/codings/detail/export),
`test_ticket4_ac4_scheduled_worker_scope.py` (scheduled payment derives org from
the stored row, blocks unauthorized/foreign scope). These must be re-run against
the isolated staging runtime, not relabeled as hosted evidence.

MFA: use genuine synthetic accounts with TOTP enrollment, verify `aal2`, and
require fresh MFA for owner/admin changes. Do not fabricate claims, bypass
GoTrue, or replace HTTP with direct RPC. Existing `test_live_staging_ticket4_api.py`
is a partial historical smoke test and is not the complete matrix.

## AC8 deployment sequence (not performed)

Use the exact ordered plan and catalog readback in [takeover verification](takeover-verification-20261203.md).
Review SQL, ledger and recovery point before requesting approval; do not replay
already-installed effects. A rollback-only fixture script still writes to
staging inside its transaction and requires separate fixture authorization.
Never run the entire `backend/tests/sql/` glob against hosted staging.

## Additional contract/approval gates

The current worktree still has unsupported AP state/dispatch/reset/routing
compositions (prepare/run, reference upload processing, exception resolve/waive,
submit-for-approval and advanced corrections). They are not certified successful
atomic paths by local caller-mode denials. Obtain their approved complete
transaction/dispatch/reset contracts before implementing those behaviors; do not
substitute staged credentials for the missing engineering decisions. Provider
and billing effects also need applicable scope and sandbox/runtime authorization.

Submit-for-approval now explicitly returns a nonretryable contract-unavailable
409 before starting the legacy persistence/dispatch composition. Do not remove
that gate merely because migrations are deployed; its atomic approval/AP-state
contract must first be implemented and verified.

The existing live smoke test is partial historical coverage and includes an
AAL1-denial/direct-RPC fallback. Such a fallback must never be reported as a
successful MFA-protected HTTP mutation. Canonical closure requires actual AAL2
success and stale/revoked-session denials in the isolated runtime, plus the full
symmetric matrix above. CI must cover the exact approved worktree/commit;
historical CI and local JUnit reports cannot replace that gate. Fixture writes,
Auth/storage effects and cleanup require separate explicit authorization from
schema deployment.
