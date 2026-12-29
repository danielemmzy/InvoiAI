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
| 2026-12-23 | **FreePi 2 corrected Batch 3 successor is ready for Batch 4 integration.** Branch `feat/batch3-procurement-docs-freepi2`, published at `1ae6543` (implementation `ef45d1d4` on `58bc6ab`; build `JAQ7AFR93fBEnOh93tqj8`), worktree `/tmp/freepi2-batch3`. Closes the financial-correctness gate (unknown currency ≠ USD, missing/malformed amounts ≠ 0, empty-string marker storage unreadable → zero prepares, unreadable approval decision ≠ Pending) and publishes a build-bound evidence set (`visual-evidence/freepi2/batch3/evidence/`, frames tracked) with the reconciled `screen-matrix.md`, `BATCH3_SUCCESSOR_HANDOFF.md`. No shared shell, token, provider, permission or API-client file changed. D1/D2/D3/D5/D6/D7/D8/D9 and design gaps G1–G5 remain external and are not claimed. FreePi 1: integrate this successor, not the intermediate `58bc6ab`. | FreePi 2 |
| 2026-12-23 | **Batch 4 closure (FreePi 1).** Integrated FreePi 2's final corrected successor (`1524384` on `58bc6ab` + evidence-runner fixes `56f05b7`) at `17837b5`; the only conflict (`frontend/package.json`) resolved to the union of both engineers' unit suites (42 files, 278 tests). Corrected the B4-VIS-04 `reports-insights` frame geometry to the approved export's own CSS height (test config only) and added the remaining B4-AUTH-01/02 state coverage (`a0c55e3`; the auth corrections from `99d2f65` are preserved). Re-captured all 58 native frame comparisons at the frozen candidate (58/58 bound to `a0c55e3` / build `Rjw2LSGuWVrpKt3RZ5Sgz`, 58/58 comparable, 0 exact identity — differences classified as shared-shell generation, glyph antialiasing, reference-generation conflicts and missing references). No shared token, shell, provider, permission or API-client file changed. Evidence: `docs/product-audit/visual-evidence/batch-04/BATCH_4_FREEPI1_EVIDENCE.md`; next-campaign handoff: `docs/product-audit/BATCH_4_NEXT_CAMPAIGN_HANDOFF.md`. Published: `origin/feat/batch4-freepi1-closure`; evidence commit `892b06e` on implementation `a0c55e3` + test-only `5d745ae`. FreePi 2 published its evidence set on `feat/batch3-procurement-docs-freepi2` head `56bfefc`; its app/test tree is identical to the integrated `56f05b7` (diff empty under `frontend/src`, `frontend/package.json`, `frontend/tests`). Awaiting independent review; production readiness HOLD. | FreePi |
| 2026-12-23 | **Final customer frontend closure pass (FreePi 1).** Integrated Kevin's AP navigation fix `88bba0bc` (merge `fe816e6`), FreePi 2's published successor `71bd03a` / implementation `ef45d1d4` (merge `32d4037`) and FreePi 2's bounded correction successor `779b107` (merge `a3c87fd`; only conflict was the `ap-processing` import block — both `useAPStatus`/`apWorkflowDisplay` and `useDocumentPreview` kept). Closed the remaining auth defects at `31ad262`: verify-email resend recovers a locked/expired context and names the submitted address (no false delivery claim, stale answers discarded), password reset distinguishes a definitive 4xx refusal from an uncertain outcome (terminal card, no blind replay, token stripped), and the MFA code field is full-width 16px on iPhone with MFA enforcement unchanged. Insights top-vendor chip and Aging figures now use the authoritative returned currencies. Re-captured only the three affected frames at `a3c87fd` / build `Ltm6Y4ZTieKwepG-7gU99` (`reports-insights` 44.716, `b3-verify-resend-success` 90.999, `b3-reset-request-failed` 90.219); other 55 receipts unchanged. Gates: tsc clean, eslint 0 errors / 46 pre-existing warnings, unit 284/284, build ok, Playwright 262/262 passed (fixture-backed). Evidence: `docs/product-audit/visual-evidence/batch-04/BATCH_4_FINAL_CLOSURE_ADDENDUM.md`. No shared token/shell change; Hermes untouched. Published: `origin/feat/batch4-freepi1-closure`, implementation `a3c87fd`, evidence commit `2a3bdfd`. Awaiting Kevin's final independent review; production readiness HOLD. | FreePi |
| 2026-12-23 | **Freeze (FreePi 1).** Two bounded final corrections on `95b3083`: (1) verify-email treats the live generic resend answer (`code_sent:false, retry_after_seconds:0`) as accepted — it restores code entry after an expired/locked window without claiming delivery; (2) the mobile supplier credit summary carries the desktop missing-currency count so a known credit beside an unknown-currency credit shows partial coverage. Focused regressions `b4-auth-recovery` + `supplier-credits-mobile` 25/25; gates tsc clean, eslint 0 errors/46 pre-existing warnings, unit 284/284, build `fmIxqyTIlqzyCCeBlKabY`. Branch frozen; no further customer frontend batches. | FreePi |
| 2026-12-23 | **FreePi 2 corrected Batch 3 successor is ready for Batch 4 integration.** Branch `feat/batch3-procurement-docs-freepi2`, published at `f4b646f` (Final Closure Protocol; app source `779b107`, evidence-bound `88cb6eb4`, on `58bc6ab`; build `Svas7Bpl-PNw3tXnQDqi5`), worktree `/tmp/freepi2-batch3`. Closes the financial-correctness gate (unknown currency ≠ USD, missing/malformed amounts ≠ 0, empty-string marker storage unreadable → zero prepares, unreadable approval decision ≠ Pending) and publishes a build-bound evidence set (`visual-evidence/freepi2/batch3/evidence/`, frames tracked) with the reconciled `screen-matrix.md`, `BATCH3_SUCCESSOR_HANDOFF.md`. Final Closure Protocol: manual-keying currency authority, money formatting (no whitespace→0, no USD default, unusable balances not shown as zero), AP-processing secure preview (expired/invalid/unavailable + retry, image document frame), GBP one-invoice subledger frame; 90/90 bound frames; 211 unit / 219 browser cases. No shared shell, token, provider, permission or API-client file changed. D1/D2/D3/D5/D6/D7/D8/D9 and design gaps G1–G5 remain external and are not claimed. FreePi 1: integrate this successor, not the intermediate `58bc6ab`. | FreePi 2 |
