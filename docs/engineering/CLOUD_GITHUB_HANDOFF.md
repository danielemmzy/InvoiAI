# InvoiAI cloud implementation handoff

**Freeze point:** 2026-11-30. Current HEAD is 23d74e9, “fix(db): keep Supabase clients on HTTP/1.1 to stop GOAWAY 503s”, with two existing commits ahead of the configured checkpoint remote. This handoff does not claim all tickets are complete or CI is passing.

## Git and CI

- Repository remote: origin, GitHub repository InvoiAI; default branch: main.
- Branch at inspection: perf/n-plusone-elimination. The requested handoff branch is feat/backend-implementation-cloud.
- Workflow: .github/workflows/backend-ci.yml. It triggers for pushes to main and feature/** and pull requests targeting main. The feat/** branch prefix is not a push trigger, though PR checks target main.
- Backend job: Ubuntu 24.04, Python 3.13.9 from backend/.python-version, pip requirements, migration manifest parity, Ruff, pytest with coverage.
- Frontend job: Node 24, npm ci, lint, type-check, production build. It does not run npm test.
- Docker image jobs depend on corresponding test jobs. No deploy workflow was found.
- Migration parity reads the manifest and, when STAGING_DATABASE_URL is set, compares ledger version/name; it does not apply migrations.
- Historical GitHub PR #8 (feature/github-actions to main) had backend check failures and frontend checks passing in runs dated 2026-07-21; backend Docker was skipped. These results are historical, not a current CI result. No separate written CI investigation was located; the workflow and PR record were inspected.

## Implementation freeze

Ticket 15 was the last ticket marked complete. Tickets 4, 5, 8, 10, and 16 have partial implementation and evidence but remain in progress. Ticket 1 Sage work is deferred; Ticket 2 is complete for Xero and QuickBooks Online, with Sage criteria deferred. Tickets 13–14 are frontend-only and deferred. Conditional Tickets 40–44 remain outside core scope. See IMPLEMENTATION_CONTINUATION.md for the full map.

Recent local test processes had ended. A disposable PostgreSQL restore service remained on 127.0.0.1:55433 under Docker Desktop process com.docker.backend.exe. Prior notes identify the intended container/database as invoiai-ticket5-restore / invoiai_restore, but live Docker inspection was unavailable. Do not remove it until Docker responds and identity plus non-production contents are confirmed. The last process check found no application service on ports 8000 or 3000. Local artifacts are excluded from this commit.

## Database safety and migration caveat

Source Supabase project lyjvctomtlqqqivjjrzc is strictly read-only. Staging project woobcttpojvnegwnheds is the only hosted project for live verification. Staging REST authentication was confirmed. A real PostgreSQL 17 backup/restore of an empty staging snapshot was recorded; the table sets matched (128 across public/auth/storage) and eight extensions matched. Organization, auth user, document, and audit row counts were zero. This does not verify populated-data recovery or retention.

The source/staging migration ledger was observed with only two entries although the live schema reflected additional migration effects. The repository chain contained 30 migrations at this freeze point. Generated schema-only snapshots under backend/baselines/ are investigation artifacts and excluded. Historical migrations were not rewritten and no customer data was copied. A clean full replay/parity claim is not established; resolve this only in a disposable environment, never by experimenting on source.

## Handoff boundaries

- Backend implementation remains BACKEND/API ONLY. By explicit product-owner authorization on 2026-12-02, independent frontend work may proceed on `feat/frontend-mobile-workqueue` while the backend agent continues. Keep changes in the isolated frontend worktree and reconcile API contracts before integration. This authorization does not change ticket status: Tickets 13–14 remain deferred and 40–44 remain conditional.
- Sage-specific provider work remains deferred and must not block Xero, QuickBooks Online, or unrelated work.
- Tickets 40–44 remain conditional and outside the core implementation backlog.
- No production migration, deployment, or source database write is authorized.
- Never commit credentials, environment files, dumps/backups, synthetic data, logs, generated archives, or .scratch ticket artifacts.

## First cloud-agent actions

1. Read AGENT_CONTINUATION_GUIDE.md and IMPLEMENTATION_CONTINUATION.md.
2. Check the PR branch's live Actions results. The workflow currently does not run on feat/** pushes; PR checks still target main.
3. Continue independent remaining criteria for Tickets 4, 5, 8, 10, and 16; reassess dependencies afterward.
4. Before any live DB test, verify the runtime loaded the staging env file and the project ref is woobcttpojvnegwnheds without printing key values.
5. Inspect the disposable restore DB before cleanup. Update ticket evidence/status only after real test results.
