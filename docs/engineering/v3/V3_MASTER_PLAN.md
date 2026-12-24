# InvoiAI V3 backend campaign

Authority: Product Owner initialization instruction, 2026-12-24. This is the first V3 backend implementation session, not a takeover. The complete historical Final Closure/Rotating Backend Execution Protocol and PDF text are unavailable; do not claim that unseen sections were read. This written instruction authorizes independent backend implementation and local verification, not deployment or hosted migrations.

## Baseline and architecture

Published backend release `release/rc-20261206` at `be57016018faab8b47f8b088525e8de148a4311e`, selected from the publication record in docs/engineering/RELEASE_SOURCE_PLAN.md and FINAL_APPROVAL_PACKAGE.md, fetched and connectivity-checked. Preserve its AP matching, credit application, money parsing, permission, audit, financial-version and worker fences. No replacement ledger or financial engine. Preview-only branch fix/preview-upload-usage-service is separate; do not import its contained OCR/runtime machinery blindly.

## Ordered packages

1. V3-01 shared canonical case/evidence contracts, immutable input snapshots, supplier/PO identity, Decimal/currency safeguards, deterministic fixtures and version binding.
2. V3-02 supplier advances: evidence-backed application tracking, multi-invoice allocation, already-netted refusal, transactional concurrency/idempotency and audit.
3. V3-03 expected credits/refunds: distinguish expectation, issued credit, application, requested refund and confirmed refund. Reuse vendor-credit machinery; never equate a credit with cash.
4. V3-04 delivery versus invoice: consume existing PO/receipt/matching evidence; retain uncertain, rejected, partial and over-receipt states and authorized resolution fences.
5. V3-05 statements/month-end: per-currency reconciliation and missing evidence/discrepancies, no implied ledger closing or silent netting.
6. V3-06 read-only QuickBooks evidence adapter using existing integration/token/tenant infrastructure; no POST/PUT/DELETE accounting action. No provider traffic without separately authorized configuration.
7. V3-07 AI evidence intelligence: evidence-linked recommendations, deterministic validation, human decision, no paid calls here.
8. V3-08 integrated tenant/security/concurrency/performance/regression verification, frontend contracts, review and honest closure.

Execute dependency-ready vertical slices with RED/GREEN evidence. Publish contract limitations early. Missing PDF-specific rules block their dependent behaviors, not pure typed foundations. Durable mutations need real PostgreSQL rollback, race, RLS, version, idempotency and audit tests before acceptance. No in-memory store may be passed off as durable completion.

## Safeguards

Missing is not zero. Preserve source evidence and original amounts/currencies; no implicit FX. Names are not supplier identity. Expected credits/refunds do not reduce authoritative payable. Already-netted amounts cannot be subtracted twice. AI never approves, changes bank details, moves funds or writes back accounting entries. D1, D7, D5, D9 holds remain; their precise historical definitions must be recovered before touching their gated surfaces. No production deployment, hosted migration, live financial effect, paid service, subagent, broad audit restart or destructive ambiguous cleanup.

## Acceptance

Current verified independent slices: immutable typed contract, read-only evidence preview, internal bounded QuickBooks GET adapter and internal AI citation gate. None establishes durable cases, financial source authority, allocation/refund/closing workflows or hosted acceptance. See V3_PROGRESS.md for partial package status; do not treat these foundations as completion of the master campaign.

Use existing FastAPI → service → repository boundaries and membership permissions. Focused tests first; changed-file Ruff, migration manifest parity for SQL changes, affected regression cohort and final integrated suite. Separate local, disposable SQL, hosted, CI and provider acceptance. Update all affected continuation registers at each milestone. No commit/push requested.
