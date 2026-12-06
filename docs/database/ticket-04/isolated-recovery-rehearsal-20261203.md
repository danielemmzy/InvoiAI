# Ticket 4 — isolated restore and 31-migration rehearsal

2026-12-03, branch `feat/backend-implementation-cloud`, HEAD `a9caf89` plus the
inherited uncommitted tree. **This closes the recovery rehearsal step only.
Ticket 4 remains OPEN and nothing was deployed to staging.**

## 1. Canary receipt independently re-verified

Read-only checks against `~/.local/share/invoiai/backups/ticket4/canary-20261203T110350Z-3ff4a33e7d.*`:

| Check | Result |
|---|---|
| ciphertext SHA-256 equals manifest and receipt (`fc6d3577…4142d`) | PASS |
| byte count equals manifest (238) | PASS |
| OpenPGP structure: single `:pubkey enc packet` to keyid `669E8A75E91D6834` | PASS |
| no secret-key packets present | PASS |
| commitment chain `sha256(proof_commitment_token) == proof_commitment_sha256` | PASS |
| recipient fingerprint `5A6A47F2C58D8251D640AE197218FDB5A3223BE3` consistent across manifest and receipt | PASS |

The external decryption itself was performed by the custodian on an iPhone
(PGPony); this review re-verified the stored evidence, not the device.

## 2. Isolated restore target

Built from the PG17.12 client/server tree already on the VPS, copied out of the
shared scratch cache into `~/.local/share/invoiai/ticket4-recovery/`:

- PostgreSQL **17.12** (`170012`), `initdb` with UTF-8/`C.UTF-8`, socket-only
  (`listen_addresses=''`, port `55432`), cluster owned by `developer`.
- `pgvector` **0.8.2** installed from the PGDG archive
  (`postgresql-17-pgvector_0.8.2-1.pgdg24.04+1_amd64.deb`, sha256
  `b7f06e23…8d66`) so the extension version matches staging exactly.
- Extensions available: `pgcrypto 1.3`, `uuid-ossp 1.1`, `pg_trgm 1.6`,
  `unaccent 1.1`, `pg_stat_statements 1.11`, `vector 0.8.2`, `plpgsql`.
- Supabase role names created (`anon`, `authenticated`, `service_role`,
  `authenticator`, `supabase_admin`, `supabase_auth_admin`,
  `supabase_storage_admin`, `dashboard_user`, `pgbouncer`, …) so policies and
  grants in the delta resolve.

**Known incompatibility, not hidden:** `supabase_vault 0.3.2` is a hosted
Supabase extension with no stock PostgreSQL package. `CREATE EXTENSION
supabase_vault`, the `vault.secrets` relation and any object depending on it
cannot be reproduced here. Three restore errors are attributable to this and
nothing else. No public function in the schema references `vault.*`, so the
gap does not affect the Ticket 4 delta.

## 3. Encrypted staging backup

`scripts/ticket4_db_recovery.py backup` — `pg_dump -Fc -Z6
--serializable-deferrable`, read-only, `sslmode=verify-full`, credential passed
through an unnamed `/dev/shm` passfile (no argv, env or on-disk exposure).

| Artifact | Value |
|---|---|
| manifest | `staging-20261203T120212Z-b915e40d4b.json` |
| ciphertext | `staging-20261203T120212Z-b915e40d4b.dump.gpg` |
| ciphertext SHA-256 | `04e91c6792014e59c03fcafabf7fade285102c5b8cffad454a18fd96143dae6f` |
| plaintext SHA-256 | `212c392df5bfe7e2dafda79d3ead2908a1fcc7bcf9e948930ac20fd495610704` |
| size (plaintext / ciphertext) | 1,161,742 B / recorded in manifest |
| recipient | `5A6A47F2C58D8251D640AE197218FDB5A3223BE3` (subkey `669E…6834`) |
| staging snapshot | 91 tables, 193 functions, 35 triggers, ledger 17 |

Readback verified after write, and the stored ciphertext was re-hashed against
the manifest. The plaintext dump never touched persistent disk: it lived in
`/dev/shm` and the rehearsal consumed it from there. **The archive was not
decrypted on the VPS** — no private key exists here — so "the custodian can
decrypt this exact archive" is established by the verified canary channel, not
by a local decrypt of this file.

## 4. Restore fidelity vs staging

`pg_restore --no-owner --no-privileges` (the isolated cluster has no Supabase
service-role ownership; ACL/owner fidelity is not claimed for the rehearsal).

| Measure | Staging | Isolated restore |
|---|---|---|
| public tables | 91 | 91 |
| public functions | 193 | 193 |
| non-internal triggers | 35 | 35 |
| schemas | auth, extensions, graphql, graphql_public, public, realtime, storage, supabase_migrations, vault | identical |
| ledger rows / md5 | 17 / `3391fd558278e502e676f0b98adb4946` | 17 / `3391fd558278e502e676f0b98adb4946` |
| `md5(proname‖args‖prosrc)` over all 193 functions | `57e3cf34e57857c99ee769d69487669f` | `57e3cf34e57857c99ee769d69487669f` |

Every public function body is byte-identical. The only catalog delta is the
absent `supabase_vault` extension described above. An earlier comparison using
`pg_get_functiondef` hash mismatched because deparsing qualifies names per
session `search_path`; the stored-`prosrc` digest above is the reliable check.

## 5. Rehearsal of the 31 pending migrations

Applied in exact inventory order against a clone of the restored database,
`psql --set=ON_ERROR_STOP=1`, stopping at the first error. The ordered digest
was re-verified against the worktree before running.

Two genuine defects were found. Both would have failed on staging.

Current state (2026-12-03, later): the set was re-run after a third fix —
`ticket4_update_document_capture` still selected from the repo-only allocation
table at **runtime**, which no migration check would catch. Digest is now
`b8a75f57cab4c20544f840082a58c9272695e6d228b9d25a2b10ebbc005db522`; the result
is unchanged at 31/31, 91 tables, 237 functions, 17 `ticket4%` triggers,
ledger 17. See `closure-sprint-20261203.md` §2.

### 5.1 `20261202_ticket4_z_caller_permissions.sql` — SQL-body rebuild bug (fixed)

`body := … ' return query ' || rtrim(btrim(f.prosrc), ';') || '; end;'`.

`btrim(text)` strips only spaces, not `\r\n`. The three target SQL functions
store `prosrc` ending in `;\r\n`, so the semicolon survived the `rtrim` and the
generated body became `…;\r\n; end;`. Result:
`syntax error at or near ";"` at LINE 58 (`; end;`), first hit at position 13.

Fix (single expression, no behavioural change otherwise):
`rtrim(regexp_replace(f.prosrc, '[[:space:]]+$', ''), ';')`.

The file hash changed, so the inventory records
`ordered_pending_digest_sha256 = dbd0ac74…f757` with the superseded
`4b0c55d9…005d` and a revision note. No migration was applied to staging.

### 5.2 A pending migration referenced a table that exists in neither design (fixed)

`20261202_ticket4_zzz_document_capture_audit.sql`,
`20261202_ticket4_zzzz_document_actions.sql` and
`20261203_ticket4_select_invoice.sql` referenced
`public.document_match_allocations`. Confirmed by direct read-only query
against staging: **the table does not exist** (0 rows in `pg_class`).

The repo creates it in `20261111_document_match_allocations.sql`, a historical
baseline file that was never applied. Replaying that file also fails, at
`column pol.line_number does not exist`. The reason is not a missing baseline:
`PRODUCTION_REPAIR_20261117.sql` decision D4 records that the deployed product
runs a **different** purchase-order/allocation design — the repo's Ticket 21/22
package was deliberately never applied, and staging exposes
`document_po_line_allocations`, `document_receipt_line_allocations`,
`document_purchase_order_allocations` and a `replace_document_match_allocations`
RPC instead. Replaying the historical files would have overwritten live function
bodies and added a function beside the `purchase_order_line_balances` view.

The defect was therefore in the new delta: it hard-referenced a table that
exists in neither design. Fixed in the migration set, not by replaying history:
the trigger loops now skip absent relations via `to_regclass` and additionally
lock the three deployed allocation tables; a new
`public.ticket4_document_has_allocations(uuid,uuid)` helper checks the repo
table *and* the deployed tables; the two downstream files call it. Covered by
`backend/tests/test_ticket4_allocation_design_compat.py` (6 disposable-
PostgreSQL cases). The rehearsal-only prerequisite fixture is no longer used.

### 5.3 Result

All 31 files applied in order with **no prerequisite** and no further error.

| Measure | Before delta | After 31 files |
|---|---|---|
| public tables | 91 | 91 (no new table) |
| public functions | 193 | 237 (+44) |
| `ticket4%` triggers | 0 | 17 |
| non-internal triggers | 35 | 52 |
| ledger rows | 17 | 17 (unchanged) |

The ledger stays at 17 deliberately: `schema_migrations` rows are written by the
deployment tooling with 14-digit versions, and 24 of the 31 files share the
`20261202` date prefix. The rehearsal does not fabricate ledger versions.

## 6. State and blockers

Completed: canary re-verification, compatible isolated PG17.12 target with
`pgvector 0.8.2`, encrypted staging backup with verified hashes, faithful
restore (bodies byte-identical), full 31-migration rehearsal with no
prerequisite, two migration defects fixed.

Blocked before any staging rollout:

1. **Deployment approval.** Applying the delta to staging remains unauthorised
   here. The earlier schema-drift blocker is resolved inside the delta; see
   `staging-rollout-remediation-20261203.md` for the ordered plan, preconditions,
   expected changes, preservation checks, rollback limits and readback SQL.
2. **`supabase_vault`.** Any rehearsal of vault-dependent behaviour requires the
   real Supabase image, not stock PostgreSQL. The delta and application have no
   `vault` dependency, so this cannot block Ticket 4; it is documented, not
   faked (`backend/tests/test_ticket4_db_recovery_vault.py`).

Not performed: no staging write, no migration applied to staging, no
production access, no backup deletion, no commit/push/merge, no deployment.
The encrypted archive is not restorable without the custodian's private key.
