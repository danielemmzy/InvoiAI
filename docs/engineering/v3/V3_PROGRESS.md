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
| Payment recovery correction | `ba3d274` (durable attempt ledger) |
| Final closure candidate | `37bf7d489870f96893008ed9d4c3a06d12f0936b` |
| Remote | `origin/feat/v3-frontend-core` |
| Unit inventory | 298 baseline preserved, **407** with the V3-2 suites, the recovery corrections and the receipt/nav regressions |
| Regression at `37bf7d4` | tsc 0, eslint 0 errors on every changed file, **401/401** |
| Production build | `next build` exit 0 — BUILD_ID `xXwVJ489qeb4AFbfhh28H` at `37bf7d4` |
| Superseded build identities | `wiItfbBfCYJfE0GIpFTEO` (source `abae516`/`98bb879`), `WFOLwO-TMH71ZT9IeGijz` (source `411d3c6`) — neither is evidence for later source |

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
| Payments | visual p14–p16 | `/dashboard/ap/payments` | `components/stitch/payments/PaymentsStitch.tsx` | `lib/paymentLifecycle`, `lib/paymentSubmit.createPaymentSubmitController`, `lib/paymentAttemptStore` (durable ledger) | seven stages, approval ≠ settlement, one mutation per submit, attempt persisted before dispatch, survives reload and workspace switch, multiple ambiguous documents kept apart, only 400/403/404/422 definitive, absence never clears, read-only recovery | 11 + **20** mutation-counting recovery tests | pending authenticated capture |
| Settings | visual p22–p25 | `/dashboard/settings/**` | `SettingsOrgStitch.tsx`, `SettingsAccountStitch.tsx`, `SettingsTeamStitch.tsx` | `lib/settingsForm.confirmOrganizationSave` | hub, org, access, AP rules, accounting; readback-confirmed save | 9 unit | pending authenticated capture |
| Team | visual p26 | `/dashboard/settings/organization-access` | `components/stitch/team/TeamAccessStitch.tsx` | `lib/teamAccess.invitationCreatedMessage` and the role/removal gates | invitation ≠ membership, owner protection, cross-workspace refusal | 11 unit | pending authenticated capture |
| Billing | visual p27 | `/dashboard/billing` | `app/dashboard/billing/page.tsx` + `BillingStitch.tsx` | `useBilling`/`usePlanCatalog`; `billing:manage` permission gate | plan, status, usage + limit-reached, 403-denied, no-record, error+retry; history / invoices / payment method are stated as contracts that do not exist | integration guard asserts the statement | pending authenticated capture |
| Integrations | visual p28 | `/integrations` | `components/stitch/integrations/IntegrationsStitch.tsx` | `lib/integrationsView.readConnections` (wired this session) | three provider cards, connected / disconnected / not connected, unsupported states named not drawn, no live provider read | 6 unit + integration guard | pending authenticated capture |
| Reports and Insights | visual p29–p31 | `/dashboard/insights`, `/dashboard/ap/aging` | `InsightsStitch.tsx`, `app/dashboard/ap/aging/page.tsx` | `lib/reportsView.trendBoundary` (wired this session) | trend needs ≥2 points, per-currency totals, overlapping exposure refused | 9 unit + integration guard | pending authenticated capture |
| Reconciliation summary | functional p15, backend read v1 | overview + report entry | `components/stitch/ReconciliationSummaryCard.tsx` | `lib/reconciliationOverview.buildReconciliationOverview` | seven non-additive buckets, unavailable states, read-only | 11 unit + fixture verified | not a board |
| Shared auth compatibility | visual p1–p8 | `/(auth)/**` | FreePi 3 owned | — | untouched | served 200 at `411d3c6` | captured 1440 / 390 / 320 at `411d3c6` |
| Regression | — | — | — | — | 298 inventory preserved | 391/391 at `411d3c6` | — |

## This closure session (Batch V3-2 final)

- **Durable payment attempt ledger** (`ba3d274`): `lib/paymentAttemptStore.ts`
  persists attempts scoped to principal + workspace + document + operation (and
  the exact instruction id for a cancellation) before dispatch, validates every
  read and fails closed when the store is unreadable or unwritable. The
  controller keeps several unresolved documents independently, retains the
  uncertainty across reload and across workspace A→B→A, and only resolves an
  attempt on the exact key (or the exact instruction showing `cancelled`) from a
  fresh, complete readback. Absence is never proof. 20 new regressions.
- **App store workspace epoch** (`ba3d274`): a monotonic counter that makes a
  late answer from another workspace detectable.
- **Heading-wrap correction** (`37bf7d4`): the auth split widens to 7/5 above
  1280px so the approved headings no longer break mid-phrase; sign in, sign up
  and onboarding move together.
- **Batch V3-3 integration plan** (`37bf7d4`) in `V3_INTEGRATION_PLAN.md`.
- **Corrected build-identity text** in `V3_HANDOFF.md`; the old BUILD_ID is no
  longer quoted as evidence for later source.

## Batch V3-3 rehearsal (local, not published)

| Item | Value |
| --- | --- |
| Rehearsal branch | `rehearsal/v3-3-integration` (local only) |
| Rehearsal commit | `1fbd112` |
| Merged successors | FreePi 3 `4900955e…`, FreePi 2 `1d7af8e1…` |
| Union test files / result | 58 files, **492/492** passing |
| Type-check / lint | tsc 0, eslint 0 errors / 45 warnings |
| Build | exit 0 — `fibSCXHbJjLOcxdVV5MHG` |
| Authenticated run | **executable** against the contained synthetic staging (loopback, tenant A/B) |
| Detail | `V3_REHEARSAL_REPORT.md` |

The D5 lane is no longer blocked on authentication: the synthetic tenant sign-in
through the real BFF with TOTP succeed ed (`POST /auth/login` 200 →
`/auth/mfa/challenge` 200 → `/auth/mfa/verify` 200 → `/dashboard`, heading
"Workspace overview"). 20 desktop and 4 mobile captures were taken; mobile has
no horizontal overflow on the four critical screens.

Remaining for the reconciliation family: the preview API process is the 22
December build and does not have the read contract v1 route (`e94c802`). That is
a process restart on a newer backend build, not a source change.

## Visual fidelity amendment (25 Dec 2026)

- Canonical tokens now carry the approved board values (page `#F5F8FD`, navy
  `#0E1C36`, action blue `#234EDC`, teal `#087C6A`, amber `#915608`, rose
  `#B4233D`, violet `#6F49C8`, border `#D9E2F0`) and the board geometry
  constants. Source `a08309a`, build `265c1Q3B5vt2Bgbvu-o79`.
- Shared auth layout: the white form surface takes the larger share (brand 5/12,
  form 7/12 from 1280px), form column 600px, primary action 48px. Mobile hides
  the desktop brand narrative: the form starts at y=585 on 390x844 and y=749 on
  320x700, with no horizontal overflow.
- Payment/navigation corrections from this campaign are preserved: render loop
  broken (0 requests during 5s idle on the live Payments screen, 0 mutations),
  identity-bound read receipts, Reconciliation nav group.
- Detail, measurements and the honest limits of the pass:
  `V3_VISUAL_FIDELITY.md`.

## Shared auth layout closed (25 Dec 2026) — `eaa173d`

All six discrepancies in FreePi 3's shared-layout request are closed and
measured (form column 600px, DM Sans headings, top-anchored form, clipped disc
removed, one brand casing, compact 68px mobile header). The mobile form now
starts at y=212 on 390x844 and y=140 on 320x700 — both inside the first
viewport. Build `YsqyIytRwLYnWGN3S0f1a`. Details and remaining limits:
`V3_VISUAL_FIDELITY.md` §5.

Containment note: `.visual-ref/*.png` (9 files) were added on FreePi 3's branch
by `0e2c994`; none are tracked on `feat/v3-frontend-core`.

## Backend integration target (25 Dec 2026)

- Backend frozen implementation `5fa15d7af616c1281e38da48bed68820cf98b881` on
  `feat/v3-supplier-reconciliation`; contained runtime `http://127.0.0.1:8897`
  verified reachable (OpenAPI lists `/api/v2/ap/reconciliation/overview`,
  `/sources/validate`, `/sources/{kind}/{id}` and `/preview`).
- Candidate correction `1edfe41` (built as `_PWDv3GRkqGotQboIAO10`): each
  instruction-list read receipt is now pinned to the workspace and epoch it was
  fetched under, and a receipt whose origin workspace differs from the live one
  is reported unreadable so it cannot resolve a payment attempt.
- **Authenticated smoke against 8897 did not complete**: with the frontend BFF
  pointed at `BACKEND_API_URL=http://127.0.0.1:8897`, sign-in succeeded but the
  session did not persist (`401 GET /workspaces`, redirect to
  `/login?reason=session-expired`). The 8897 runtime needs the matching BFF
  session secret and its own synthetic tenant credentials before journeys can
  run; the tenant secrets on file belong to the 8812 runtime.
- Not run in this pass: the combined journey matrix, the board-by-board
  comparisons for the signed-in screens, and the full union suite on a merged
  candidate.

## 8897 runtime access resolved (25 Dec 2026)

Authenticated flow against backend `5fa15d7` on `http://127.0.0.1:8897` now
works end to end through the frontend BFF:

- `POST /auth/login` 200 → `/mfa?step_up=1` → `POST /auth/mfa/challenge` 200 →
  `POST /auth/mfa/verify` 200 → `/dashboard`
- `GET /workspaces` 200; session survives a full page reload (still
  `/dashboard` after `reload`)
- the earlier `401 /workspaces` was a stale-server artefact of the previous
  window, not a secret mismatch: login and MFA with the same synthetic tenant
  credentials succeed directly against 8897.

Authenticated captures at 1440x900 and 390x844 (private):
`/home/developer/invoiai-v3-handoff/evidence/combined-8897/` — Overview
("Workspace overview"), Work Queue, Payments ("Payment Instructions & Manual
Status Handoff"), reconciliation cases.

Observed per-request outcomes against this runtime: `GET /integrations` 500,
`GET /ap/reconciliation/overview` 403 for tenant A (permission), and
`/dashboard/ap/reconciliation/cases` renders a 404 page — FreePi 2's case route
is not in this candidate yet (unmerged successor).

## Genuine remaining dependencies

- **Confidentiality**: repository visibility decision and history-cleanup authorization (Product Owner).
- **D5 mounted authenticated acceptance**: the lane is now executable locally (see the
  rehearsal section above). Still owed: the board-by-board visual comparison and the journeys
  that need a backend at or after `e94c802`.
- **Visual comparison**: the captures taken here are of the public auth surface only; an image
  review of the authenticated V3 boards is still outstanding.
- D1 receipt atomicity — HOLD, financial.
- D7 persistent uncertainty fail-closed — backend.
- D9 statement verification and FX — backend.
- Billing history, invoices and payment-method visibility — no contract; stated, not drawn.
- Expected credits, refund evidence, supplier statements, durable review persistence — not in
  the published reconciliation read contract; UI keeps them `unavailable`.
- Reconciliation detail screens — FreePi 2 (published at `5d2dad1`; not merged here).
- Batch V3-3 integration — prepared in `V3_INTEGRATION_PLAN.md`, not executed: no reviewed
  FreePi 2 / FreePi 3 successor disposition has been received.
- Host disk: 1.8 GB free (99 % used); one build at a time only.

## Combined candidate — `rehearsal/v3-3-final` (25 Dec 2026)

Local-only branch, **not published**: pushing would publish another agent's work
to a public remote while the `.v3-authority/text/` confidentiality decision is
still open. No force push, no history rewrite, no merge into `main`.

| Item | Value |
| --- | --- |
| Candidate source | `b334fb3` (plus the shell correction `0f095ec`) |
| Production build | `fiRbiIwsXnqGGO6bcgizY` |
| Attestation build var | `NEXT_PUBLIC_BACKEND_COMMIT=5fa15d7af616c1281e38da48bed68820cf98b881` |
| Merged successors | FreePi 3 `63caeef`, FreePi 2 `3e7f8e0` |
| Union regression | `npm test` **570/570**, 63 files, none missing, none unlisted |
| Type-check / lint | tsc 0 · eslint 0 errors / 46 warnings |
| Backend | `127.0.0.1:8897`, implementation `5fa15d7`, docs `9bc1b95`, 13 read-contract routes |

### Defects found and fixed in this pass

1. **Unresolved conflict block in `frontend/package.json`** — invalid JSON. Resolved
   to the true union of both test lists (58 ∪ 51 → 63 distinct files).
2. **Leftover conflict markers** in `src/api/reconciliationRead.ts` (staged only).
3. **Mobile bottom navigation marked "Home" current on every route beneath
   `/dashboard`** (`MobileChrome.tsx`) — the bottom nav now resolves the rail
   hierarchy first and marks an item only when it owns the route.

### Stale browser specs aligned with the approved grouped navigation

The 25 December grouped navigation renamed destinations and folded Invoices /
Exceptions / Approvals into Work Queue tabs. Four specs still asserted the old
rail and failed (15 tests). They now assert the current approved destinations;
no product behaviour was changed for them:

| Spec | Old expectation | Now |
| --- | --- | --- |
| `shell-consistency` | Invoices / Exceptions / Approvals / Document Intake / Reports / Integrations | Work Queue · Overview · AP insights · Settings hub; `/integrations` dropped from the rail list (it is no longer a destination) |
| `shell-consistency` | bottom nav 5 items, none current on a supplier route | 4 items, and none current (the mobile fix above) |
| `cross-route-journey` | link "Purchase Orders & Receipts", "Document Intake", "Approvals", "Reports", "Settings", "Integrations" | Purchase Orders · Documents · Work Queue · AP insights · Settings hub; `/integrations` reached directly to keep the layout-boundary assertion |
| `workspace-isolation`, `po-hub-freshness` | link "Purchase Orders & Receipts" | "Purchase Orders" |
| `cross-route-journey` | the document workbench claims no destination | it resolves to Overview |

### Verified in this pass

- Authenticated campaign (tenant A, real TOTP): 14 desktop + 4 mobile captures,
  all 200, 0 px horizontal overflow, 0 page errors, session survives reload.
- Reconciliation family renders — FreePi 2's cases, statements and close routes
  are in the candidate (they 404'd in the previous rehearsal).
- Scoped-totals attestation fails closed for an obsolete or missing commit and
  enables only `5fa15d7`; the deployed read is 403 for both synthetic tenants and
  the screens withhold money honestly rather than showing a number.
- Genuine similarity scores exist for 8 owned screens but the scorer detects the
  same band on every board page, so they do not discriminate between screens.

### Still open

- Kevin's independent verdict (read-only acceptance authority).
- Confidentiality decision and history cleanup — Product Owner.
- Reconciliation money could not be positively exercised (permission on this runtime).
- `GET /integrations` 500 and `/billing/subscription` 403 are backend/permission,
  surfaced correctly as error and denied states.

## Final closure — 25 Dec 2026 (after Kevin's 15:24 WAT review)

| Item | Value |
| --- | --- |
| Source SHA | `2b161f9` |
| Build | `-qEd-p5Fklkg81z-nZcm0` |
| Unit union | **571 / 571**, 63 files |
| Merged successors | FreePi 3 `f2daf2d`, FreePi 2 `3e7f8e0` |
| Browser cohort | 326 tests — see `V3_TEST_REGISTER.md` for the exact accounting |

- Payment-origin guard verified against the real modules: the origin is captured
  before the request is issued and retained with the answer; missing, stale,
  foreign-workspace, foreign-principal, wrong-document and A→B→A (epoch) evidence
  are all refused, and only an exact current origin resolves a durable attempt.
  No gap remained in the current source.
- The `/integrations` shell assertion was restored as its own case after the
  grouped-navigation alignment, so the cohort is 326 tests again.
- Still owed: per-board hand-authored visual crops; positive authorized
  reconciliation results (owner-approved backend repair); FreePi 2's resumed
  successors; the confidentiality decision.
