# Ticket 4 — AC7 local verification and staging preflight

December 4, 2026. **AC7 FAIL: exact authorized SQL does not match the deployed schema. No AC7 migration was submitted.** This is a pre-application stop, not an apply failure or a partially committed rollout. The completed 31-migration package and separately approved bootstrap remediation were not changed or replayed.

## Local verification

- Final full backend run on the integrated AC7 changes: **2,097 passed, 1 skipped, 0 failures, 0 errors** (150.794 seconds). The skip is `test_live_staging_ticket4_api.py::test_staging_document_api_storage_download_search_export_and_isolation`. The JUnit result is the final rerun, not the earlier 2,096-pass run.
- Fresh focused rerun: **70 passed**. It covers the actual SQL on disposable PostgreSQL, including audited mutation rollback, idempotency, scoped references and a separate worker connection that cannot claim before commit. The tests below use the deployed column shape rather than the original over-permissive fixture.
- Fresh frontend rerun: **17 existing tests + 5 AP tests passed**. `tsc --noEmit --incremental false` passed. No manifest or lockfile change.

## Staging target, payloads, and cutoff

Direct PostgreSQL 17.12 reached project `woobcttpojvnegwnheds` with hostname-verified TLS, database and session role `postgres`, and the required schema CREATE and ledger INSERT permissions. `backend/.env.staging.local` contained only `STAGING_DATABASE_URL`. No production credentials, `.env.vps`, MCP writes, or alternative connections were used.

| Exact local payload | SHA-256 | Apply / new ledger entry |
| --- | --- | --- |
| `20261204_ticket4_ac7_00_dispatch.sql` | `763624ac02ed619b716ff0eef092475296945c346c7138461beb3eddf8c05bcf` | Not attempted; coupled preflight failed. None. |
| `20261204_ticket4_ac7_10_human_workflows.sql` | `824223a0916c869cf1448d1370aa1588d932299bfbf9c9497bf02a441b736ec9` | Failed compatibility preflight; not submitted. None. |
| `20261204_ticket4_ac7_20_exception_workflows.sql` | `2616f9949c40221148d6ffb1f1531dd3b6d4d38d3c03e62438adfb3d2a364309` | Not attempted; coupled preflight failed. None. |

Staging `public.documents` has `ap_processed_by uuid` but no `processed_by`. The exact human-workflows file assigns `processed_by=p_actor_id` in `ticket4_approve_ap_coding` and `ticket4_submit_ap_approval`. The original disposable schema inherited an extra `processed_by` column, masking the defect. PL/pgSQL installation can succeed without reaching those UPDATE statements, so installation or ledger readback alone would not have detected it.

Independent local reproduction using the unchanged migration and the live column shape: **2 failures, both PostgreSQL 42703** (`column "processed_by" of relation "documents" does not exist`). A scratch-only candidate wrote the actual `ap_processed_by` during coding approval and preserved that processor on submission, which already records its separate initiator in the workflow and audit. Both reproduction tests passed with that candidate. This is limited proof of the column correction, not approval of a revised migration or proof of the entire hosted stack. The three authorized files remain unchanged.

After the hosted SQL fixtures were rolled back, an independent native readback confirmed the original **49 ledger entries exactly**, latest **`20261203231655 / ticket4_select_invoice`**, identical preflight catalog metadata and protected counts, and no new AC7 functions. No staged migration, service deployment, or Git publication occurred.

## Hosted workflow and acceptance status

| Workflow | Hosted result |
| --- | --- |
| Submit document for approval | Not run. Exact SQL proven incompatible on the deployed column shape. |
| Approve invoice coding with human authorization and MFA | Not run. Same SQL incompatibility; no genuine fresh-MFA staging session supplied. |
| Resolve and waive eligible exceptions | Not run. The coupled dispatch/recheck migrations were not installed; no genuine elevated staging session supplied. |
| AP reset and dispatch | Not run. Outbox and private claim migrations were not installed and no configured staging scheduler/controlled sink was supplied. |

Two independent rollback-only hosted SQL checks passed against the existing staging installation: symmetric tenant document/storage-metadata isolation, search and membership revocation; and active-admin AAL1 denial by the fresh-financial caller guard. Cleanup readbacks found zero fixture users, workspaces, memberships, documents, and Storage metadata. These checks used PostgreSQL role/claim contexts, not genuine Auth tokens or physical Storage objects. They do not prove hosted HTTP, fresh MFA success, or worker side effects.

- AC2 BLOCKED: caller-role permissions and AAL1 denial observed in SQL; real Auth/API activation and revoked-session behavior remain unverified here.
- AC3 BLOCKED: symmetric database row and Storage metadata isolation passed; real HTTP export/download, physical Storage, and background cases remain unverified.
- AC4 BLOCKED: local post-commit claim proof only for the new path; no hosted scheduler, queue, and controlled sink proof.
- AC6 BLOCKED: foreign/missing rows remain invisible in the SQL probes, but hosted HTTP denial-shape equality and leakage checks remain unverified.
- AC7 FAIL: known staged schema incompatibility and zero successful hosted AC7 workflows. AC1/AC5/AC8 historical results for the already completed database package are unchanged; these are not evidence of an installed AC7 suffix.

**Next gate:** revise and review the exact human-workflows payload and use a live-shaped disposable fixture for the ordered three-file rehearsal. Preserve the processor/submitter distinction and do not add a duplicate `processed_by` column. Obtain approval for the revised bytes, then run the native staging sequence with per-file readback. Hosted acceptance also needs a staging API that serves these routes, controlled callers with real MFA, and an isolated scheduler/queue/sink; apply alone cannot close AC7.
