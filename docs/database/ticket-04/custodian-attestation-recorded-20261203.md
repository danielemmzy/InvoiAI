# Ticket 4 — custodian decryption attestation recorded (2026-12-03)

**Status:** custodian attestation confirmed and bound. Recovery gate's last human
item is closed. No migration was applied, no ledger row was added, and staging was
not written to in this task.

## Custodian confirmation (recorded verbatim)

> I personally decrypted staging-20261203T194531Z-073a743009.dump.gpg using my
> existing InvoiAI recovery key in PGPony on my iPhone. I independently checked
> the resulting decrypted archive's SHA-256, which matches:
>
> 40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34
>
> No private key, passphrase or plaintext archive was shared in chat.

This is an explicit human custodian statement, not an inference from the expected
digest. The private key never existed on this VPS, and no plaintext archive was
received here for this check.

## Binding of the attested digest

Verified against the artifacts in
`~/.local/share/invoiai/backups/ticket4/` (directory mode 700, files mode 600):

| Item | Value |
| --- | --- |
| Manifest | `staging-20261203T194531Z-073a743009.json` |
| Manifest SHA-256 | `f0ee6751d0378850b8db2b7b716790bccc4edc1c8c3ea54375e2e37c3af69b4f` |
| Ciphertext | `staging-20261203T194531Z-073a743009.dump.gpg` (234 606 B) |
| Ciphertext SHA-256 | `f3e22ee9630bb76e90825df7c036c02d2f6f2796896bcdd1c43a4aa6d75c3676` |
| Custodian-reported plaintext SHA-256 | `40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34` |
| Strict restore report | `staging-20261203T194531Z-073a743009.restore-attempt-6852754d.json` |
| Restore report SHA-256 | `db2bae8028cad8e8693c0c735c1a84badb8fca477e51071f51b600394ebc599d` |
| Receipt | `staging-20261203T194531Z-073a743009.full-decryption.json` (mode 600) |

`scripts/ticket4_db_recovery.py` was inspected before the receipt was touched.
`record-decryption` binds the reported digest to the on-disk ciphertext, the
manifest and the strict restore report, refuses a digest that differs from
`plaintext_sha256`, refuses to run unless `ciphertext_intact` and
`strict_restore_verified` are both true, and is idempotent when the backup is
already attested.

## What was executed, and what was not rewritten

`record-decryption` was run with the custodian-reported digest:

```sh
.venv/bin/python scripts/ticket4_db_recovery.py record-decryption \
  staging-20261203T194531Z-073a743009.json \
  --custodian-sha256 40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34
```

It exited 0 and returned the **existing** receipt unchanged
(`recorded_at_utc: 2026-12-03T20:32:48.670539+00:00`); the idempotent path means
no new receipt was written and no historical timestamp was replaced.

Provenance note, stated plainly: that receipt file already existed before this
task and its `recorded_at_utc` precedes any custodian confirmation found in the
local Freebuff chat history. It is therefore treated as the receipt **write**
time, not as independent proof of when the custodian decrypted. The authoritative
custodian confirmation is the statement recorded above, dated by this document
(`2026-12-03T21:56:38Z`). Nothing was backdated, and the existing receipt was not
overwritten to manufacture agreement with the confirmation.

## Post-condition: recovery status

`.venv/bin/python scripts/ticket4_db_recovery.py status` reports, for this
manifest:

- `ciphertext_intact: true`
- `archive_checked: true`
- `strict_restore_verified: true`
- `restore_evidence: ["staging-20261203T194531Z-073a743009.restore-attempt-6852754d.json"]`
- `custodian_decryption_attested: **true**`
- `ledger_rows: 29`, `ledger_md5: 87f67666d6e99d708628fe9c824e83ba`

Three full backups and one canary remain listed; no artifact was deleted.

## Plaintext recovery-check dump removed

Two plaintext `PGDMP` copies of this archive existed and both hashed to the
expected `40473b22…dad34` (1 244 445 B):

| Path | Mode before removal |
| --- | --- |
| `/dev/shm/staging-20261203T194531Z-073a743009.dump` | 600 |
| `~/.local/share/invoiai/backups/ticket4/recovery-check/staging-20261203T194531Z-073a743009.dump` | 644 (inside a 700 directory) |

The strict isolated restore was already complete and the digest is now bound, so
the plaintext was no longer needed. Both copies and the now-empty
`recovery-check/` subdirectory were removed; a follow-up scan of `/dev/shm` and
`~/.local/share/invoiai` finds no `*.dump` file and no `PGDMP` payload. The
durable artifacts remain the OpenPGP ciphertext, its manifest, the restore report
and the receipt.

## Staging configuration normalised

`backend/.env.staging.local` previously began with a comment line. Because
`read_dsn()` only parses a per-line `STAGING_DATABASE_URL=` when the first line
contains `=`, it fell back to parsing the whole file as a URI and failed with
`the staging endpoint is not the exact approved staging host`.

The file was rewritten atomically (temp file created `0600`, then `os.replace`)
to the single expected assignment, preserving the credential value verbatim and
mode 600, owned by `developer`. Post-change: one line, `0600`,
`read_dsn()` returns the approved host `db.woobcttpojvnegwnheds.supabase.co` and
user `postgres`. No secret was printed. The file remains git-ignored.

## Live staging verification (read-only)

Through `read_dsn()` + `staging_sql()` with `PGSSLMODE=verify-full` and the pinned
Supabase Root 2021 CA:

| Check | Result |
| --- | --- |
| Connection | `db.woobcttpojvnegwnheds.supabase.co`, database `postgres`, user `postgres` |
| TLS | `ssl = true`, `TLSv1.3`, `TLS_AES_256_GCM_SHA384` |
| Server | PostgreSQL 17.12 (aarch64) |
| Session read-only | `transaction_read_only = on` |
| Ledger rows | **29** (17 original + 12 Ticket 4) |
| Applied prefix | the ordered 12/31 prefix, name-for-name, in order |
| Migration 13 (`ticket4_z_caller_permissions`) | **absent** |
| Migrations 14–31 | **all unapplied** (no name present) |

No duplicate or reordered ledger entry. No DDL, DML or migration was executed.

## Freebuff MCP state

- `.agents/mcp.json` declares exactly two servers: `github`
  (`@modelcontextprotocol/server-github`, `GITHUB_PERSONAL_ACCESS_TOKEN=${GITHUB_TOKEN}`)
  and `postgres-staging` (the pinned wrapper script).
- Repository trust is recorded in `~/.config/manicode/trusted-agent-dirs.json`
  for `/home/developer/InvoiAI/.agents`, and `.agents/skills` are loaded in this
  session, so project `.agents` discovery works.
- `GITHUB_TOKEN` and `GITHUB_PERSONAL_ACCESS_TOKEN` are both present in the
  running Freebuff process environment (values not read into output).
- Both servers were spawned directly exactly as the config declares them and
  completed MCP `initialize` + `tools/list`: DBHub 2.1.0 exposing only the
  read-only `execute_sql` over `verify-full`, and `github-mcp-server` 0.6.2
  exposing its GitHub tool set.
- Despite that, this session's tool list contains no MCP tools, and the Freebuff
  chat log contains no MCP loader line at all. `freebuff doctor` reports no MCP
  status. The `--help` text shows the build loads `.agents` files and `mcp.json`
  through the repository-trust flow (or `--trust-agents` for CI), which is the
  only supported loader path in 0.2.38.

Conclusion: this is not a credential, DSN, wrapper or TLS failure. It is a
Freebuff loader/trust-path issue in the running CLI session; the fix requires
restarting Freebuff so it loads repository `mcp.json` with the trust granted, and
then confirming the tools appear. It cannot be triggered from inside a running
session.

## Not done (unchanged constraints)

- Migration 13 not applied; migrations 14–31 not attempted; ledger still 29.
- No staging write, reset, RLS or ownership change; no production access.
- No password rotation (the earlier staging credential exposure remains an
  outstanding human action) and no commit, push or deploy.
