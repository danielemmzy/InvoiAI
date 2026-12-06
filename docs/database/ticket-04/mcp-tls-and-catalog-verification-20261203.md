# Ticket 4 — MCP TLS hardening and staging catalog reconciliation (2026-12-03)

Read-only verification of the reconnected MCP servers after the Freebuff account switch.
No DDL/DML, no migration, no permission change, no password rotation, no staging reset.
No credentials, DSN, password or token value appears in this document or in any committed file.

## 1. Final MCP configuration

| Entry | Transport | Credential source | Notes |
| --- | --- | --- | --- |
| `github` | stdio, `npx -y @modelcontextprotocol/server-github` | `${GITHUB_TOKEN}` from the Freebuff process environment | 26 tools; token never written to JSON |
| `postgres-staging` | stdio, `bash .agents/scripts/postgres-staging-mcp.sh` | `STAGING_DATABASE_URL` read at runtime from `backend/.env.staging.local` (mode 600) | DBHub 2.1.0, `execute_sql` only, `readonly = true`, `max_rows = 100` |

Exactly one GitHub entry and one database entry exist; no second database entry and no
Supabase management/OAuth connector was reintroduced. `.agents/mcp.json` and
`.agents/dbhub.toml` contain no DSN, password, or token.

Supporting files:

- `.agents/dbhub.toml` — single source `staging`, DSN `${STAGING_DATABASE_URL}`, read-only tool.
- `.agents/scripts/postgres-staging-mcp.sh` — loads the env file, fails closed, forces TLS.
- `.agents/certs/prod-ca-2021.crt` — Supabase Root 2021 CA (public certificate, not a secret).

## 2. TLS result — PASS (verify-full)

The staging endpoint does **not** chain to a public CA: its chain is
`db.woobcttpojvnegwnheds.supabase.co` → `Supabase Intermediate 2021 CA` → `Supabase Root 2021 CA`,
and the root is self-signed. Against the system trust store, verification fails with
`self-signed certificate in certificate chain` (OpenSSL code 19), so a plain
`sslmode=verify-full` without a CA file would not work.

Resolution: the root CA was downloaded from Supabase's published certificate location

`https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt`

and independently confirmed to be byte-identical to the root the staging server itself presents:

| Check | Value |
| --- | --- |
| Subject / issuer | `CN=Supabase Root 2021 CA, O=Supabase Inc` (self-signed) |
| Validity | 2021-04-28 → 2031-04-26 |
| SHA-256 fingerprint | `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA` |
| Server-presented root fingerprint | same value (byte-identical) |
| Leaf SAN | `DNS:db.woobcttpojvnegwnheds.supabase.co` only |

The wrapper pins that fingerprint, refuses to start if the file is missing or does not match,
rejects any `sslmode`/`sslrootcert` supplied through the environment file, and appends
`sslmode=verify-full&sslrootcert=.agents/certs/prod-ca-2021.crt` itself. DBHub maps
`verify-full` to `rejectUnauthorized: true` with Node's default `checkServerIdentity`,
so both chain trust and hostname matching are enforced.

Verification evidence:

- Connection succeeds through the real wrapper with `verify-full`, so trust + hostname passed.
- `pg_stat_ssl` for the session: `ssl = true`, `TLSv1.3`, `TLS_AES_256_GCM_SHA384`.
- Negative, trust: DBHub with the system CA and `verify-full` aborts with
  `SELF_SIGNED_CERT_IN_CHAIN` / "Failed to connect"; no plaintext fallback.
- Negative, hostname: `openssl s_client ... -verify_hostname wrong-host.example.com`
  returns code 62, `hostname mismatch`.
- Negative, pin: wrapper exits 1 when the CA file does not match the pinned fingerprint.
- Negative, fail-closed: missing env file, non-staging DSN (production ref), and an env
  file attempting `sslmode=require` each exit 1 with a diagnostic.

## 3. The 91 vs 99 discrepancy — resolved: views, not schema drift

The two numbers come from different catalog APIs:

| Method | Result |
| --- | --- |
| `pg_tables` / `pg_class ... relkind in ('r','p')` — base tables | **91** |
| `information_schema.tables where table_schema='public'` — includes `VIEW` rows | **99** |
| `information_schema.tables` split | `BASE TABLE` 91, `VIEW` 8 |

`information_schema.tables` reports views as rows, so the earlier ad-hoc probe counted
91 tables + 8 public views. There is no eight-table difference, no partition set, and no
unexpected table. `relkind` distribution in `public`: `r` 91, `v` 8, `i` 444. There are no
materialized views and no partitioned parents.

The 8 views: `api_auth_email_verifications`, `approval_queue`, `duplicate_pairs`,
`monthly_spend_trend`, `org_analytics_summary`, `pending_approvals`,
`purchase_order_line_balances`, `vendor_spend_summary`. The pre-correction baseline recorded
7 views; the 8th is `api_auth_email_verifications`, added by the Ticket 4 caller-permission
work (`backend/migrations/20261202_ticket4_z_caller_permissions.sql`, re-issued by
`backend/migrations/20261203_email_otp_hardening.sql`).

Unexpected-table audit: all 91 tables are owned by `postgres` (matches the recorded owner
fingerprint), none matches `ticket4%`, `test%`, `tmp%`, `backup%`, `%_old` or `%_copy`, and
none appears in an unaccounted migration. `accounting_dimensions` and
`accounting_tax_code_mappings` are legacy source-catalog objects
(`20261011_accounting_tax_code_mappings.sql` is in the manifest), not new staging objects.

The correct counting method for this project remains the committed one:
`backend/tests/sql/ticket4_rollout_catalog.sql` — `relkind in ('r','p')`.

## 4. Current staging catalog (read-only)

| Metric | Value |
| --- | --- |
| Public base tables | 91 |
| Tables with RLS enabled / disabled | 91 / 0 |
| Public policies / tables with policies | 64 / 46 |
| Public views | 8 |
| Public indexes | 444 |
| Public functions (`prokind='f'`) | 210 |
| Public foreign keys | 164 |
| Enabled `ticket4%` triggers | 2 |
| Ledger rows (`supabase_migrations.schema_migrations`) | 29 |
| Latest migration | `20261203185533_ticket4_y_document_caller` |

This matches the recorded `staging-rollout-resume-20261203` checkpoint (91 tables, 210
functions, 29 ledger rows) and the original 17-row ledger prefix plus the 12 applied Ticket 4
payloads. No schema change occurred between the previous evidence and this check.

Connection identity: host `db.woobcttpojvnegwnheds.supabase.co`, PostgreSQL 17.12,
`current_setting('transaction_read_only') = on`, database `postgres`, user `postgres`.

## 5. MCP results

- `postgres-staging`: initializes over stdio (DBHub 2.1.0, protocol `2024-11-05`), exposes only
  `execute_sql`, and every query in this document ran read-only through it under `verify-full`.
- `github`: initializes (`github-mcp-server 0.6.2`, 26 tools). The token authenticates as
  `danielemmzy` (`GET /user` → 200, type `User`, fine-grained token). Note: this package build
  exposes no `get_me` tool, so identity was confirmed with the same token against the GitHub
  REST API rather than through the MCP tool list.

## 6. Outstanding human action

Freebuff's own MCP loader could not be exercised from inside this session: the CLI has no
`mcp` subcommand, `freebuff doctor` does not report MCP servers, and the running process
started before `.agents/mcp.json` was written, so its tool list does not include these
servers. **Restart/reload Freebuff, then confirm `github` and `postgres-staging` appear.**
Until then the servers are verified individually but not through the restarted loader.

Also still outstanding from the earlier credential exposure: rotate the staging `postgres`
password (not performed here by instruction) and update `backend/.env.staging.local`; the
wrapper reads the new value with no further change.
