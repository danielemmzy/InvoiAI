# Ticket 4 — takeover checkpoint, December 3, 2026

OPEN. Backend/API only. Branch `feat/backend-implementation-cloud`, HEAD `a9caf89`. The latest inherited checkpoint is [closure-sprint-20261203.md](closure-sprint-20261203.md); the 14-row and 34/35-file interim inventories are historical. The takeover started with 269 default porcelain entries or 279 expanded file paths (79 modified, 200 untracked). No reset, stash, clean, commit, push, deployment, production access, staging write, or Ticket 7 change.

## Changes and evidence

- AC2: `backend/app/routers/auth_v2.py` now uses the same Bearer/cookie selection rules for authentication and revocation. Mixed-case Bearer and non-Bearer-with-cookie requests previously passed the wrong string to revocation in both logout and password reset. Six route regressions cover the intended token; the inherited membership and profile regressions remain intact. This is not a claim that a real Auth service has revoked an issued access JWT.
- AC3/AC6: document intelligence will not sign or return a stored source key outside the active tenant. The same source-scope predicate is reused by OCR. The Excel denial test now hits `/api/v2/export/{id}/excel` and asserts the route’s denial, not a 404 for an unmounted `/xlsx` endpoint. The eight-family symmetric PostgreSQL isolation matrix is inherited, unchanged, and part of the local test run.
- AC4: OCR denies foreign and quarantined keys before reading Storage, calling the provider, or dispatching analysis; the existing failure path marks the stored document failed. The scheduled-payment regression uses two disjoint synthetic tenants, a disabled provider and a failed transition; only stored instruction/org pairs are addressed, and the next row is still processed. No tenant argument was added to any job. Audit is a trusted-producer-only seam in the current code, not a registered public or scheduler job; its explicit org attribution is not proof of an independently bound queue event.
- AC7: `start_approval_workflow_with_audit` does not atomically update invoice AP state, recheck coding/exception state, or implement replay. Submission, coding approval, resolve, and waive retain their existing safe refusals. The inherited bill-sync claim/adopt regression is not proof of a new provider execution path. No new financial policy or successful workflow was enabled.
- AC8: the audit rejects unordered/duplicate paths and missing digests, and includes INSERT targets with column lists in the relation scan. A read-only catalog capture collects exact ledger names and payload hashes, effective table and function grants, owners, RLS state, trigger state, FK definitions and validation, private bucket metadata, audit indexes, and aggregate preservation counts. The post-apply check rejects changed ledger prefix, missing, reordered, and duplicate ledger entries.

## Staging catalog observed read-only (no hosted application tests)

Staging `woobcttpojvnegwnheds`, hostname-verified TLS, PostgreSQL 17.12, repeatable-read/read-only, `postgres` session/current role, 17 ledger rows. The checked version/name/statement-array fingerprint is `5bba0e2ca12ddefcf45786b99ad6ea42`. All 73 canonical hashes match. The exact ordered 31-file digest is `b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522`. The widened relation scan found 37 referenced relations, all present, 0 blocking findings out of 23 total findings (19 review, 4 informational). No migration source bytes changed; reuse the inherited successful 31/31 isolated rehearsal rather than replaying it. It did not preserve ACLs/owners.

91 public tables, all RLS-enabled; 193 public functions; no Ticket 4 triggers; 164 validated public FKs including 19 composites with `org_id` on both sides; no unvalidated FK. Both document-related buckets have `public=false`. Five expected audit query indexes exist; no performance claim. All 11 counted tables (documents, PO headers/lines, goods receipts, all three deployed allocation families, codings, approval workflows, payment instructions, audit logs) have zero rows. The fresh effective table ACL query found INSERT/UPDATE/DELETE privileges on 42 tables for `anon` and 45 for `authenticated`, separately per operation, with zero TRUNCATE for either. These are ACL counts, not a claim of RLS-authorized writes. Do not retain the older blanket “zero write grants” statement as current evidence.

## Approval boundary and exact commands

These commands are read-only/offline. The live apply step below them is **not authorized**. Use repository root, and set shell-local paths only (no connection strings in shell arguments, history, or logs):

```sh
export LD_LIBRARY_PATH="$HOME/.local/share/invoiai/ticket4-recovery/pgtools/usr/lib/x86_64-linux-gnu"
PSQL="$HOME/.local/share/invoiai/ticket4-recovery/pgtools/usr/lib/postgresql/17/bin/psql"
CA="$HOME/.local/share/invoiai/ticket4-recovery/ca/supabase-root-2021.crt"
SCRATCH="$HOME/.hermes/cache/scratch"
umask 077
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/ticket4_staging_preflight.py \
  --env-file backend/.env.staging.local --probe-database "$PSQL" \
  --tls-ca-file "$CA" --catalog > "$SCRATCH/ticket4-catalog-before.json"
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/ticket4_migration_audit.py \
  --catalog "$SCRATCH/ticket4-catalog-before.json"
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/ticket4_migration_audit.py \
  --catalog "$SCRATCH/ticket4-catalog-before.json" --apply-plan > "$SCRATCH/ticket4-apply-plan.json"
```

The offline plan contains 31 exact `mcp__supabase_staging__apply_migration` call objects, in order, from `20261202_ticket4_ac7_approval_transactions.sql` to `20261203_ticket4_select_invoice.sql`. The ledger-native tool owns the transaction; only the outer `begin;`/`commit;` of `20261202_ticket4_zzz_late_caller_guards.sql` is omitted from its payload. The plan binds both byte hashes and the exact submitted text. Do not run `supabase db push`, replay already-installed files, apply Ticket 7, or manually add/edit ledger rows.

After an explicit owner approval for the exact digest, confirm the recovery point is current and actually recoverable (including the separate Storage boundary), secure a reviewed source artifact, and re-check the connector’s exact staging identity and the native baseline. Invoke one `functions.tool_call` with `calls: [operation]` at a time, using just the plan operation’s `name` and `arguments`. After each, independently read back that exact new version/name and hash of its recorded SQL and its affected objects before the next operation. Stop on failure or mismatch; do not retry an uncertain apply blindly. Quiesce staging writers/queues during the cutover. No deployments or synthetic fixtures are authorized by migration approval alone.

After the final migration and before any fixtures:

```sh
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/ticket4_staging_preflight.py \
  --env-file backend/.env.staging.local --probe-database "$PSQL" \
  --tls-ca-file "$CA" --catalog --post-apply > "$SCRATCH/ticket4-catalog-after.json"
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/ticket4_migration_audit.py \
  --catalog "$SCRATCH/ticket4-catalog-after.json"
```

Compare the 48-row ledger’s intact 17-row prefix and the 31 `payload_sha256` values to the plan, not just row count. Compare all preservation counts, table ownership, audit indexes and exact FK definitions/validation to the fresh before snapshot. Expect 91 public tables with RLS, 237 public functions, 17 enabled Ticket 4 triggers, and private buckets. Inspect changed signatures for expected owner, body hash, search path, direct PUBLIC privilege and effective `anon`/`authenticated`/`service_role` access; verify the allowlist, not a blanket grant. Verify per-operation direct table privilege reductions and the intentional caller-owned onboarding-draft exception. Check capture-parent locks on all three deployed allocation tables. Then, only under separate runtime authorization, verify same-org reference successes, foreign/missing reference denials, positive/negative JWT behavior, and cleanup. Readback commands executed only in **pre-apply** mode in this session.

## Hosted preparation and missing configuration

`backend/.env.staging.local` (owner-only) has the existing `STAGING_DATABASE_URL` and is unchanged. For the local caller API plus hosted Auth/PostgREST/Storage matrix, the missing variables are `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY` and `SECRET_KEY`. For the separate deployed/private worker and queue matrix, additionally supply `REDIS_URL`, `TRUSTED_WORKER_URL` and `TRUSTED_WORKER_KEY`. Use staging-only values in that same file. If the DSN is a bare line, use it verbatim as the value of `STAGING_DATABASE_URL` when adding the other dotenv assignments. Never read or copy `.env.vps`. No live Stripe, AI, accounting or payment credentials are needed for this matrix.

The offline matrix command is `.venv/bin/python scripts/ticket4_hosted_matrix.py --plan`; no network. The prepared `--execute` path uses the Python 3.13 backend dependencies (`fastapi`, `httpx`, `supabase`, `python-dotenv`), pinned CA, and the PG17 client. Only after separately approved fixture writes, verified schema, and a reviewed isolated runtime, run from the root (the following is **not authorized yet**):

```sh
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 TMPDIR="$SCRATCH" \
  LD_LIBRARY_PATH="$LD_LIBRARY_PATH" PYTHONDONTWRITEBYTECODE=1 INVOIA_STAGING_LIVE_TESTS=1 \
  .venv/bin/python scripts/ticket4_hosted_matrix.py --execute \
  --env-file backend/.env.staging.local --probe-database "$PSQL" --tls-ca-file "$CA"
```

The runner is a local service-key-free caller API against hosted staging Auth/PostgREST/Storage, not proof of a deployed API’s credential split. It provisions two ordinary, synthetic `@example.test` members in separate workspaces, uses caller JWTs for HTTP and Storage, and captures AP dispatch in a no-effect fake. It does not execute owned AP runs, launch the scheduler, send email, initiate payment or use provider credentials. It tags fixtures per run, deletes only its exact object paths/row IDs/Auth IDs, and reads those IDs back. Failure or an unknown outcome of Auth creation is nonzero and requires exact synthetic-prefix reconciliation, not bulk cleanup. Never count fixture cleanup as passed without its readback.

Pending live evidence: both directions across all eight relational families and the isolated worker/queue matrix; active-to-inactive/removed membership and profile/role downgrade with real JWTs; true TOTP fresh/stale sessions for guarded actions; global logout/password-reset refresh and old-JWT behavior as separate observations; storage, signed-download, and export denial/effects; and anonymous/worker ingress segregation. Provision a controlled admin and authorized approver with real TOTP only for those separately approved runs; do not fabricate an AAL2 token. The code path is prepared, not exercised on staging. Before migration, only offline/local tests and read-only baseline checks are in scope. Even Auth sign-in creates a session and was not run.

## Verification results and AC status

- RED confirmed wrong-token revocation (4 cases), foreign-key preview signing (2), OCR consuming foreign/quarantined sources (2), and migration audit false negatives (3). The Excel test initially used the wrong route; the corrected assertion now tests the actual denial envelope.
- Full backend with Python 3.13 and disposable PostgreSQL 17.12: **2,004 passed, 1 skipped, 0 failures**, 150.06s. The only skip was `test_live_staging_ticket4_api.py`. Terminal run used `python -m pytest -q -p no:cacheprovider -p no:randomly --tb=short -rs tests` in a clean environment with `/dev/null` configuration and dummy local credentials. A final focused rerun after expanding the denial matrix and hardening the hosted fake dispatch seam: **133 passed, 0 skipped**, 5.87s; overlaps the full run. Both runs reported the existing Starlette/httpx deprecation warning. Neither run is CI.
- Ruff, `git diff --check`, 73-file manifest parity and read-only staging catalog probe passed. The manifest script's optional remote parity skipped; staging ledger was independently checked with the native preflight. Offline hosted plan: 22 distinct cases, zero network calls. Post-apply live readback and all hosted runtime tests were not run.
- Final preservation comparison: all 279 starting file paths still present, 18 intentional takeover paths, zero unrelated additions or changed hashed files, 73/73 migration hashes unchanged. No disposable test cluster directories or processes remained.

| AC | Status |
| --- | --- |
| 1 — AP RLS | Catalog pass reconfirmed: 91/91 public tables RLS-enabled. |
| 2 — membership/worker credentials | Partial: local revocation passes; real JWT/session/profile/role and credential split pending. |
| 3 — symmetric isolation | Partial: local eight-family RLS, storage and HTTP paths; hosted runtime pending. |
| 4 — worker provenance | Partial: local family matrix and worker fault handling pass; run-scoped hosted queue/sinks and audit producer provenance still need evidence. |
| 5 — audit indexes | Catalog metadata pass reconfirmed; performance not tested. |
| 6 — denial equivalence | Partial: local two-direction CSV/Excel and preview denials pass; hosted Storage/download/export pairs pending. |
| 7 — audited workflows | Partial: existing safe gates and prior audit implementations preserved; decisions and hosted AAL2 workflows pending. |
| 8 — same-tenant references / migration | Partial: checked package, current relation/ledger/preservation snapshot and inherited identical-byte rehearsal; apply and catalog/runtime readbacks pending. |

## Product decisions that still block successful AC7 paths

1. **Submission:** let Python propose the routing plan; PostgreSQL should lock and recheck the document version, current eligibility/authority and every reference, then commit workflow, steps, history, AP state and audit as one idempotent operation. Dispatch only after durable commit. Keeping it disabled avoids the partial state but invoices cannot advance through this route. The existing workflow RPC is not this contract.
2. **Resolve vs waive:** resolve on current-version evidence that the underlying check passes; a waiver is a distinct, reasoned, audited human action. The roadmap already requires an authorized approver and written reason on mismatches. Confirm the authoritative waiver permission and whether specific MFA or financial-limit rules apply; until then no waiver success is exposed. A resolve-only path reduces risk but still needs a versioned recheck contract.
3. **Dispatch, reset and advanced corrections:** prefer an idempotent, versioned job and preserve prior coding, exception and approval history. Material edits follow the approved revocation/reapproval rule rather than erasing history. Keep stale jobs operator-held until a safe reclaim/fencing rule exists. A manual-only reset is smaller but slower; a destructive reset should not be inferred.
4. **Provider handoff:** keep this ticket scoped to auditable, version-bound handoff of approved bills to already in-scope accounting paths; test with fake sinks first. Expanding provider effects needs a separate scope and sandbox decision. Supplier payment execution and bank-change controls remain outside the approved MVP.
