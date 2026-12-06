# Ticket 4 — staging cutover, December 3, 2026

Status: OPEN, 12/31 applied and independently verified on staging project `woobcttpojvnegwnheds` only. Do not replay the applied prefix or skip the blocked operation. No production/source access, deployment, Git publication, synthetic hosted fixtures, or Ticket 7 changes.

## Recovery gate closed

The custodian decrypted the existing full archive with the previously qualified PGPony key. An independent SHA-256 over the uploaded binary was `faf30e5850661bddd424bdcf9a127a7a132b7c6cd52411c232a1f0213f755e2d`, matching the original archive that passed the strict Supabase PG17.12 restore. The exclusive receipt `staging-20261203T171244Z-b513467cb8.full-decryption.json` was recorded on December 3 at 18:48:22 UTC in `/home/developer/.local/share/invoiai/backups/ticket4/` and verified by the recovery `status` command. The only deletion was the explicitly authorized uploaded plaintext from `recovery-check/`, after receipt readback. The 12 existing artifacts match their prior hashes and sizes; no new archive, private key, or passphrase was handled. The selected archive is the pre-change recovery point, not a backup of this now-partially-applied state.

Before the first write, native hostname-verified TLS and the migration connector agreed on staging identity; the 17-row baseline and all catalog sections/preservation counts matched; no other active client transactions were observed and Auth users, memberships and Storage object count were zero. Database archive limitations are unchanged. Exact approved digest: `b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522`.

## Applied prefix and stop reason

The native connector submitted one approved payload per call. After each successful call, an independent native SQL readback verified the prior ledger prefix, exact new version/name, approved payload SHA-256, referenced function presence, and preservation invariants. These are the recorded migration versions:

| # | Version | Name |
| ---: | --- | --- |
| 1 | `20261203185208` | `ticket4_ac7_approval_transactions` |
| 2 | `20261203185209` | `ticket4_ac7_atomic_workspace` |
| 3 | `20261203185210` | `ticket4_ac7_financial_audit` |
| 4 | `20261203185511` | `ticket4_ac7_gl_coding_audit` |
| 5 | `20261203185514` | `ticket4_ac7_payment_instruction` |
| 6 | `20261203185516` | `ticket4_ac7_vendor_lifecycle` |
| 7 | `20261203185520` | `ticket4_approval_rule_audit` |
| 8 | `20261203185522` | `ticket4_audit_envelope` |
| 9 | `20261203185525` | `ticket4_request_actor_guard` |
| 10 | `20261203185527` | `ticket4_security_events` |
| 11 | `20261203185530` | `ticket4_workspace_bootstrap_audit` |
| 12 | `20261203185533` | `ticket4_y_document_caller` |

- The first submission of #4 stopped the runner; an aggregate read of PostgreSQL logs confirmed one duplicate key on `schema_migrations_pkey`. A fresh ledger/catalog showed the failed transaction left no changes. The resumed runner revalidated the complete prefix and used a two-second spacing between subsequent calls. It did not resubmit migrations 1–3.
- #13 `20261202_ticket4_z_caller_permissions.sql` was rejected at the managed `storage.objects` ownership boundary. Filtered PostgreSQL logs identified `must be owner of table objects`; native catalog verified owner `supabase_storage_admin`, RLS already enabled, session/current role `postgres`, not superuser, and no ability to assume the owner role. The exact catalog immediately after #13 and a separate fresh readback both equal the checkpoint after #12. No new ledger row or partial #13 effect was observed. #14–#31 were not submitted. No role change, managed-table ownership transfer, policy weakening, label/ledger spoofing, or package modification was attempted.
- Recommended path: arrange a provider-supported staging-only execution route with actual authority over `storage.objects` for the unchanged approved #13, and verify exact payload/ledger recording before proceeding. If Supabase cannot provide that route, obtain explicit review and approval for a replacement package or an owner-applied Storage-policy step that preserves all RLS guarantees. This is a new permission or package boundary, not a request to approve the original digest again. Do not disable RLS or transfer managed ownership as a shortcut.

## Independent verification at 12/31

The separate `--catalog --expected-applied-prefix 12` probe validated all 29 ledger rows, including the original 17 and the exact 12 payload hashes. The 48-row `--post-apply` gate returned blocked as expected. Unchanged from pre-apply: public relation set, 91 public table owners, zero RLS-disabled public tables, table privilege totals, Storage bucket privacy and policies, audit indexes, all 164 validated public FKs (19 same-tenant composite FKs), and all 11 finance preservation counts (zero). The only catalog changes are the ledger, 17 public functions, and two enabled Ticket 4 triggers (audit envelope and workspace initial-owner audit). All 17 changed functions are owned by `postgres`, none has PUBLIC or anon execute, and only the intended `ticket4_require_request_actor(uuid)` of the changed functions has authenticated execute. Catalog compatibility audit: 31 canonical files, 37 referenced relations, zero blocking static findings; this is not a storage ownership test. Full AC8 and hosted runtime acceptance are outstanding.

Private, metadata-only journal and snapshots: `$HOME/.hermes/cache/scratch/ticket4-cutover.NK8SXUND/`. `operations.jsonl`: `62800eac6b433eb626e9d510a7626bf46bd650ac8630f36d1decf74afce3722d`; `operations-resumed.jsonl`: `0bc791140a1c88f29acbaf16e12aad756e2e1a00bce9073e4122e1986789097c`; `before.json`: `567da38a6d1aea6f07bf7a133a75956425daeeb286e67476d9cbae7adda84b4c`; `prefix12-confirmed.json`: `e3789011889d0521518eb163a3a01c66045d5f5c868b13210c94c32fcaf93f97`. The snapshots exclude credentials and customer records. If scratch is pruned, use the durable migration versions above and independently recheck the ordered payload hashes using the approved inventory, rather than recreating successful writes.

## Remaining verification

Additional native readback confirmed the full definitions of both enabled triggers. `storage.objects` still has its four predecessor policies and no Ticket 4 Storage policy; both new payment-event indexes are absent, as expected because their migration was not submitted. The filtered log window contained the expected owner error and the `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` statement from #13.

A read-only partial-prefix mode now verifies an explicit 1–30 file prefix and rejects count/order, changed predecessor, duplicate version, and missing/mismatched payload hashes. It reports `INCOMPLETE`; the hosted runner still requires the full post-apply check. The disposable-PG17 backend suite returned 2,027 passed, one opt-in hosted skip, and one existing Starlette/httpx warning. An earlier targeted GL/financial/worker/isolation/preflight/hosted-plan run returned 82 passed. Ruff, `git diff --check`, and 73-file local manifest parity passed. The optional remote parity pass was not run; the native ledger compared the actual prefix. The 24-case hosted plan ran offline, with no synthetic writes. `backend/.env.staging.local` still lacks `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`, `SECRET_KEY`, `REDIS_URL`, `TRUSTED_WORKER_URL`, and `TRUSTED_WORKER_KEY`. Leave `STAGING_DATABASE_URL` unchanged. Complete schema, staging-specific configuration, and separate synthetic-write authorization are still required.

AC1 and AC5 retain catalog passes (AC5 is metadata only); AC2, AC3, AC4 and AC6 retain local/plan evidence only; AC7 remains partial with audited RPCs present for the applied subset and unapproved workflow contracts still fail-closed; AC8 has verified recovery and 12/31 staged but not full post-apply evidence.
