# Agent continuation guide

This guide is for continuing InvoiAI work in a cloud workspace. Backend ticket implementation remains **BACKEND/API ONLY**. By explicit product-owner authorization on 2026-12-02, independent frontend work may proceed on `feat/frontend-mobile-workqueue` while the backend agent continues. Keep frontend changes isolated and coordinate API contracts before integration; this does not change the deferred status of Tickets 13–14 or the conditional status of Tickets 40–44. Product scope comes from docs/PRODUCTION_ROADMAP.md. Use numbered local ticket files under .scratch/invoiai-backend-api/issues/ when available, with durable scope in docs/AP_MVP_TICKET_PROPOSAL.md and docs/engineering/tickets/REVIEW_DRAFT.md. Ticket status is stored in Markdown; there is no GitHub/Linear issue tracker.

## Product and architecture boundaries

- InvoiAI is Accounts Payable finance software. AI extracts, checks, and recommends; authorized humans make financial decisions.
- Do not add payment custody/execution, autonomous financial approval, speculative integrations, or unsupported claims of external validation.
- Preserve organization isolation, role-based access, segregation of duties, auditability, and financial data integrity.
- Source Supabase project lyjvctomtlqqqivjjrzc is read-only. Use staging project woobcttpojvnegwnheds for live development checks. Never copy source customer data.
- Sage-specific Ticket 1–2 acceptance is deferred. It must not block Xero, QuickBooks Online, or unrelated work.
- Frontend implementation may proceed only as the separately authorized frontend workstream; do not modify frontend routes, components, styles, or Stitch assets while implementing backend tickets. Tickets 13–14 remain deferred ticket scope.
- Tickets 40–44 are conditional, not ready for implementation.
- Ticket 31 D12 interim boundary: deterministic payment export groupings only; no persistent batch resource, lifecycle, membership management, or batch history unless D12 Option B is approved. Ticket 44 remains conditional.
- Ticket 39 owns the shared sync history/retry contract; provider tickets consume it without duplicating retry logic.

## Local setup

Backend is FastAPI in backend/, Python 3.13.9 pinned by backend/.python-version, migrations in backend/migrations/, and tests in backend/tests/. Create a virtual environment, install backend/requirements.txt, then run uvicorn app.main:app from backend/. On Windows use py -3.13 -m venv .venv and .venv\Scripts\Activate.ps1; on Linux use python3.13 -m venv .venv and source .venv/bin/activate.

Runtime supports INVOIA_ENV_FILE. To run staging, set it to .env.staging.local from backend/ before launching. Never edit/source the source .env for staging. Inspect backend/app/core/config.py for current required settings. Names used by the service include SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY, SECRET_KEY, OPENAI_API_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, REDIS_URL, AP_EMAIL_WEBHOOK_SECRET, TOKEN_ENCRYPTION_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, QUICKBOOKS_CLIENT_ID, QUICKBOOKS_CLIENT_SECRET, XERO_CLIENT_ID, and XERO_CLIENT_SECRET. These names only: values must never appear in Git, output, tests, or handoff docs. STAGING_DATABASE_URL is used only by optional read-only migration-ledger comparison.

## Database and migrations

- Canonical chain is backend/migrations/. Inspect the target before any migration command.
- scripts/check_migration_parity.py checks the local manifest and optionally performs a read-only comparison against supabase_migrations.schema_migrations using STAGING_DATABASE_URL; it never applies migrations.
- Source project is read-only. Verify the staging project reference woobcttpojvnegwnheds before live tests without printing credentials.
- Never reset, migrate, seed, or run synthetic tests against source. For local PostgreSQL, verify the disposable container/database identity before writes or deletion.
- Prior Ticket 5 verification restored an empty staging snapshot with PG17 and matched table/extension inventories. Populated recovery and retention remain open. A local disposable restore process may remain on port 55433; verify before cleanup.
- Only synthetic staging fixtures are allowed and cleanup must be verified. Do not commit dumps or snapshots; backend/baselines/ is excluded.

## Tests and CI

Backend tests use pytest (asyncio auto, test_*.py). Run focused tests first, then Ruff and broader tests as feasible:

    cd backend
    ruff check .
    pytest tests/path/to/test_file.py -q
    pytest --cov=app --cov-report=term-missing
    cd ..
    python scripts/check_migration_parity.py

GitHub workflow .github/workflows/backend-ci.yml runs Ubuntu 24.04, Python 3.13.9, migration manifest parity, Ruff, pytest coverage, frontend lint/type-check/build on Node 24, and dependent Docker builds. Push trigger branches are main and feature/**; pull requests target main. No deploy workflow was found. Frontend CI does not run npm test. Verify current Actions results; local tests are not CI evidence. PR #8 results are historical.

## Security and evidence discipline

- Never print/commit credentials, keys, database URLs, private env files, tokens, or secret-bearing logs.
- Confirm staging identity before live tests. Keep source read-only.
- Verify tenant scoping in APIs, services, repositories, RLS and background jobs; test cross-tenant denial.
- Audit access-control and financial-authority changes durably and transactionally.
- Do not log raw invoices, secrets, or sensitive webhook bodies.
- Record exact commands, test outcomes, whether the test was local/staging, cleanup outcome, and evidence file. Do not include secret values.
- Update ticket state only to what evidence proves. Isolate blocked criteria and continue independent work.
- Do not create broad audits, specs, or plans; add only evidence required by a ticket.

## Ticket workflow

Read ticket/dependencies and relevant source/tests; check roadmap and decision gates; implement one backend unit; run focused tests and required staging checks; review tenant/security/audit behavior; verify synthetic cleanup; update status/evidence. Do not implement conditional, frontend, or production changes.
