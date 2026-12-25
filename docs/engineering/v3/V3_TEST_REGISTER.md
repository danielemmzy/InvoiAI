# V3 test register — FreePi 1

Run with `cd frontend && npm test` (node 22.23.5, `node --test`).

## Inventory

Baseline preserved: the 298-test inventory is unchanged and still runs.

New suites added in Batch V3-2:

| File | Tests | Covers |
| --- | --- | --- |
| `src/lib/v3Overview.test.ts` | 15 | HOME-01 card count and order, authoritative counts, unavailable receipts card, currency grouping, loading/error/unknown states, real zero stays zero, exact navigation, workspace fence, per-workspace query key |
| `src/lib/paymentLifecycle.test.ts` | 11 | seven payment stages, approval is not settlement, instruction outranks approval, paid instruction never claims settlement, recordable handoff states, submission gates, idempotency key, voucher identity |
| `src/lib/reconciliationOverview.test.ts` | 11 | seven buckets in contract order, unavailable is not zero, exact decimal strings, no combined total, per-currency listing, malformed amount dropped, read-only authority, fail-closed payload |
| `src/lib/settingsForm.test.ts` | 9 | field validation, server record read without invention, unsaved-change noise tolerance, readback-confirmed save, unconfirmed and unreadable outcomes |
| `src/lib/teamAccess.test.ts` | 11 | invitation stages, delivery never claimed, unknown not pending, owner not assignable, no self-role change or self-removal, last owner protected, cross-workspace refusal, invitation wording |
| `src/lib/integrationsView.test.ts` | 6 | per-provider reading, connected/disconnected from the active flag, no live provider read, unsupported states named |
| `src/lib/reportsView.test.ts` | 9 | trend needs two points, unreadable series unavailable, per-currency totals, overlapping exposure refused, deterministic ranges, exportable formats |

| `src/lib/paymentRecovery.test.ts` | 20 | the durable submission boundary: rapid duplicates, lost scheduling response, lost cancellation response, two independent ambiguous documents, changed state or value date, reload with an unresolved attempt, corrupted storage, storage unavailable before dispatch, stale/partial/failed readback, wrong cancellation instruction, workspace A→B→A, document/workspace/principal isolation, definitive refusal then correction, pending attempt left by a crashed tab |
| `src/lib/screenIntegration.test.ts` | 11 | each helper is imported **and called** by the screen that owns it; the Payments screen routes through the controller; Integrations never draws an unreported state; Billing states its missing contracts |

Total: **401/401 passing** at `37bf7d4` (391 at `411d3c6`, 370 at `abae516`).

## Additional verification

- `reconciliationOverview` was run against the published fixture
  `backend-reconciliation-read-v1/fixtures/overview.response.json`: all seven
  buckets parse; unavailable buckets render `Unavailable`; amounts stay exact.

## Run at `411d3c6`

- `npx tsc --noEmit` — 0 errors
- `npx eslint` on the changed files — 0 errors
- `npm test` — **391/391**
- `npm run build` — exit 0, BUILD_ID `WFOLwO-TMH71ZT9IeGijz`
- served build: `/login` 200; every authenticated route 307 → `/login` without a session
- Playwright captures of the public auth surface at 1440 / 390 / 320
  (`/home/developer/invoiai-v3-handoff/evidence/visual-411d3c6/`)

## Run at `37bf7d4`

- `npx tsc --noEmit` — 0 errors
- `npx eslint` on the changed files — 0 errors
- `npm test` — **401/401**
- `npm run build` — exit 0, BUILD_ID `xXwVJ489qeb4AFbfhh28H`

## Not yet run

- authenticated browser journeys (need a staging session — see
  `V3_INTEGRATION_PLAN.md` §7)
- approved-board visual comparison of the authenticated screens
- accessibility and responsive measurements on the authenticated surfaces

The 10-test `paymentSubmit.test.ts` suite was superseded by the 20-test
`paymentRecovery.test.ts`; every case it covered is covered there against the
durable ledger (with the deliberate change that an absent key no longer clears an
unresolved attempt).

## Rehearsal (Batch V3-3, local branch `rehearsal/v3-3-integration` @ `1fbd112`)

- 58 test files in the union list, none missing on disk
- `npm test` — **492/492**
- `npx tsc --noEmit` — 0 errors
- `npx eslint .` — 0 errors / 45 warnings
- `npm run build` — exit 0, BUILD_ID `fibSCXHbJjLOcxdVV5MHG`
- authenticated tour against the contained synthetic staging: 15 routes captured at
  1440×900, 4 at 390×844, no horizontal overflow on the mobile screens

## Batch V3-3 corrections at ``a08309a``

- 407/407 unit tests passing (payment recovery receipt regressions, reconciliation
  navigation group regressions)
- Live Payments screen browser regression at build `9k6COPSURAs9EoSq6pZaQ`:
  5 requests on load, **0 requests during a 5 s idle window**, search interaction
  accepted, **0 outgoing mutations**
- Auth layout measured on build `265c1Q3B5vt2Bgbvu-o79` at 1440x900, 390x844 and
  320x700 (see `V3_VISUAL_FIDELITY.md`)
- Rehearsal branch `rehearsal/v3-3-integration` @ `76d1737` (FreePi 2 `4b0855a`,
  FreePi 3 `a018718`): 61 test files, **543/543** passing, tsc 0, eslint 0 errors

## Combined-candidate accounting (25 Dec 2026, `2b161f9`)

Unit (`npm test`): 63 files, **571 tests — 571 passed, 0 failed, 0 skipped,
0 not executed**.

Browser (`tests/e2e`, 36 specs):

| Run | Tests | Passed | Failed | Skipped | Not executed |
| --- | --- | --- | --- | --- | --- |
| before shell-spec alignment | 326 | 311 | 15 | 0 | 0 |
| after alignment (before restoring `/integrations`) | 325 | 324 | 1 | 0 | 0 |
| final at `2b161f9` | 326 | `pw-combined4.log` | | | |

The single failure was `particle1-invitation.spec.ts:329`, a `networkidle` load
flake that passes alone in 21.0 s (`isolated-rerun-networkidle.log`). The 15
earlier failures were stale assertions against the approved grouped navigation.
