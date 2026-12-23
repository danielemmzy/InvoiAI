# Shared frontend ownership register

Living document. Update it in the same commit that changes what you own, and do
not edit another agent's row without saying so in the commit message.

Design authority: approved Stitch project `2880789520122948086`.
Contract: `docs/product-audit/WORK_QUEUE_REFERENCE_CONTRACT.md`.

## Owners

| Area | Owner | Files | State |
| --- | --- | --- | --- |
| Shared design system (tokens, shell, primitives, responsive behaviour) | FreePi (this agent) | `frontend/src/app/stitch.css`, `frontend/src/components/stitch/StitchShell.tsx`, `frontend/src/app/globals.css` | candidate, awaiting visual approval |
| Work Queue reference screen | FreePi | `frontend/src/components/stitch/WorkQueueStitch.tsx`, `frontend/src/app/dashboard/work-queue/page.tsx` | published for review at `22151ad`; invoices frame verified in `batch-02` (10.46% differing pixels) |
| Authentication, onboarding, workspace/team, settings, accounting, billing | FreePi | `frontend/src/app/(auth)/**`, `frontend/src/app/dashboard/settings/**`, `frontend/src/app/dashboard/billing/**`, `frontend/src/app/dashboard/vendors/**` etc. per assignment | candidate; settings family (hub, account, organization, team, AP rules, chart of accounts) published, onboarding blocked on design |
| Feature families 01-06 (AP control centre, invoice history, document intelligence, AP exceptions, supplier profile, purchase order detail) | other frontend agent (forward run, integration branch `feat/stitch-frontend-integration`) | family route directories | owned elsewhere; not touched here |
| FreePi 2 feature family | FreePi 2 | their assigned directories | parallel |
| Hermes feature family | Hermes | their assigned directories | parallel |
| Freebuff feature family | Freebuff | their assigned directories | parallel |

## Change protocol

1. **Design-system changes** (tokens, `stitch.css`, `StitchShell`) go through the
   owner. Request with: screen id, measured value, and the anchor it affects.
   Do not fork the shell.
2. **Route ownership** is exclusive. A route's owner controls its page component
   and its module CSS. Cross-route primitives belong to the design system.
3. **Shared state and data hooks** (`src/hooks`, `src/api`, `src/store`) are not
   restyled or rewritten by a screen owner; raise the need instead.
4. **Frozen acceptance candidates** from Campaign III/IV must not be modified
   (AP permission gate, financial MFA step-up, waiver eligibility, matching
   idempotency, BFF refresh-outage handling, reconciliation inbox read-only,
   ERP retry gating, analytics availability controller, AP drawer actions).
5. **Publishing evidence**: each screen family publishes its real screenshots
   plus its comparison material separately, with the exact commit identity and
   the name of the reference frame it was measured against.

## Coordination log

| Date | Change | By |
| --- | --- | --- |
| 2026-12-18 | Stitch token layer, shell, and Work Queue reference screen published for review (`22151ad`). Shell mounted only on `/dashboard/work-queue`; all other routes keep the previous design until approval. | FreePi |
| 2026-12-18 | Contract published (`WORK_QUEUE_REFERENCE_CONTRACT.md`) so parallel agents can read the tokens, shell props and adoption rules before the visual checkpoint clears. | FreePi |
| 2026-12-19 | `batch-02`: frame-to-frame harness (`frontend/tests/visual/`) + measured corrections to the Work Queue invoices frame — differing pixels 28.14% → 10.46%, mean channel diff 7.85 → 5.70. Web fonts moved from `@import` to a `<link>` (the import was dropped in production CSS). Live checkpoint: `FRONTEND_CONTINUATION_CHECKPOINT.md`. | FreePi |
| 2026-12-19 | General Settings family complete: hub (`e109e81`), chart of accounts (`5af15a2`), account / organization / team sections (`5f64339`). `/dashboard/settings/organization` now serves the three frame-backed sections and the comprehensive editor moved unchanged to `/dashboard/settings/organization/advanced`. Evidence batch-05-settings. | FreePi |
| 2026-12-23 | **FreePi 2 corrected Batch 3 successor is ready for Batch 4 integration.** Branch `feat/batch3-procurement-docs-freepi2`, published at `PUBLISHED_SHA` (Final Closure Protocol; app source `779b107`, evidence-bound `88cb6eb4`, on `58bc6ab`; build `Svas7Bpl-PNw3tXnQDqi5`), worktree `/tmp/freepi2-batch3`. Closes the financial-correctness gate (unknown currency ≠ USD, missing/malformed amounts ≠ 0, empty-string marker storage unreadable → zero prepares, unreadable approval decision ≠ Pending) and publishes a build-bound evidence set (`visual-evidence/freepi2/batch3/evidence/`, frames tracked) with the reconciled `screen-matrix.md`, `BATCH3_SUCCESSOR_HANDOFF.md`. Final Closure Protocol: manual-keying currency authority, money formatting (no whitespace→0, no USD default, unusable balances not shown as zero), AP-processing secure preview (expired/invalid/unavailable + retry, image document frame), GBP one-invoice subledger frame; 90/90 bound frames; 211 unit / 219 browser cases. No shared shell, token, provider, permission or API-client file changed. D1/D2/D3/D5/D6/D7/D8/D9 and design gaps G1–G5 remain external and are not claimed. FreePi 1: integrate this successor, not the intermediate `58bc6ab`. | FreePi 2 |
