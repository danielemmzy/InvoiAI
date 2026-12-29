# Batch 3 closure — full Playwright cohort receipt

Triage run used to enumerate the remaining browser-spec failure groups after the
interrupted session. It is the only full-cohort run at this source state.

| | |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1/frontend` |
| Branch | `rehearsal/v3-3-final` |
| Source HEAD at run | `c3ec130` |
| Served build | `BUILD_ID WRKEo7J3o13A8h0J408ZG`, served at `http://127.0.0.1:3100` (next start, one shell) |
| Spec files | 40 |
| Cases | **362** |
| Passed | **362** |
| Failed | **0** |
| Skipped | **0** |
| Duration | 12.4 min, `--workers=1 --trace=off --reporter=line` |
| Exit code | 0 |

Raw log: `playwright-cohort-triage.log` (this folder).

## Failure groups

The five groups the interrupted session was closing are all green at `c3ec130`:

1. `batch3-auth-workspace-journey.spec.ts` — step-up return to the exact protected
   screen. The 403 `MFA_STEP_UP_REQUIRED` refusal is now spent on the first answer, so the
   return screen is the real one. Committed as `c3ec130`.
2. `ap-action-permissions` / `approvals-authority` — resolved at `9552374`.
3. `upload-to-approval` / `hermes-capture` / `intake-review` / `mobile-shell` /
   `procurement-mobile-composition` — resolved at `9552374`.
4. `cross-route-journey` / `shell-consistency` (REP-01 child destination) — resolved at
   `9552374`.
5. One-shell and mobile-measurement assertions read mid-hydration — resolved at `3cfa92e`.

No failure list remains to carry forward: `test-results/` is empty after the run
(`screenshot`/`trace` are `only-on-failure`).

## What was not weakened

No skip, no deleted assertion, no relaxed authorization, financial, replay or tenant
assertion. The only test-side change since `9552374` is `c3ec130`, which narrows one
fixture refusal from "every GET is refused" to "the first GET is refused" and moves the
`unroute` after the URL assertion.

## Integration confirmation (step 2)

Every accepted successor is an ancestor of this branch's HEAD, and no later commit reverted
its owned corrections:

| Source | SHA | Present |
| --- | --- | --- |
| FreePi 2 Batch 2 successor | `9e66ed1` / base `5634128` | ancestor |
| FreePi 2 Batch 3 predecessor | `58bc6ab` | ancestor |
| FreePi 2 Batch 3 implementation | `779b107` | ancestor |
| FreePi 2 Batch 3 evidence-bound | `88cb6eb` | ancestor |
| FreePi 2 Batch 3 published remote | `f4b646f` | ancestor |
| FreePi 2 Batch 3 Final Closure | `b2ce29b` | ancestor |
| FreePi 3 Batch 3 implementation | `73cfc56` | ancestor |
| FreePi 3 Batch 3 checkpoint | `bec4fe8` | ancestor |

Spot-checked in the working tree: `currencyOrNull`/`moneyIn` (`src/lib/financialValues.ts`),
`decision_unreadable` (`src/lib/approvalHistory.ts` + the AP-processing `Decision not readable`
render), `poCompletenessLabel` (`src/lib/purchaseOrderTotals.ts`). The lanes that pin them
(`po-hub-totals`, `po-hub-freshness`, `po-receipt-integrity`, `po-receipt-replay`,
`supplier-credits-mobile`, `supplier-modal-focus`, `upload-to-approval`, `document-preview`,
`sri-boards`, `particle1-auth`, `particle1-invitation`, `particle1-onboarding`,
`particle1-completion-recovery`) are inside the 362/362 above.

## Final cohort — frozen combined build (step 3)

| | |
| --- | --- |
| Source HEAD | `c3ec130` (no source change since) |
| Frozen build | `BUILD_ID WIfsoOCn1rx8YFfLf6Hx0`, `rm -rf .next && npm run build` |
| Served | one `next start -H 127.0.0.1 -p 3100` over that build (build id verified in the rendered HTML) |
| Cases | **362** |
| Passed | **362** |
| Failed | **0** |
| Skipped | **0** |
| Duration | 13.1 min, `--workers=1 --trace=off` |
| Exit code | 0 |
| Retained failures | none — `test-results/` is empty |

Raw log: `playwright-cohort-frozen-build.log`.

Gates at the same build: `npx tsc --noEmit` clean · `npm run lint` 0 errors /
58 pre-existing warnings · `npm test` **652/652** · `npm run build` exit 0.
