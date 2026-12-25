# V3 handoff — FreePi 1

## Exact state

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi1` |
| Branch | `feat/v3-frontend-core` |
| Remote | `origin/feat/v3-frontend-core` (published) |
| Frozen V3 ancestor | `95b308338cd16d3fb75e4079a9d5204fc20ebc5e` |
| Batch 4 successor | `71c5781e9a53b27f3f75123cd39c18ee07320663` |
| Batch V3-2 checkpoint | `bbc42b99b86f7a70eed8228c67c13e8937f3330b` (published) |
| Batch V3-2 implementations | `04fa3d2`, `04fe038`, `0bfb0cd`, `cdb1d10`, `68193c8`, `abae516`, `7d81e8a`, `98bb879` |
| Containment commit | `b3240c9dbb32a7c7b0d7146cb84003f07059338a` (published; untracks `.v3-authority`) |
| Latest candidate | `411d3c642b0744e81d537665a2234740d93cda8a` |
| Build identity at `411d3c6` | `WFOLwO-TMH71ZT9IeGijz` (the earlier `wiItfbBfCYJfE0GIpFTEO` is not valid evidence for it) |

Ancestry verified with `git merge-base --is-ancestor`: both the frozen V3 commit
and the Batch 4 successor are ancestors of the published checkpoint.

## Gates

- `npx tsc --noEmit` — 0 errors
- `npx eslint` on every changed source file — 0 errors
- `npm test` — **391/391**, the 298-test inventory intact
- `npm run build` — exit 0, BUILD_ID `WFOLwO-TMH71ZT9IeGijz` at `411d3c6`

## What this batch implemented

1. **Overview / HOME-01** (`04fa3d2`)
   - `src/lib/v3Overview.ts` + 15 tests: six cards in the approved order, exact
     routes, authoritative counts, unavailable receipts card, single-currency
     approved-unpaid, loading/error/unknown states, real zero preserved,
     workspace fence and per-workspace query key.
   - `app/dashboard/page.tsx` renders the model; the F1 date-range and F2
     currency filters now actually scope `useAPSummary`.

2. **Reconciliation summary integration** (`04fa3d2` chain)
   - `src/api/reconciliationRead.ts` for the published read v1 overview.
   - `src/lib/reconciliationOverview.ts` + 11 tests, verified against the
     published fixture.
   - `ReconciliationSummaryCard` on the Overview with an entry link.

3. **Payments** (`68193c8` chain)
   - `src/lib/paymentLifecycle.ts` + 11 tests: seven stages, approval is not
     settlement, the manual-handoff gate and idempotency key.

4. **Settings** (`cdb1d10`)
   - `src/lib/settingsForm.ts` + 9 tests; the organization form confirms a save
     from the stored record instead of the accepted request.

5. **Team** (`68193c8`)
   - `src/lib/teamAccess.ts` + 11 tests; invite flow reports the contract's own
     result.

6. **Integrations and Reports** (`abae516`)
   - `src/lib/integrationsView.ts` + 6 tests; `src/lib/reportsView.ts` + 9 tests.

## Added after `98bb879`

7. **Confidentiality containment** (`b3240c9`) — `.v3-authority/` untracked, moved to
   `/home/developer/invoiai-v3-handoff/authority-extracts/`, narrow ignore rule added,
   incident recorded in `V3_CONFIDENTIALITY_INCIDENT.md`. Historical exposure is NOT
   resolved; the branch was already public at `98bb879`.
8. **Payment submission boundary** (`411d3c6`) — `src/lib/paymentSubmit.ts` +
   10 tests that count outgoing mutations: one mutation per in-flight submission,
   an ambiguous answer blocks any replay (even with a changed state or value date)
   until the instruction list is read back, answers landing after a workspace switch
   are discarded, 4xx is a safe refusal. `PaymentsStitch.tsx` routes its only manual
   status path through the controller.
9. **Helper wiring into the real screens** (`411d3c6`) — `readConnections()` drives
   the Integrations provider cards (providers with no row now render "Not connected");
   `trendBoundary()` gates the Insights trend. `src/lib/screenIntegration.test.ts`
   asserts each helper is imported *and called* by its screen.

## Not done in this session (genuine remaining work)

- Served-build identity check and Playwright browser journeys
- Approved desktop/mobile captures and visual comparison
- Accessibility and responsive measurements

These are verification gates, not implementation gaps. All the source above is
written, typed, linted and unit-verified.

## Exact next executable action

The served-build evidence must always name the build of the source it was made
from. `wiItfbBfCYJfE0GIpFTEO` belongs to source at `abae516`/`98bb879` only and
`WFOLwO-TMH71ZT9IeGijz` belongs to `411d3c6` only. Neither may be quoted for any
later commit: a source change requires a new build.

Any new build gets its own `BUILD_ID` from `next build` and a fresh capture
window; the authenticated acceptance lane is blocked on a staging session, not on
a build (see `V3_INTEGRATION_PLAN.md` §Authenticated acceptance lane).

Note: the host disk is at 99 % (about 1.7 GB free). One build at a time only.

## External holds preserved

D1 receipt atomicity, D5 mounted authenticated acceptance, D7 persistent
uncertainty fail-closed, D9 statement verification and FX. No production
deployment, migration, financial effect or provider cost was incurred.

## Final combined candidate (25 Dec 2026)

`rehearsal/v3-3-final` at `2b161f9`, build `-qEd-p5Fklkg81z-nZcm0`. Local only —
not published, not merged into `main`, no history rewrite. Evidence package for
Kevin: `/home/developer/invoiai-v3-handoff/evidence/freepi1-combined-final/KEVIN_FINAL_DELIVERY.md`.
