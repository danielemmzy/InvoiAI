# Ticket 4 — recovery and rehearsal preflight, December 3, 2026

**Hold: no current staging recovery copy. No migrations rehearsed against a staging restore (0/31), and no staging writes.** This is a read-only checkpoint and synthetic tooling verification, not a backup or recovery certificate.

Latest follow-up: [recovery access and remaining closure gates](recovery-access-and-closure-20261203.md) records the current workspace credential check, native read-only probe, storage/recovery-key setup and remaining AC1–AC8 work.

## Observed staging baseline

The project-bound Supabase MCP returned `woobcttpojvnegwnheds`, PostgreSQL `17.12` (`170012`), session/current database role `postgres`, and `35,100,339` database bytes at 09:19:59 UTC. The Management API again returned no listed backups, no physical backup data and `pitr_enabled: false`; WAL-G enablement does not identify a usable recovery point. The 17-row version/name/statement-array fingerprint is `5bba0e2ca12ddefcf45786b99ad6ea42`. All 17 version/name/statement hashes were read back, including the already hosted `ticket4_api_table_privileges` (`20261201205527`), `ticket4_public_truncate_guard` (`20261203082831`), `ticket4_legacy_function_grants` (`20261203083143`) and Ticket 7 `email_otp_hardening` (`20261203090531`). The ledger also contains other historical Ticket 4-tagged or related work; no change was made to any ledger row.

All 133 ordinary/partitioned tables in `public`, `auth`, `storage`, `realtime`, `vault`, and `supabase_migrations` were counted in one read-only query. All 91 public tables were empty. The only nonempty tables were `auth.schema_migrations` (85), `realtime.schema_migrations` (98), `storage.buckets` (2), `storage.migrations` (82), and `supabase_migrations.schema_migrations` (17). In particular there were no Auth users/sessions, invoices, organizations, queued jobs, stored objects, or Vault rows in that snapshot. No personal or financial rows were observed. The archive still must be treated as confidential (configuration can be sensitive; counts can change), encrypted, and never written in cleartext or committed. Recheck counts inside the backup snapshot. No row contents, secret values or hashes of passwords were selected.

Schema owners are predominantly `supabase_admin` for managed schemas; the application ledger and extensions schemas are owned by `postgres`, and `public` by `pg_database_owner`. Public table TRUNCATE counts remain 0/0/91 for anon/authenticated/service_role. In the table below the fingerprint inputs are sorted catalog definitions/ACLs, not row data. Preserve columns, converted types, publications, schema ACLs, routines and other database objects in the actual backup; this readback does not serialize them.

| Schema | Tables / RLS-enabled | Policies | Noninternal triggers | Routines | Constraints | Indexes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| public | 91 / 91 | 64 | 23 | 193 | 381 | 444 |
| auth | 27 / 16 | 0 | 0 | 4 | 110 | 112 |
| storage | 10 / 10 | 4 | 11 | 24 | 26 | 27 |
| supabase_migrations | 1 / 0 | 0 | 0 | 0 | 2 | 2 |

| Schema | Relation/ACL/RLS MD5 | Routine definition/ACL MD5 | Policy MD5 | Trigger MD5 | Constraint MD5 | Index MD5 |
| --- | --- | --- | --- | --- | --- | --- |
| public | `b0fca6726de76dd46b4326be4f0ca141` | `f19ecdcf864e81e0fb19a6d4f0485b72` | `7853b0e2519ab9aeffdac76cc38b328f` | `1ad0eaaf4bcd172c68cf8133a44b4506` | `4ca9b62d5f9598312aaf7195a1e560ec` | `396e2c868da05dd83c08815b333298a8` |
| auth | `dd5146a4e9ca7ec87413fb2745dba7f1` | `f80ee668b8ac13d97a460c696fe0d395` | `d751713988987e9331980363e24189ce` | `d751713988987e9331980363e24189ce` | `80d93b5c7e7229ac27aedbf72c357df8` | `6ee63634de197abab3e89579a1ee5360` |
| storage | `37068ed9fd773451a5e4945038167466` | `c8b4d91c3becaf24af35b8daf8f53850` | `8ea08ef15cec2507b21f02869c1f0b27` | `7488c1c963bae95b3c642d08f9f979c0` | `79c82c33f5174a0a638073fc4ee9516e` | `61da9705992a654775e46bfa217f8ebe` |
| supabase_migrations | `3697304b30c153c0a1bdec2ab121cfe6` | `d751713988987e9331980363e24189ce` | `d751713988987e9331980363e24189ce` | `d751713988987e9331980363e24189ce` | `a883d831bc186a0fa264360924b0f62d` | `57586b0996ce10cb43970e7fc315e526` |

Extensions: `pg_stat_statements` 1.11, `pg_trgm` 1.6, `pgcrypto` 1.3, `plpgsql` 1.0, `supabase_vault` 0.3.2, `unaccent` 1.1, `uuid-ossp` 1.1, `vector` 0.8.2. Native extensions and managed catalog objects are restore prerequisites; vanilla PG17 plus a newer `vector` is not a compatible Supabase staging restore target. Do not ignore missing managed objects or change extension versions just to obtain a green rehearsal.

## Connection, backup and restore evidence

No `STAGING_DATABASE_URL`, approved staging libpq service/passfile, or staging-only local env file was present. The browser vault returned no saved handles. The project-bound MCP can execute SQL and the Management connector can list backups; neither exposed a native database connection credential or a complete dump. No connection secrets were requested in chat, no generic environment file was opened, and no password reset or storage/plan change was made. There was 85 GiB available locally on ext4; filesystem encryption and a durable backup destination/key were not verified. Do not put an unencrypted dump or persistent restored cluster on this filesystem.

Installed matching **PGDG PostgreSQL 17.12** client and server binaries in private scratch using a signed package index and package checksums (no system package changes). Using two disposable socket-only PG17.12 clusters, GPG streamed encrypted synthetic role and custom-format database archives to `0600` files, then decrypted and restored both with error-stop enabled. Verified data rows and ownership, role grants, RLS policy, trigger, constraints, index, application/Auth-like/ledger rows and cleanup. No plaintext dump was persisted. Test-only encrypted outputs: roles 722 bytes, SHA-256 `c3bfa062d448e04cad138bdb81acbee78cc699e162d3a01cacb2862f6f04726d`; database 1,961 bytes, SHA-256 `f18ba473ef55b6e9884b7dfc0ba7b346b3dfb630eeb9cd6357397facb8edfe8a`. These were deleted with the fixtures. PostgreSQL 17 `pg_dumpall --filter` rejected a role exclusion in the initial synthetic run; distinct bootstrap role names fixed the test without dropping or silently omitting source roles. Both postmasters stopped. **No staging recovery artifacts, sizes, checksums, or successful restore exist.**

Use a staging-only direct or session-pooler libpq connection with verified TLS, supplied via the approved secret store, and a durable, restricted encryption destination/key. Do not pass passwords on the command line. Before dumping, confirm the verified connection matches the project and ledger fingerprint. Use one read-only snapshot for database catalog/data comparisons and the archive (`pg_dump --format=custom` with the exported snapshot); capture roles separately (`pg_dumpall --roles-only --no-role-passwords` where supported), logging exclusion/managed-role reconciliation rather than silently dropping it. Database-role passwords are an intentional exclusion and must be provisioned separately if needed. Securely stream encrypted outputs outside Git, confirm both ends of each pipe succeed and store exact checksum/size/warning records. Restore only in a compatible isolated Supabase PG17 environment with outbound jobs and integrations disabled, preserving Auth/Storage database objects and custom grants. Match source and restored schema/counts; actual Storage objects and hosted Auth/provider configuration are separate from logical database data.[1][2][3]

Restore-to-new-project requires an available physical backup and a paid plan. There is no source recovery point for that path today; it creates additional project charges, which depend on the cloned resources. Published entry pricing is $25/month for Pro and additional projects from $10/month; the dashboard per-clone estimate is the approval amount if that option becomes available. No paid project was created.[4][5]

## Ordered package, execution and live boundary

The exact 31-file order is `ordered_pending_ticket_04` in [the permanent inventory](../staging-migration-inventory-20261203.json); every filename/hash matched the 73-file checkout. SHA-256 over the ordered `filename<space>lowercase-sha256<LF>` rows is `4b0c55d9da613971136e41620bb32ee03d691f799e24bb35b301c26a819e005d`. Historical named variants not to replay: `20261129_onboarding_workspace_atomic_completion.sql`, `20261129_org_member_rls_recursion.sql`, and `20261129_same_org_foreign_keys.sql`. Other historical baseline rows and already applied corrections are also excluded. The first file is `20261202_ticket4_ac7_approval_transactions.sql`; the last is `20261203_ticket4_select_invoice.sql`. The audit/actor prerequisites precede the blanket caller-ACL cutover (entry 13); late regrants and guard changes follow it. Rehearsal must read back the already installed Ticket 7 view and function ACLs after that cutover. Filename ordering and local fixtures are not a complete dependency proof.

Each of the 31 entries has rehearsal status **NOT RUN — no verified staging restore**. No migration failure, compatibility pass, or data/schema delta can be inferred for any entry yet. Fresh full backend on PG17.12: 1,909 passed, one opt-in hosted HTTP skip. Focused PG17.12 grant/OTP suites: 13 passed. Synthetic fixtures are not a rehearsed staging release.

Once the compatible isolated restore matches the staged snapshot, run the exact package there with stop-on-error and per-file readback. Verify the resulting RLS and ACL ceilings, two-tenant isolation, worker provenance and financial-audit atomicity with synthetic fixtures. Compare live identity, ledger, catalog and important counts to the rehearsed baseline immediately before any live deployment; pause if materially different. Apply only that exact ordered package in a controlled cutover, verify each live migration and update the inventory before moving to dependents. Do not expose the new application/worker against a partially upgraded schema. Follow with the existing hosted acceptance matrix. No production, Git publishing, paid provisioning, or staging mutation occurred during this preflight.

## Sources

[1] https://www.postgresql.org/docs/17/app-pgdump.html — PostgreSQL 17: pg_dump and exported snapshots.
[2] https://www.postgresql.org/docs/17/app-pg-dumpall.html — PostgreSQL 17: role export without passwords.
[3] https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore — logical backup/restore and separately handled configurations.
[4] https://supabase.com/docs/guides/platform/clone-project — prerequisites and clone cost.
[5] https://supabase.com/pricing — published plan and additional project pricing.
