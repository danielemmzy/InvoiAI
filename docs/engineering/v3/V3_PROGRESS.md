# V3 progress register — FreePi 1

Batch V3-2. Worktree `/home/developer/invoiai-v3-freepi1`, branch `feat/v3-frontend-core`.

## Baseline identity

| Item | Value |
| --- | --- |
| Frozen V3 ancestor | `95b308338cd16d3fb75e4079a9d5204fc20ebc5e` |
| Verified Batch 4 successor | `71c5781e9a53b27f3f75123cd39c18ee07320663` |
| Batch V3-2 checkpoint (published) | `bbc42b99b86f7a70eed8228c67c13e8937f3330b` |
| Implementation checkpoints | `04fa3d2` · `04fe038` · `0bfb0cd` · `cdb1d10` · `68193c8` · `abae516` · `7d81e8a` · `98bb879` |
| Containment commit | `b3240c9dbb32a7c7b0d7146cb84003f07059338a` |
| Screen-integration commit | `411d3c642b0744e81d537665a2234740d93cda8a` |
| Remote | `origin/feat/v3-frontend-core` |
| Unit inventory | 298 baseline preserved, **391** with the V3-2 suites |
| Regression at `411d3c6` | tsc 0, eslint 0 errors on every changed file, **391/391** |
| Production build | `next build` exit 0 — BUILD_ID `WFOLwO-TMH71ZT9IeGijz` at `411d3c6` |
| Previous build identity | `wiItfbBfCYJfE0GIpFTEO` (source at `abae516`/`98bb879` only — not reusable) |

Ancestry is unchanged: `95b30833…` and `71c5781e…` are ancestors of the tip.

## Confidentiality incident — see `V3_CONFIDENTIALITY_INCIDENT.md`

`.v3-authority/text/` (315 extract files) was committed by `abae516` and pushed
on this branch to a PUBLIC remote. Contained in the tree at `b3240c9`; the blobs
remain in the history of `abae516`/`7d81e8a`/`98bb879`. No history rewrite, force
push or visibility change was performed — Product Owner decision outstanding.

## Family matrix

| Family | Approved boards | Route(s) | Screen component | Helper actually called | States | Functional | Visual |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Overview / HOME-01 | visual p2 (HOME-01), functional p17 | `/dashboard` | `app/dashboard/page.tsx` | `lib/v3Overview.buildOverviewCards`, `lib/reportsView.resolveReportRange`, `ReconciliationSummaryCard` | six-card launchpad, F1 range + F2 currency scope the summary, receipts-required unavailable, per-currency totals | 15 unit + integration guard | capture at `411d3c6` (login surface only; boards need an authenticated session) |
| Grouped shell + Work Queue | visual p13 (AP-02) | shell, `/dashboard/work-queue` | `components/stitch/Sidebar.tsx`, `MobileChrome.tsx`, `WorkQueueStitch.tsx` | `components/stitch/nav.ts` (`navGroupsFor`, `activeHref`, `mobileNavFor`) | grouped desktop + mobile, exact queue row identity | `v3Navigation.test.ts`, `workQueueNavigation.test.ts` | pending authenticated capture |
| Company switching | — | `/workspace` | `components/stitch/workspace/WorkspaceSwitcherStitch.tsx` | `hooks/useWorkspaces` → `useSwitchWorkspace` (cancelQueries + queryClient.clear + full navigation) | membership list, search/filter, loading, error, create entry | unit verified at baseline | pending authenticated capture |
| Payments | visual p14–p16 | `/dashboard/ap/payments` | `components/stitch/payments/PaymentsStitch.tsx` | `lib/paymentLifecycle` + `lib/paymentSubmit.createPaymentSubmitController` | seven stages, approval ≠ settlement, one mutation per submit, ambiguous blocks replay, workspace fence, readback resolution | 11 + **10 new** mutation-counting tests | pending authenticated capture |
| Settings | visual p22–p25 | `/dashboard/settings/**` | `SettingsOrgStitch.tsx`, `SettingsAccountStitch.tsx`, `SettingsTeamStitch.tsx` | `lib/settingsForm.confirmOrganizationSave` | hub, org, access, AP rules, accounting; readback-confirmed save | 9 unit | pending authenticated capture |
| Team | visual p26 | `/dashboard/settings/organization-access` | `components/stitch/team/TeamAccessStitch.tsx` | `lib/teamAccess.invitationCreatedMessage` and the role/removal gates | invitation ≠ membership, owner protection, cross-workspace refusal | 11 unit | pending authenticated capture |
| Billing | visual p27 | `/dashboard/billing` | `app/dashboard/billing/page.tsx` + `BillingStitch.tsx` | `useBilling`/`usePlanCatalog`; `billing:manage` permission gate | plan, status, usage + limit-reached, 403-denied, no-record, error+retry; history / invoices / payment method are stated as contracts that do not exist | integration guard asserts the statement | pending authenticated capture |
| Integrations | visual p28 | `/integrations` | `components/stitch/integrations/IntegrationsStitch.tsx` | `lib/integrationsView.readConnections` (wired this session) | three provider cards, connected / disconnected / not connected, unsupported states named not drawn, no live provider read | 6 unit + integration guard | pending authenticated capture |
| Reports and Insights | visual p29–p31 | `/dashboard/insights`, `/dashboard/ap/aging` | `InsightsStitch.tsx`, `app/dashboard/ap/aging/page.tsx` | `lib/reportsView.trendBoundary` (wired this session) | trend needs ≥2 points, per-currency totals, overlapping exposure refused | 9 unit + integration guard | pending authenticated capture |
| Reconciliation summary | functional p15, backend read v1 | overview + report entry | `components/stitch/ReconciliationSummaryCard.tsx` | `lib/reconciliationOverview.buildReconciliationOverview` | seven non-additive buckets, unavailable states, read-only | 11 unit + fixture verified | not a board |
| Shared auth compatibility | visual p1–p8 | `/(auth)/**` | FreePi 3 owned | — | untouched | served 200 at `411d3c6` | captured 1440 / 390 / 320 at `411d3c6` |
| Regression | — | — | — | — | 298 inventory preserved | 391/391 at `411d3c6` | — |

## Genuine remaining dependencies

- **Confidentiality**: repository visibility decision and history-cleanup authorization (Product Owner).
- **D5 mounted authenticated acceptance**: every authenticated screen capture and journey needs a
  staging session; the production build is verified and served, routes return 307 → `/login`
  without a session, so no authenticated board comparison was possible this session.
- **Visual comparison**: the captures taken here are of the public auth surface only; an image
  review of the authenticated V3 boards is still outstanding.
- D1 receipt atomicity — HOLD, financial.
- D7 persistent uncertainty fail-closed — backend.
- D9 statement verification and FX — backend.
- Billing history, invoices and payment-method visibility — no contract; stated, not drawn.
- Expected credits, refund evidence, supplier statements, durable review persistence — not in
  the published reconciliation read contract; UI keeps them `unavailable`.
- Reconciliation detail screens — FreePi 2.
- Host disk: 1.8 GB free (99 % used); one build at a time only.
