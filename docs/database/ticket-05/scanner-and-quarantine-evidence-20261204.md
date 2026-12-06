# Ticket 5 — scanner, quarantine, retention and recovery evidence (2026-12-04)

Local, synthetic, disposable verification only. No hosted database, bucket,
Auth service or production system was contacted. Nothing was committed,
deployed or migrated anywhere.

## Acceptance status after this session

| Ticket 5 criterion | State | Evidence |
|---|---|---|
| Files validated by content; oversized and spoofed rejected | PASS (local) | `backend/tests/test_storage_intake_security.py`, `test_ticket5_batch_and_tenant_isolation.py` |
| Private storage, short-lived signed downloads, no public bucket | PASS (local) | `test_storage_intake_security.py::test_signed_downloads_are_short_lived_and_bounded`, `::test_preview_never_signs_quarantined_or_unsafe_storage_references` |
| Malware-positive and policy-failed attachments quarantined, never reach OCR | PASS (local, real daemon) | `test_ticket5_clamd_daemon.py`, `test_ticket5_batch_and_tenant_isolation.py`, `test_storage_intake_security.py` |
| A backup restore is performed and restored records verified | PASS (local) for a populated synthetic cluster; PASS earlier for the empty staging snapshot | `docs/database/ticket-05/populated-recovery-20261204.md`, `restore-verification.md` (not rerun this session) |
| Retention/deletion hooks never delete records needed by an open approval or audit trail | PASS (local, disposable PostgreSQL 17) | `backend/tests/test_ticket5_retention_postgres.py` — 26 passed |

## What was verified in this session

### Real ClamAV daemon (new)

Previously the ClamAV adapter was exercised only against a Unix-socket stub.
This session extracted the Ubuntu `clamav-daemon`, `clamav-base` and
`libclamav12` packages into a private prefix (no root, no install), loaded a
synthetic signature database — EICAR at any offset plus a `TICKET5-SYNTHETIC-
MALWARE-MARKER` signature the built-in policy scanner does not know — and ran
`clamd 1.5.4` on a private Unix socket.

Observed daemon line confirming a genuine engine verdict:

```
instream(local): Ticket5-Synthetic-Marker.UNOFFICIAL FOUND
```

`backend/tests/test_ticket5_clamd_daemon.py` (16 tests, all passing with a live
daemon) proves:

- a clean PDF is reported clean by the real engine;
- a marker the application's built-in scanner cannot detect is reported
  `infected` by the real engine, so the daemon verdict genuinely reaches the
  upload seam;
- `scan_attachment` converts a daemon positive into an application-authored
  reason and never echoes the daemon signature name;
- the client streams bytes only: a filename containing NUL and `zINSTREAM`
  cannot alter the protocol;
- an unavailable socket, a malformed reply (unterminated, wrong preamble,
  trailing frame, engine error, binary garbage), a half-written reply and a
  stalled daemon all fail closed with `ATTACHMENT_SCAN_UNAVAILABLE`
  (`retryable=True`, HTTP 503) — the stalled case is bounded by the scanner's
  own deadline, not by the peer;
- the built-in policy gate still runs before any external verdict, so an
  executable is rejected even if a daemon said "clean";
- with no configured engine outside development the resolver fails closed, and
  the adapter cannot reach a TCP endpoint.

Reproduce with `docs/database/ticket-05/verify_clamd_daemon.sh` (scratch dir,
`T5_WORK=...`). Last run: 2026-12-05T00:35Z, `16 passed` for the daemon module
and `53 passed` for the adjacent scanner/intake modules.

### Quarantine enforcement and tenant scope (new)

`backend/tests/test_ticket5_batch_and_tenant_isolation.py` (8 tests) drives the
real `DocumentUploadService`, the seam shared by the direct, batch and email
routes:

- a four-file batch isolates per-file outcomes: a clean PDF is stored under
  `<org>/`, a malware-positive and a policy-failed PDF are stored under
  `quarantine/<org>/` with status `quarantined` and pipeline stage `failed`, and
  a spoofed executable is rejected before storage without aborting its siblings;
- every stored key belongs to that tenant and every hash equals
  `sha256(content)`;
- a quarantine key is refused for normal document operations (`allow_quarantine
  = False`) and accepted only for quarantine-aware ones;
- tenant B cannot claim tenant A's quarantine key, and the quarantined path
  never contains tenant B's id;
- the email seam (`source_override="email_forward"`) applies the same malware
  and auth-failure quarantine, records both reasons, and leaks no scanner
  provider detail;
- direct and batch uploads produce identical hashes, statuses and stages;
- a batch cannot bypass a missing scanner in production/staging (fail closed,
  nothing stored, nothing created).

### Retention and legal holds (rerun)

`backend/tests/test_ticket5_retention_postgres.py` was rerun against a
disposable PostgreSQL 17 cluster (`INVOIA_TEST_PG_BIN` pointing at the extracted
PG17 toolchain, private Unix socket, no TCP, hostile `PG*` environment stripped
by the fixture): **26 passed**. This covers deletion blocked by an open approval
workflow and by audit references, storage-object guards, and tenant separation of
retention effects.

### Timestamp serialization (INV-F06, corrected)

Both intake/sync paths that wrote the SQL literal `now()` into a `timestamptz`
column now write timezone-aware ISO-8601 values.
`backend/tests/test_ticket5_timestamp_serialization.py` (7 tests) asserts the
bill-sync claim payload, the bill-sync success payload, the document archive
payload and the email-intake helper all carry parseable, timezone-aware values,
and that no affected module contains a quoted SQL clock literal in a value
position.

## Combined verification

```
129 passed, 5 skipped   (10 modules: clamd stub, clamd daemon matrix,
                         batch/tenant isolation, storage recovery, retention
                         PostgreSQL, timestamp serialization, intake security,
                         storage offload, email intake, org-context contract)
```

The 5 skips are the real-daemon cases in a run without
`INVOIA_TEST_CLAMD_SOCKET`; they pass when the daemon is present (verified in the
script run above). Targeted Ruff: clean.

## Still open for Ticket 5

1. **Hosted object-store backup/restore.** The existing recovery evidence covers
   a populated synthetic PostgreSQL cluster and synthetic storage byte doubles,
   not a real Supabase Storage backup and restore. This needs environment
   authorization and remains a hosted gate.
2. **A maintained production signature database.** The local daemon ran with a
   synthetic signature set. Production must run `freshclam` against a real
   mirror; that is a deployment/runbook item, not a code change.
3. **Populated recovery rerun.** `populated-recovery-20261204.md` was reviewed,
   not independently rerun in this session.
4. **Email intake end-to-end through the inbound webhook.** Persistence and
   idempotency against the hosted staging webhook remain Ticket 16 work.

No Ticket 5 criterion is claimed complete on mocked or local evidence alone
where a hosted gate applies; the hosted object-store restore is the remaining
gate.
