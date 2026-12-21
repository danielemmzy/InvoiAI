# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update at the end of every batch and before any long-running job.

**Last updated:** Batch U (single application shell) code complete and uncommitted on top of Batch T `6a98332`. Gates so far at the working tree: `tsc` 0, `lint` 0 errors / 43 warnings, `node --test` **90/90**. `next build` + browser lanes + commit/publish are the remaining steps before the checkpoint is released.

## Batch U in progress (uncommitted)

- Scope: retire the legacy `components/layout/DashboardLayout` from the rendering path; mount the canonical `StitchShell` once from `app/dashboard/layout.tsx` and `app/integrations/layout.tsx`. 36 owned authenticated routes migrated, 0 remaining.
- New files: `frontend/src/components/stitch/DashboardShell.tsx`, `stitch/ShellWorkspacePicker.tsx`, `frontend/src/app/dashboard/layout.tsx`, `frontend/src/app/integrations/layout.tsx`, `frontend/src/app/stitch.css`, `frontend/tests/e2e/shell-consistency.spec.ts`.
- Register: `docs/engineering/BATCH_U_SHELL_MIGRATION_REGISTER.md` (canonical source pinned `7c10549`).
- Evidence: `visual-evidence/freepi2/batch-u/{before,after}/{desktop,mobile,routes}` captured with `batch-u/capture-routes.mjs`.
- Known trap paid for: the shell must never assume an API envelope shape (`exceptions.data?.page?.total`), because it renders on every route.

## Current state

- Branch `feat/stitch-supplier-procurement-freepi2`, worktree `/tmp/freepi2`, local == origin `e84fb6b`.
- Gates at `e4488f5`: `tsc` 0, `lint` 0 errors / 40 warnings, `node --test` **72/72**, `next build` exit 0 (44 routes).
- Browser lanes at `e4488f5`+: `supplier-modal-focus.spec.ts` 2/2, `po-hub-totals.spec.ts` 2/2, `vendor-credits.spec.ts` 3/3, `hermes-batch-diagnostics.spec.ts` 7/7.
- Fixture functional harness: 14/14 (three consecutive clean runs; one cold-start run after the first `next start` reported 13/14 — timing flake, not reproduced).
- Evidence: 39 supplier/procurement frames + Hermes gates 1–5. Four frames re-measured at this candidate (`add-supplier-modal`, `statement-reconciliation`, `po-receipts-evidence`, `grns-register`), all `dirty=false`, 0 console errors, deltas within noise.

## Closed in Batch T

| Finding | Class | Resolution |
| --- | --- | --- |
| PO hub aggregates stale after a receipt | defect | `src/lib/purchaseOrderQueries.ts` workspace-scoped predicate; goods-receipt and AP workflow mutations invalidate the whole PO family (list, all-pages aggregate, detail, receipts). Never optimistic. Proved red-green: `po-hub-freshness.spec.ts` "receipt recorded on the PO detail page" fails on the old key and passes on the fix. |
| Offset pagination duplication/omission | defect | `src/lib/purchaseOrderPages.ts` — de-duplicate by id, stop on a changed total, bounded page budget, unique vs raw row counts, explicit incomplete reason; whole-workspace coverage requires one unchanged total **and** that many unique POs. |
| Workspace isolation of multi-page loads | defect | React Query `signal` passed into every page request; workspace switch cancels outstanding queries before clearing cache. |
| Read failures reported as OCR failures | defect | Distinct "status unreadable" state with "Retry read"; no re-queue, no parser-exception count, banner no longer asserts an OCR cause. |
| Retry hit the focused healthy document | defect | `retryTargetId` rule: focused document only when it failed, else the first failed document. |
| Partial hand-off replay / lost confirmations / uncertain outcomes | defect | `src/lib/batchHandoff.ts` per-document outcomes (confirmed never replayed, refused re-queued, uncertain held back until an authoritative status readback), applied to the diagnostics surface and the batch console. |
| Exact-pixel identity missing | evidence | `pixelStats` now reports exact-match px / exact-differing px / exact-match %; whole evidence set re-measured. |

## Next executable actions

1. `next build` at the Batch U tree, then the browser lanes (`shell-consistency.spec.ts` plus the Batch S/T lanes) against a fresh `next start`.
2. Commit Batch U, push the source branch, publish the before/after package to the handoff repo.
3. Remaining blockers are external: MD-01/MD-02/MD-03 (design authority), DEP-01 (organisation-wide GRN listing), MV-01 (authorized staging E2E), MV-02.
4. Independent acceptance is Kevin's / the Lead Architect's; FreePi 2 does not self-accept.

## Closed in Batch S (`e4488f5`)

| Finding | Class | Resolution |
| --- | --- | --- |
| Supplier drawer / modal focus | defect | `src/hooks/useFocusTrap.ts`; applied to `DrawerFrame`, `ModalFrame`, statement reconciliation modal (focus in, Tab wrap, Escape, scroll lock, restore to opener). Radix credit dialogs already correct. |
| PO hub totals | defect | `useWorkspacePurchaseOrders()` (bounded all-pages) + `src/lib/purchaseOrderTotals.ts` (per-currency, honest partial-load labels). No cross-currency summing. |
| Ten-PO GRN register scope | dependency | Documented contract gap; already disclosed in UI. No change. |
| Credit dialogs, batch diagnostics | verified | No change; lanes re-run green. |
| FreePi 1 integration | handoff | `docs/engineering/FREEPI2_TO_FREEPI1_HANDOFF.md`, published in the handoff repo. |

## Ownership

- Agent: FreePi 2 — supplier directory/profile, purchase orders, goods receipts, matching/variance, plus the inherited Hermes families (invoice intake, document intelligence/capture, invoice history, mobile intake).
- Shared shell, `DashboardLayout`, Stitch shell pilot, design foundation: **FreePi 1**. Never restyle or add page-level overrides; record shell deltas.
- Foundation adopted at `124283b` — do not re-adopt.

## Registers

- `COMPLETION_REGISTER.md` — 73 objects / 38 titles, alternate generations, Batch S dispositions.
- `HERMES_REGISTER.md` — gates 1–5, 34 frames, contract gaps.
- `MISSING_DESIGN_REGISTER.md` — MD-01..04, DEP-01..07, MV-01..02.

## Next executable actions (in order)

1. **None blocking in owned scope.** Every allocated Stitch object is implemented and measured at one provenance per family.
2. Await external inputs only: MD-01 (mobile 03 reference), MD-02/MD-03 (product decision on alternate generations / PO hub structure), MV-01 (authorized staging E2E).
3. When any of those land: re-measure only the affected frames with `ONLY=<slug,...> node visual-evidence/freepi2/harness/run.mjs`, then publish as in the procedure below.
4. Kevin review feedback: apply to `COMPLETION_REGISTER.md` §Batch S rather than reopening closed audits; fix genuine defects, cite the lane that proves it.

## Reproduce (order matters)

```bash
cd frontend && npx tsc --noEmit && npm run lint && npm test
cd frontend && npx playwright test -c playwright.config.ts tests/e2e/supplier-modal-focus.spec.ts tests/e2e/vendor-credits.spec.ts tests/e2e/hermes-batch-diagnostics.spec.ts
cd frontend && npx playwright test -c playwright.hermes.config.ts   # spawns its own dev server on 3234
cd frontend && rm -rf .next && npm run build
# kill the LISTENING pid on 3100 first: ss -lptn 'sport = :3100'
cd frontend && npx next start -H 127.0.0.1 -p 3100 &
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/functional.mjs
cd /tmp/freepi2 && ONLY=<slugs> node visual-evidence/freepi2/harness/run.mjs   # omit ONLY for the full 39-frame batch
```

Traps already paid for: `next start` cannot serve a stale `.next` (rebuild); kill the listening pid, not the npm wrapper; never `pkill -f "next start"`; capture on a clean tree so `dirty=false` (harness now ignores `visual-evidence/` in the dirty check); Playwright drops clicks before hydration — wait for `networkidle`.

## Publish

```bash
cd /tmp/freepi2 && git push origin feat/stitch-supplier-procurement-freepi2
# copy changed desktop PNGs, comparisons, verification/*, registers into
/tmp/invoiai-frontend-handoff/freepi2-review/ then
cd /tmp/invoiai-frontend-handoff && git commit -am "evidence: ..." && git push origin handoff/stitch-reference-package
```

Images are gitignored in the source repo; the handoff repo is the only published copy of the PNGs.

## Do not repeat

- Do not re-adopt the foundation, re-run the full 39-frame supplier batch without a change that affects it, or re-measure frames whose JSON already records the current commit.
- Do not add page-level overrides for the shared shell.
- Do not create a second implementation of any Hermes screen; extend the existing components.
- Do not declare independent acceptance on Kevin's behalf, and do not treat fixture-backed passes as authenticated backend execution.
