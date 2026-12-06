# Ticket 5 — populated synthetic PostgreSQL recovery (2026-12-04)

**Result: PASS for a local populated logical backup and restore, including a failed restore and retry.** This is separate from the [empty staging snapshot rehearsal](restore-verification.md), which was not repeated. The fixture models the relevant record relationships; it is not the InvoiAI/Supabase schema or migration chain.

## What the run verified

- Created a fresh scratch cluster with extracted PostgreSQL **17.12** server/client tools (`17.12-1.pgdg24.04+1`). `psql` verified the fresh data directory, private Unix socket, no TCP listener, bootstrap role, server major, and each database name before fixture writes. The regression supplied conflicting `PGHOST`, `PGHOSTADDR`, `PGPORT`, `PGSERVICE`, user/database and assertion-disabling `PGOPTIONS`; the verifier stripped inherited `PG*` variables and behaviorally confirmed assertions were enabled.
- Backed up `t5_source` using `pg_dump --format=custom` and read the archive TOC with `pg_restore --list`: all seven expected `TABLE DATA` entries were present. The fixture had 17 rows: two organizations, two `auth.users`, two active memberships, three documents, three audit events, two private bucket records, and three object-metadata rows. One document was quarantined; no document binaries were written or backed up.
- Ran `pg_restore --exit-on-error --single-transaction` into `t5_recovery`. A destination-only `CREATE POLICY` event trigger raised after observing **3 documents, 3 audit events and 3 object-metadata rows** inside the restore transaction. A new connection read back the unchanged destination OID, namespaces, public relations, and original fault trigger after rollback. Removed only the injector and retried with the same archive SHA-256 and same destination OID; the retry succeeded and the injector was absent on readback. A subsequent blind replay was refused (`already exists`); row/sequence and role visibility readbacks were unchanged.
- Compared all seven tables' ordered full row values and the audit identity sequence between source and destination, not just row counts. The non-owner `ticket5_authenticated` role saw A's two documents/audits/object references with subject A; B saw only B's one of each. Each saw only their own user, organization and membership; a session without a subject saw none of the six RLS-scoped tables. Restored composite FKs rejected substituting tenant B's document on A's object or tenant B's actor on A's audit event. A rolled-back insert exercised the next audit ID (`4`); after resetting the non-transactional sequence side effect, complete row and sequence readback still matched.
- Stopped the postmaster and checked `pg_ctl status` reported no server, the PID file and socket/lock were absent, and the scratch run directory was removed. An independent check also found no matching running postmaster or run/test directory. No hosted database, storage or Auth service was contacted, and the earlier empty-restore instance was untouched.

## Artifact and readback

| Item | Recorded value |
| --- | --- |
| Custom archive size | 19,294 bytes |
| Archive SHA-256 (before first restore, before retry, after successful retry) | `c94c05c730b64868f7ac9233e45ce7d0ec067578f7967c0fecf888e4f16ab574` |
| Canonical full-row/sequence SHA-256, source and restored | `6c940afa093f7b295c3bfb7ebb3437bd1b0f358dc1278a3fb7d48941bf2a1e2c` |
| Verifier SHA-256 | `a2929b01d986929670c0510e33e7a8227e5f7c955e386b779ca7c423410eb6d6` |
| Test SHA-256 | `7512846a6a8a5ad18057037cd1b568337b6252d4c910379a5682c478d56fc70d` |

The archive digest identifies this run, not a byte-for-byte reproduction target. The archive, cluster and server log were deleted during teardown; only hashes and observations are recorded here.

## Reproduce from repository root

Use an unprivileged user, a private user-owned `TMPDIR` and local PG17 tools. The paths below select the extracted toolchain used for this run; substitute equivalent local paths if needed (omit `--pg-lib` and unset `T5_PG_LIB` if the installation does not need an explicit library path).

```sh
pg="$HOME/.local/share/invoiai/ticket4-recovery/pgtools/usr"
export T5_PG_BIN="$pg/lib/postgresql/17/bin"
export T5_PG_SHARE="$pg/share/postgresql/17"
export T5_PG_LIB="$pg/lib/x86_64-linux-gnu"
.venv/bin/python -B docs/database/ticket-05/verify_populated_recovery.py \
  --scratch "$TMPDIR" --pg-bin "$T5_PG_BIN" --pg-share "$T5_PG_SHARE" --pg-lib "$T5_PG_LIB"
.venv/bin/python -B -m unittest discover -s docs/database/ticket-05 -v
.venv/bin/ruff check --no-cache docs/database/ticket-05
.venv/bin/ruff format --check --no-cache docs/database/ticket-05
```

Tests: **2 passed**, no skips (real PG17 recovery with conflicting inherited environment; missing toolchain fails before files are created). Ruff lint, format, and whitespace checks passed. This standalone local run was not backend-wide or exact-tree CI evidence.

## Limits

This does not establish hosted schema or extension parity, Auth/JWT or API behavior, recovery of object bytes, signed downloads, scanner or OCR enforcement, retention/deletion policy, encrypted/off-host backup custody, physical backup/PITR, or RPO/RTO. The source and destination were distinct databases on one disposable cluster, not a loss-of-host or production recovery rehearsal. Ticket 5 as a whole remains open.
