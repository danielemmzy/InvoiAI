# Ticket 4 — corrected AC7 staging rollout

December 4, 2026. All three AC7 migrations are applied and independently verified on staging. Ticket 4 remains open: the hosted database checks are not hosted application acceptance.

## Correction and rehearsal

`20261204_ticket4_ac7_10_human_workflows.sql` now records the human coding approver in `documents.ap_processed_by`, which is the existing processor field read by the segregation-of-duties guard. Submission does not overwrite that field: it records its initiator on the workflow, in history, and in the audit. No compatibility column was added. The other two AC7 payloads are unchanged. The regression fixture removes its inherited `processed_by` column and checks both attribution paths. Before the fix, the regression reached the UPDATE and failed with PostgreSQL 42703; afterward it passed.

A schema-only dump of the verified staging project was restored into a private, socket-only Supabase PostgreSQL 17.12 instance. No hosted rows were copied. The checked catalog matched the source, including extension versions/owners, application functions, grants, RLS policies, foreign keys and triggers. Two synthetic documents inserted before migration retained their prior values and received the default dispatch generation. The exact ordered payloads passed submission, human coding approval, exception resolution and waiver, dispatch, audit and role/RLS checks. A separate service-role connection saw zero claims before enqueue commit, one after commit, and none on a second claim. The disposable cluster was removed. Local success cases for MFA used fixture claim contexts, not Auth sessions.

Full backend: 2,097 passed, one opt-in hosted test skipped. Focused backend: 71 passed, including suppressed-audit rollback, transactional state, permission denials, retry/lease and cross-connection commit tests. Migration manifest parity (76 entries), scoped Ruff and `git diff --check` passed.

The repository scan found legacy `processed_by` writes in prior migration sources and the unused legacy AP workflow-creation method. The staging catalog confirmed textual references in `mutate_approval_workflow_with_audit` and `override_gl_coding_with_audit`. These routines are not used by the four new RPC mutation paths. The downstream final financial-decision and legacy coding paths were not certified by this rollout. No historical migration, deployed legacy function or package payload was changed or replayed.

## Exact payloads and staging readback

Target: `woobcttpojvnegwnheds`, native PostgreSQL using `backend/.env.staging.local:STAGING_DATABASE_URL` and hostname-verified TLS. No production, MCP writes, or application deployment. Each payload and its new ledger entry committed in one transaction.

| Ledger version / migration name | SQL file SHA-256 | Verified (UTC) |
| --- | --- | --- |
| `20261204064828 / ticket4_ac7_00_dispatch` | `763624ac02ed619b716ff0eef092475296945c346c7138461beb3eddf8c05bcf` | 06:49:16 |
| `20261204064920 / ticket4_ac7_10_human_workflows` | `fe94fd4a0b9f0dace088cb5ad1b8f8b34acb432154400e34c3fb4c64dced7a25` | 06:49:23 |
| `20261204064928 / ticket4_ac7_20_exception_workflows` | `2616f9949c40221148d6ffb1f1531dd3b6d4d38d3c03e62438adfb3d2a364309` | 06:49:30 |

The first post-commit verifier attempted to read two absent JSON field names. Independent readback confirmed migration 00 had committed with the exact hash; the readback logic was corrected and the already-applied entry was verified without replay before migration 10 was submitted. No SQL apply reported an error. Readback matched actual function bodies, owner, security mode, search path, allowed executors, enabled triggers, RLS, outbox same-org foreign key and unique active-job index. It confirmed the private plan table cannot be accessed directly by API roles. Final readback found 52 ledger entries with the original 49 unchanged, 93 public tables with RLS enabled, unchanged protected row counts, and unchanged existing indexes, foreign keys, table owners, policies, grants and routines.

## Hosted database versus hosted application

Each staging SQL smoke test used synthetic records in a rolled-back transaction. Independent cleanup readback returned zero fixture users, workspaces, documents, outbox rows and audits on each step. No Storage bytes were written, and no global claim or scheduler ran against staging.

| Workflow | Hosted database result | Hosted application result |
| --- | --- | --- |
| Submit for approval | Role-switched private plan and caller commit passed; workflow and pending step persisted with initiator, audit and original processor preserved within the transaction. | Not run. No verified staging application endpoint or test caller configuration. |
| Approve coding | Active admin with AAL1 denied. Positive path with fresh fixture claims passed only in the disposable clone. | Not run. No genuine fresh-MFA staging session. |
| Resolve and waive | Resolve wrote the decision, audit and recheck request; duplicate resolve rejected. AAL1 waiver denied. Positive waiver passed only in the disposable clone. | Not run. No genuine elevated fresh-MFA staging session. |
| Reset/dispatch | Generation, status history, audit, queued request, retry, tenant isolation and caller-vs-worker grants verified. Independent post-commit claim passed only in the disposable clone. | Not run. No isolated hosted worker/queue/sink configuration. |

Runtime preflight exited 2: the dedicated database config supplies no staging application/Auth client or trusted-worker runtime settings. Do not treat the hosted Supabase project URL as an application endpoint or SQL role contexts as JWTs. Completion requires an existing staging application running the AC7 routes, controlled callers with real MFA, and a fixture-scoped worker/queue/sink. No deployment, commit, push or merge was performed.

| Criterion | Status | Outstanding evidence |
| --- | --- | --- |
| AC2 | BLOCKED | Real Auth/API authorization and session revocation. |
| AC3 | BLOCKED | Real two-tenant HTTP, export, physical Storage download and background isolation. |
| AC4 | BLOCKED | Actual hosted worker/queue/sink, including post-commit execution. |
| AC6 | BLOCKED | Hosted HTTP non-disclosure and equivalent foreign/missing responses; SQL parity is not sufficient. |
| AC7 | BLOCKED | All four workflow groups must pass against the actual hosted application; the prior migration-compatibility failure is resolved. |

Historical results for AC1, AC5 and AC8 are unchanged.
