# Batch 1 — procurement family: ten-board fixture gallery

**Evidence class: FIXTURE.** Every frame below was rendered by the real
application components at 1440×900 from a deterministic BFF answer set
(`fixtures.mjs`) through the browser network layer. No backend was written to,
no production authentication was bypassed and no route was changed for the lane.
It is **not** authenticated runtime evidence — that lane needs the backend
owner's readiness confirmation (see §5).

| Field | Value |
| --- | --- |
| Source SHA | `0cd09855d997b4788746a3fca4937dd0f8b931d9` (`feat/v3-frontend-workflows`) |
| Frontend build | `EKDSCHcGPButvGS2lFMHr` |
| Capture lane | `capture.mjs` (Playwright, 1440×900 / 390×844 / 320×720, DPR 1, reduced motion) |
| Scorer | `score.py --all-viewports` (desktop vs the desktop panel, `-m390` vs the mobile panel) |
| Scores | `scores.json` |
| Captures | `captures/PR-*[.png|-m390.png|-m320.png]` + `captures/manifest.json` (git-ignored) |
| Side-by-sides | `comparisons/PR-*-side-by-side.png` (git-ignored) |
| Reference | `authority-extracts/` (desktop 1440×900 + mobile 390×844, PDF sha256 `1feb7a49…`) — see `REFERENCE_MANIFEST.md` |

## 1. Canonical contract adopted

Recovered from the shared handoff (FreePi 1 `5d97cb4`, contract
`contracts/canonical-component-contract-v3.md`) and adopted verbatim:

- `frontend/src/styles/v3-tokens.css`, `v3-components.css`, `v3-shell.css`
- `frontend/src/components/v3/*` (PageHeader, Button/ButtonLink, StatusBadge,
  SummaryCard, DataTable, Controls, Fields, Dialog/Drawer, States)
- `frontend/src/components/stitch/{Sidebar,TopBar,Breadcrumbs,GlobalSearch,StitchShell,nav,breadcrumbs,MobileChrome,WorkQueueStitch}`
- `frontend/src/app/stitch.css` (now aliases the canonical tokens)

The competing `BoardKit` primitives were **replaced**, not forked:

- `BoardKit.tsx` is now a thin composition over `@/components/v3`
  (`PageHeader`, `Button`, `ButtonLink`, `SummaryCard`, `DataTable`,
  `StatusBadge`, `LoadingState`, `ErrorState`, `EmptyState`) — no local button,
  field, badge, card or table.
- The supplier directory (PR-01), purchase order hub (PR-06) and goods receipt
  register (PR-08) were migrated off the legacy Stitch chrome onto the same
  composition; the two local `SummaryCard` implementations in the directory
  path were deleted.
- `procurement-boards.css` is the only family stylesheet. Every value is
  `var(--v3-*)`, every selector is scoped under `.sp-board`, and it carries only
  the procurement measurements the shared primitives do not own.

## 2. Per-board result (FIXTURE, 1440×900)

Scores compare the live frame against the approved panel (normalised to
1440×900). `content-exact` excludes near-white background so the shared page
colour cannot inflate it. Data is fixture data, not the mock's copy, so the
scores measure composition, not text identity.

| Board | Approved title | Route | Approved panel | Desktop exact | Content exact | Normalised | Mobile exact |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PR-01 | Supplier directory | `/dashboard/vendors` | p23 upper | 84.69 % | 62.05 % | 92.71 % | 56.90 % |
| PR-02 | Create supplier | `/dashboard/vendors/new` | p23 lower | 85.49 % | 56.61 % | 91.22 % | 69.31 % |
| PR-03 | Supplier profile | `/dashboard/vendors/ven-101` | p24 upper | 87.93 % | 61.23 % | 91.31 % | 64.96 % |
| PR-04 | Edit supplier / status | `/dashboard/vendors/ven-101/edit` | p24 lower | 89.38 % | 64.06 % | 91.30 % | 69.48 % |
| PR-06 | Purchase order hub | `/dashboard/purchase-orders` | p26 lower | 74.89 % | 47.42 % | 91.61 % | 54.49 % |
| PR-07 | Create or edit purchase order | `/dashboard/purchase-orders/new` | p27 upper | 84.87 % | 56.85 % | 90.21 % | 69.08 % |
| PR-07D | Purchase order detail | `/dashboard/purchase-orders/po-100` | p27 lower | 88.49 % | 60.31 % | 90.38 % | 64.40 % |
| PR-08 | Goods receipt register | `/dashboard/purchase-orders?view=receipts` | p28 upper | 77.72 % | 47.89 % | 90.94 % | 51.37 % |
| PR-09 | Record goods receipt | `/dashboard/purchase-orders/po-100/receipts/new` | p28 lower | 85.08 % | 54.04 % | 89.10 % | 64.89 % |
| PR-10 | Receipt evidence and details | `/dashboard/purchase-orders/po-100?evidence=grn-01` | p29 upper | 88.50 % | 61.55 % | 90.57 % | 71.14 % |


Before this round the same lane measured (same panels):
PR-01 37.8 %, PR-03 78.2 %, PR-07 46.5 %, PR-08 34.7 %, PR-10 81.4 %.

### Every owned board has an approved panel

The previous record (49-code manifest, "PR-02, PR-04, PR-06, PR-07D and PR-09 have no
panel") was **wrong**. Each Premium V3 page prints two boards (upper and lower); the old
mapping only read the upper one. All ten owned boards have an approved desktop frame and an
approved mobile frame — see `REFERENCE_MANIFEST.md` for the verified printed codes, titles,
page numbers and positions. No board is reported as "no panel" any more.

## 3. Corrections applied this round

1. Canonical shell adopted; the legacy `.dash-body` gutter no longer doubles the
   `.sk-canvas` padding inside a procurement board.
2. Page title ink lands on y 105 (was 129 on the form boards): 34/42 title,
   16/24 subtitle, 9px head rhythm.
3. Record cards rebuilt on the canonical `SummaryCard`: 96px tall, 110px row
   pitch, 30px icon tile, 16px title, record line under it; figure cards
   (PR-01/PR-08) 124px with a 48px tile, 30px coloured figure and the rule.
4. Tables rebuilt on the canonical `DataTable`: 42px `#e8edf6` head band, 56px
   row cards on an 8px gap, `Open ›` pill.
5. Action bar pinned 11px above the 900 frame bottom so its 48px buttons land on
   y 831–878 like the panels.
6. Local `SummaryCard` duplicates deleted from the directory path.

## 4. Remaining known deltas

| # | Delta | Owner |
| --- | --- | --- |
| 1 | Page-title token is 30/38 in `v3-tokens.css`; the procurement panels measure 34/42. Applied as a family override — token request filed at `contracts/freepi2-batch1-token-request-20261226.md` | FreePi 1 |
| 2 | Panel controls are 46px; `--v3-control-h` is 40px. Family override on `.sp-board` | FreePi 1 |
| 3 | Rail/breadcrumb wording and the shell header are FreePi 1's `StitchShell`; the panels' `Procurement / …` trail differs from the live shell on sub-routes | FreePi 1 |
| 4 | Fixture data ≠ the mock's copy (counts, row set), so text-level pixel equality is bounded | n/a |
| 5 | No approved panel exists for PR-02 / PR-04 / PR-06 / PR-07D / PR-09 | Kevin / Product Owner |

## 5. Runtime lane (blocked, not skipped)

`POST /api/bff/auth/login` answers 503 on the shared runtime, so authenticated
capture could not run. Per the batch order the work continued on the fixture
lane. When the backend owner confirms readiness the same `capture.mjs` shape can
be pointed at an authenticated session without changing a route, and without
duplicating any synthetic supplier, PO or receipt mutation.

## 6. Gates

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 70 pre-existing warnings |
| `npm test` | **425 / 425** (421 preserved + 4 acceptedUnits cases) |
| `npm run build` | exit 0, build `EKDSCHcGPButvGS2lFMHr` |
