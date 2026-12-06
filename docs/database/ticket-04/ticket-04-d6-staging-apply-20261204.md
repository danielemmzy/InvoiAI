# Ticket 4 — D6 staging apply and readback (2026-12-04)

Status: **APPLIED and VERIFIED on staging.** Migration
`20261204_ticket4_embedding_caller_read.sql` is now in the staging ledger and
its grants, RLS, tenant isolation and `service_role` boundary were read back
independently after the write.

- Target: `woobcttpojvnegwnheds` (staging) only. Production
  `lyjvctomtlqqqivjjrzc` was never contacted.
- PostgreSQL 17.12, connected as `postgres` with the native
  `STAGING_DATABASE_URL`, `sslmode=verify-full` against the pinned Supabase
  Root 2021 CA in `.agents/certs/prod-ca-2021.crt`.
- Prefixed by an explicit DSN guard: the connection string must contain the
  staging ref and must not contain the production ref, or the run aborts.
- No runtime was started. No commit, push, merge or deploy was made.

## 1. How it was applied

No `apply_migration` tool was exposed in this session (the configured DBHub MCP
is `readonly = true`), so the repository's native, documented staging path from
`ticket-04-d1-d7-remediation-20261204.md` §10.4 was used: the migration file and
its ledger row in **one transaction**, followed by independent readback.

The transaction contained:

1. the migration payload, byte-identical to the file (no transaction wrapper was
   present in the file and none was added beyond the enclosing transaction);
2. one `supabase_migrations.schema_migrations` row in the same ledger convention
   already used by every earlier entry — `statements[1]` is the file bytes
   verbatim, `created_by` and `idempotency_key` NULL — verified beforehand by
   matching two existing rows (`ticket4_select_invoice`,
   `ticket4_ac7_00_dispatch`) against their local files;
3. in-transaction assertions that raise on any deviation, so a failed check
   would have rolled the whole transaction back.

No existing ledger row was updated, deleted or replayed.

| Item | Value |
|---|---|
| Migration file | `backend/migrations/20261204_ticket4_embedding_caller_read.sql` |
| File SHA-256 | `e85b37fd79b65902ef5fa180db814810520cf4e6694bcc95102fc9fed7e2b971` |
| File MD5 | `d59b92cc248c12d7f9c498ed94f40c7a` |
| Ledger version | `20261204102949` |
| Ledger name | `ticket4_embedding_caller_read` |
| `md5(statements[1])` | `d59b92cc248c12d7f9c498ed94f40c7a` (matches the file) |
| `length(statements[1])` | 2533 (matches the file size) |
| Ledger count | 52 → **53** |
| Intervening migrations | none; the 52 prior entries were unchanged, so 53 is the expected count |

## 2. Pre-state (captured before the write)

| Table | Table ACL | RLS | Caller SELECT |
|---|---|---|---|
| `document_embeddings` | `postgres=arwdDxtm/postgres`, `service_role=arwdDxtm/postgres` | enabled | none for `authenticated`/`anon` |
| `vendor_embeddings` | `postgres=arwdDxtm/postgres`, `service_role=arwdDxtm/postgres` | enabled | none for `authenticated`/`anon` |

Legacy policies already present (both inert because neither role held a SELECT
privilege on these tables):

- `document_embeddings`: `Members view document embeddings`, PERMISSIVE, roles
  `{public}`, `SELECT`, qual `EXISTS (SELECT 1 FROM org_members WHERE
  org_members.org_id = document_embeddings.org_id AND org_members.user_id =
  auth.uid())` — **note: no `is_active` check**.
- `vendor_embeddings`: `Members view vendor embeddings`, PERMISSIVE, roles
  `{authenticated}`, `SELECT`, qual includes `m.is_active = true`.

## 3. Post-apply readback (independent, after COMMIT)

Grants:

| Table | `authenticated` SELECT | INSERT | UPDATE | DELETE | TRUNCATE | `anon` SELECT |
|---|---|---|---|---|---|---|
| `document_embeddings` | **t** | f | f | f | f | f |
| `vendor_embeddings` | **t** | f | f | f | f | f |

Policies — 6 total, 4 new:

| Table | Policy | Type | Roles | Qual |
|---|---|---|---|---|
| `document_embeddings` | `ticket4_caller_read` | PERMISSIVE | `{authenticated}` | `ticket4_has_permission(org_id,'documents:view')` |
| `document_embeddings` | `ticket4_caller_read_ceiling` | RESTRICTIVE | `{authenticated}` | same predicate |
| `vendor_embeddings` | `ticket4_caller_read` | PERMISSIVE | `{authenticated}` | same predicate |
| `vendor_embeddings` | `ticket4_caller_read_ceiling` | RESTRICTIVE | `{authenticated}` | same predicate |

- RLS enabled on both tables.
- `service_role` unchanged: SELECT/INSERT/UPDATE/DELETE all still `t` on both.
- The new policies' shape is identical to the other 34 caller-read tables
  already using `ticket4_caller_read` / `ticket4_caller_read_ceiling`, which is
  a strong consistency check for the rollout.

## 4. Functional tenant-isolation proof

Run in a transaction against staging containing synthetic rows (three synthetic
`auth.users`, three organizations, one active member in each of two tenants plus
one inactive member, one `documents`/`vendors` parent row per tenant, and one
embedding row per table per tenant), then **rolled back**.

| Assertion | Result |
|---|---|
| Tenant A member sees exactly 1 `document_embeddings` and 1 `vendor_embeddings` row | PASS |
| Tenant A cannot see any tenant B row in either table | PASS |
| Tenant B cannot see any tenant A row in either table | PASS |
| Inactive member sees 0 rows in both tables | PASS |
| Transaction rolled back, no residue | PASS |

The inactive-member denial is the meaningful case: the legacy
`Members view document embeddings` policy would have allowed that row (it does
not test `is_active`). The restrictive `ticket4_caller_read_ceiling` policy is
what denies it, exactly as designed.

## 5. Residue check after rollback

`organizations=0`, `org_members=0`, `documents=0`, `vendors=0`,
`document_embeddings=0`, `vendor_embeddings=0`, `auth.users=0`,
ledger=53. Staging is clean apart from the intended migration.

## 6. Notes and residual observations

- The score-carrying `Members view ...` policies were left untouched, per the
  additive-only instruction. They are harmless while `authenticated` holds no
  write privilege, and the restrictive ceiling enforces the tenant and
  `is_active` boundary for reads. If a future migration grants writes on these
  tables it must add a restrictive write ceiling or drop the legacy policies.
- The grant is table-level SELECT, matching every other caller-read table.
- `document_embeddings`/`vendor_embeddings` now behave identically to the rest of
  the caller-read surface; the D6 403 on the intelligence endpoint should no
  longer occur. The endpoint itself has not been re-exercised over HTTP yet —
  that requires the hosted runtime and is still pending.
- Cleanup: the temporary apply bundle and pre-state capture lived in
  `/tmp/d6-apply/` and were removed after the readback.
