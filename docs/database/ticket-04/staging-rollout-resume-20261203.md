# Ticket 4 — staging rollout resume attempt, December 3, 2026

**Status: authorized apply NOT executed. Recovery gate open on the external
custodian decryption of the current-state archive.** Staging is unchanged at the
verified 12/31 prefix. No migration was submitted, no ledger row was added, and
no migration source or approved artifact was modified.

## Authorization and package

The owner authorized applying only the corrected candidate digest
`62a3f13fcdfea5a841498c17eccf198e2f756aced33364b92d74801bf18ff9c5`
(`docs/database/ticket-04/corrected-package/`). Re-verified locally:

- 31 files in approved order, one changed file
  (`20261202_ticket4_z_caller_permissions.sql`, one deleted line).
- Candidate digest matches the authorization; manifest hashes match the files.
- Migration audit: 31 files, 37 referenced relations, 0 blocking findings.
- Manifest parity: 73 canonical files. Ruff and `git diff --check` clean.

## Recovery checkpoint

The prior verified archive
`staging-20261203T171244Z-b513467cb8` has a 17-row ledger and therefore predates
the 12 applied migrations. It is not a recovery point for the current state.

A fresh encrypted logical backup of the current state was created with
`scripts/ticket4_db_recovery.py backup` at `2026-12-03T19:45:47Z`:

| Item | Value |
|---|---|
| Ciphertext | `staging-20261203T194531Z-073a743009.dump.gpg` (234 606 B) |
| Ciphertext SHA-256 | `f3e22ee9630bb76e90825df7c036c02d2f6f2796896bcdd1c43a4aa6d75c3676` |
| Manifest | `staging-20261203T194531Z-073a743009.json` |
| Manifest SHA-256 | `f0ee6751d0378850b8db2b7b716790bccc4edc1c8c3ea54375e2e37c3af69b4f` |
| Archive (plaintext) SHA-256 | `40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34` |
| Archive bytes | 1 244 445 |
| Ledger at capture | 29 rows, md5 `87f67666d6e99d708628fe9c824e83ba` |

Ciphertext readback, manifest binding and full `pg_restore` archive read passed.
The archive was restored into the isolated local PG17.12 cluster
(`invoiai_t4_current`): 91 public tables, 210 public functions, 37 triggers,
29 ledger rows, with only the known vendor-only `supabase_vault` extension
unavailable. The aggregate comparison against live staging reported **no catalog
delta** beyond the server-version string and that missing local extension:
identical table/function/trigger counts, identical 29-row ledger md5
`87f67666d6e99d708628fe9c824e83ba`, identical schemas. The archive therefore
represents the current 12/31 state.

Strict isolated-restore evidence for this archive was then produced from the
same manifest-verified tmpfs dump with the exact Supabase PG17.12 runtime (no
custodian, no new dump, no plaintext upload):

- Report: `staging-20261203T194531Z-073a743009.restore-attempt-6852754d.json`
  (SHA-256 `db2bae8028cad8e8693c0c735c1a84badb8fca477e51071f51b600394ebc599d`).
- `restore_exit: 0`, `catalog_delta: []`, `extra_delta: []`,
  `owners_and_acl_omitted: false`, `catalog_verified: true`,
  `local_server_stopped: true`, `private_cluster_cleaned: true`.
- 91 public tables, 210 public functions, 37 triggers, 29 ledger rows, 164 FKs,
  0 RLS-unprotected tables, all 11 finance counts zero, all seven extension
  versions/owners matched.
- `status` now reports `strict_restore_verified: true` for this manifest.

The recovery gate is therefore **partially closed**: the only outstanding item
is the custodian's independent decryption attestation
(`custodian_decryption_attested: false`). No private key exists on this VPS by
design; the custodian must decrypt on their own device. Per the backup policy,
staging must not be written while this last item is open. Exact instructions:
[custodian handoff](custodian-handoff-20261203T194531Z.md). After the reported
hash matches, run `record-decryption`; `status` must then show
`custodian_decryption_attested: true`.

## Staging target verification (read-only)

- Host `db.woobcttpojvnegwnheds.supabase.co`, user `postgres`, hostname-verified
  TLS with the pinned CA, PostgreSQL 17.12, session/current role `postgres`.
- Ledger: 29 rows = original 17 + the 12 applied Ticket 4 migrations. The exact
  ordered 12/31 prefix was verified; migration 13 is absent and 14–31 are
  absent. No duplicate or reordered entry.
- `storage.objects`: RLS enabled; the four predecessor policies are intact
  (`Give users access to own folder aj13hi_0..3`, SELECT/INSERT/UPDATE/DELETE,
  permissive, `public`); no Ticket 4 Storage policy exists yet.
- 91 public tables, 0 without RLS. Both document buckets remain private.
- Two expected Ticket 4 triggers are enabled (`ticket4_security_audit_envelope`
  on `audit_logs`, `ticket4_workspace_initial_owner_audit` on `org_members`).
- All 11 finance preservation counts are zero.

## Local verification and hosted preparation

- Full backend suite with disposable PostgreSQL 17.12: **2 033 passed, 1 skipped,
  0 failures** (the skip is the opt-in live staging API test). One existing
  Starlette/httpx deprecation warning.
- Hosted matrix dry plan: 24 rows for target
  `woobcttpojvnegwnheds.supabase.co`, **no network or database call made**.
- No code changes were made in this attempt. Schema-dependent AC7 submission
  work was not started because it would add a migration outside the approved
  31-file package and cannot be validated until the rollout resumes.

## Not done

- Migration 13 not applied; migrations 14–31 not attempted; ledger still 29.
- No staging reset, no replay of 1–12, no RLS/ownership workaround.
- No production access, deployment, commit, push or merge.
- Existing backups, canaries, receipts and evidence preserved.
