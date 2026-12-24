# V3 progress register — FreePi 1

Batch V3-2. Worktree `/home/developer/invoiai-v3-freepi1`, branch `feat/v3-frontend-core`.

## Baseline identity

| Item | Value |
| --- | --- |
| Frozen V3 ancestor | `95b308338cd16d3fb75e4079a9d5204fc20ebc5e` |
| Verified Batch 4 successor | `71c5781e9a53b27f3f75123cd39c18ee07320663` |
| Batch V3-2 checkpoint (published) | `bbc42b99b86f7a70eed8228c67c13e8937f3330b` |
| Remote | `origin/feat/v3-frontend-core` |
| Unit inventory | 298 baseline preserved, **370** with the new V3-2 suites |
| Regression at `bbc42b9` | tsc 0, eslint 0 errors / 46 warnings, 298/298 |
| Regression at `abae516` | tsc 0, eslint 0 errors on changed files, **370/370** |
| Production build | `next build` exit 0, BUILD_ID `wiItfbBfCYJfE0GIpFTEO` (47 routes) |

Ancestry verified with `git merge-base --is-ancestor` for both the frozen V3 and the
Batch 4 successor. Both are ancestors of the checkpoint.

## Family matrix

| Family | Approved boards | Routes | States implemented | Source | Functional | Visual |
| --- | --- | --- | --- | --- | --- | --- |
| Overview / HOME-01 | visual p2 (HOME-01), functional p17 | `/dashboard` | six-card launchpad, F1 date range, F2 currency, per-currency single-currency gate | `app/dashboard/page.tsx`, `lib/v3Overview.ts` | unit verified | pending capture window |
| Grouped shell + Work Queue | visual p13 (AP-02) | shell `components/stitch/nav.ts` | grouped desktop + mobile, exact queue identity | `nav.ts`, `WorkQueueStitch.tsx` | 32e1979 unit verified | pending capture window |
| Company switching | — | `/workspace` | membership-scoped switch, stale-response fence | `store/useAppStore.ts` | unit verified | pending capture window |
| Payments | visual p14–p16 | `/dashboard/ap/payments` | seven lifecycle stages, authorization ≠ settlement, manual handoff gate, idempotency | `PaymentsStitch.tsx`, `lib/paymentLifecycle.ts` | 11 unit tests | pending capture window |
| Settings | visual p22–p25 | `/dashboard/settings/**` | hub, org, access, AP rules, accounting; readback-confirmed save | `SettingsOrgStitch.tsx`, `lib/settingsForm.ts` | 9 unit tests | pending capture window |
| Team | visual p26 | `/dashboard/settings/organization-access` | invitations distinguished from membership, role and removal gates | `TeamAccessStitch.tsx`, `lib/teamAccess.ts` | 11 unit tests | pending capture window |
| Billing | visual p27 | `/dashboard/billing` | plan, usage, history | `BillingStitch.tsx` | unit verified | pending capture window |
| Integrations | visual p28 | `/integrations` | connected / disconnected / not connected; no claimed live read | `IntegrationsStitch.tsx`, `lib/integrationsView.ts` | 6 unit tests | pending capture window |
| Reports and Insights | visual p29–p31 | `/dashboard/insights`, `/dashboard/ap/aging` | trend needs two points, per-currency totals, overlapping exposure refused | `InsightsStitch.tsx`, `lib/reportsView.ts` | 9 unit tests | pending capture window |
| Reconciliation summary | functional p15, backend read contract v1 | overview + report entry | seven non-additive buckets, unavailable states, read-only | `lib/reconciliationOverview.ts`, `api/reconciliationRead.ts` | 11 unit tests, verified against the published fixture | not a board; FreePi 2 owns detail screens |
| Shared auth compatibility | visual p1–p8 | `/(auth)/**` | FreePi 3 owned product pages preserved | — | untouched | — |
| Regression | — | — | 298 inventory preserved | — | verified | — |
| Remote publication | — | — | branch published | — | verified | — |

## Genuine remaining dependencies

- D1 receipt atomicity — HOLD, financial.
- D5 mounted authenticated acceptance — needs a staging browser window.
- D7 persistent uncertainty fail-closed — backend.
- D9 statement verification and FX — backend.
- Expected credits, refund evidence, supplier statement sources and durable review
  persistence are not implemented by the published reconciliation read contract; the UI
  keeps them `unavailable`.
- Reconciliation detail screens belong to FreePi 2; only the summary and entry points are
  owned here.
- Browser capture and visual comparison: the production build is verified, the browser capture window is not yet run in this session.
- Disk headroom on the host is ~1.7 GB (99% used): a second concurrent full build should not be started.
