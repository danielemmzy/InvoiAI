# Batch 1 — targeted correction checkpoint for Kevin

Implementation candidate: **`b8f767e`** (`b8f767e638f0a3345f7415e1748316e8232db179`)
on `feat/design-batch-1-canonical-shell`. This file and the recaptured evidence are
published in a separate commit so the evidence SHA never changes the implementation SHA
the evidence was captured from.

## C1 — approval KPI and chart distribution

**Finding:** four pending approval tasks produced six chart tasks.
**Source:** `frontend/src/components/stitch/WorkQueueStitch.tsx` — `overdueApprovals` counted
`is_urgent`, and the due-today/upcoming buckets counted `due_date` independently, so an
urgent approval that was also due today was counted twice.

**Correction:** new `frontend/src/lib/approvalDueBuckets.ts`. One approval lands in exactly
one bucket — `overdue` / `today` / `upcoming` / `unknown` — decided only by its due date
against the user's local calendar day. `is_urgent` is surfaced as *Urgency* and never
places an approval in a date bucket. A missing or invalid due date is `unknown`, never
overdue. The Overdue Tasks filter and the `Overdue` KPI card use the same classification.

**Regression:** `frontend/src/lib/approvalDueBuckets.test.ts` (8 tests) — four pending
produce four entries; urgent-but-future is upcoming; past/today/future separation;
null, empty, malformed and impossible dates are unknown; timezone boundaries;
`localToday`; empty population; and a 40-row population where every row is counted once.
Plus `tests/e2e/work-queue-stitch.spec.ts` → "pending approvals split into mutually
exclusive due-date buckets" (4 pending → KPIs 4 / 1 / 2 / 1 and chart 1 + 2 + 1 = 4).

## C2 — Open Payables history semantics

**Finding:** the chart plotted `billed − paid` per month and labelled it "USD balance".
**Contract evidence:** `backend/app/services/ap/dashboard_service.py` builds
`payables_by_month` from `document_date` as the per-month **billed** and **paid** total of
invoices dated in that month, converted to the reporting currency. The internal `open`
accumulator used for turnover is **not** returned. There is no historical
outstanding-balance series in this contract.

**Correction:** the card is now titled **"Payables by month"** with a two-series legend
(`Billed`, `Paid · <currency>`), plotting exactly the two authoritative series in the
reporting currency. No balance line is invented; the empty state says what will appear.

**Regression:** covered by the existing Work Queue e2e lane and the recaptured desktop
Invoices frame.

## C3 — mobile Overdue badge rendered the icon name as text

**Finding:** the mobile Overdue badge printed the literal word "overdue".
**Source:** `statusBadge()` returned `{ icon: "overdue" }`; Material Symbols has no such
ligature, so the ligature font rendered the name itself.

**Correction:** the icon is now the valid `error` ligature. The correction is in the one
shared status mapping, so the desktop table badge and the mobile card badge are fixed
together — no page-specific badge component was added.

**Evidence:** `docs/product-audit/visual-evidence/batch-1/wq-invoices-mobile.png`
(recaptured at `b8f767e`) — the badge shows an alert-circle glyph and the label "Overdue",
with the pink status surface, the "Awaiting Approval" stage badge beside it and the
existing accessible text preserved.

## C4 — Work Queue URL-state authority

**Finding:** local tab state could write a stale lane back over a newly requested URL.

**Correction:** `?view=` is now **derived** from the URL — there is no mirrored tab state.
`setTab` pushes (a lane change is real navigation, so back/forward walk the visited lanes);
the debounced `?q=` write uses `replace` (typing is not navigation) and a `lastWrittenQ`
ref prevents the external-adoption effect from racing its own echo. Result: refresh, deep
links, back/forward and same-route links all win over local state, with no update loop.

**Regression:** `tests/e2e/work-queue-stitch.spec.ts` → "the URL stays authoritative across
back, forward and external links" (tab push, back to Exceptions, forward to Approvals,
`history.pushState` + `popstate` with `?q=apex` adopted by the field), plus the retained
"the active tab and search stay in the URL across a refresh" and "deep links select the
tab and seed the search".

## C5 — approvals CLS

**Before:** 0.120 on `?view=approvals`.
**Cause (measured):** the chart + NEXT TO REVIEW row grew 15 px when the review card
filled in after its read resolved, moving everything below it.
**Correction:** `.sk-wq-row` and `.sk-next-card` reserve the settled row height.
**After (same fixtures, 1280 × 900, DPR 1):**

| Route | LCP before → after | CLS before → after | BFF before → after |
|---|---|---|---|
| `?view=invoices` | 600 → 1020 ms* | 0.038 → **0.035** | 9 → 9 |
| `?view=exceptions` | 724 → 228 ms* | 0.069 → **0.041** | 11 → 11 |
| `?view=approvals` | 304 → 616 ms* | 0.120 → **0.099** | 9 → 9 |
| `?view=invoices` (390 × 844) | 336 → 368 ms* | 0.046 → 0.069 | 9 → 9 |

*LCP swings between runs on this machine (shared CPU, cold chunk cache); the measurement
that drove C5 is CLS. INP is still **not measured** — the script's event-entry proxy stays
null on these navigations and no production RUM exists in this environment.

## C6 — screenshot provenance

The earlier manifest recorded `fbfa89d` because the capture ran before the redesign commit
existed. That was an evidence-integrity defect and is corrected:

- implementation candidate built and captured: **`b8f767e638f0a3345f7415e1748316e8232db179`**;
- production build of that exact tree (`npm run build`, exit 0), served by `next start`;
- `docs/product-audit/visual-evidence/batch-1/capture-manifest.json` now carries the real
  `candidateSha` for every one of the 14 captures, with SHA-256 per PNG, route, state,
  viewport, DPR, browser, OS, fonts, theme, locale, timezone and pixel dimensions;
- the 6 principal frames and the 8 supported-state frames were recaptured, not reused.

## C7 — shared-shell dependencies

Shell geometry re-verified against the PDFs and unchanged: rail 230 px `#0e1c36`,
header 64 px, active row `#28467c` with a 3 px `#a8c1ff` edge, page `#f3f6fc`,
header rule `#dde5f2`, 13 destinations. `Workspace analytics` still not implemented
(no approved route or contract). The mobile dock stays at five items pending the
Product Owner decision on `B1-NAV-02`. `B1-DS-01` unchanged: this batch added no new
duplicate tokens.

## C8 — FreePi 2 financial integrity HOLD

The goods-receipt atomicity question is FreePi 2's and the Lead Architect's. FreePi 1 has
not modified any receipt code and grants no combined financial integration acceptance
while the receipt contract is unverified. The HOLD is recorded in
`MISSING_DESIGN_REGISTER.md` and `CONTINUATION.md`.

## Verification receipts at `b8f767e`

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors, 44 warnings |
| `npm test` | **141/141** |
| `npm run build` | exit 0 |
| `npx playwright test` (prod build) | **146/146** |

## Remaining genuine dependencies

| Id | Item | Smallest action to resolve |
|---|---|---|
| B1-NATIVE-01 | Owner-approved native PNG per frame (1140 × 720 @2×, 390 × 844 @2×) | Product Owner exports the approved PNGs |
| B1-NAV-01 | `Workspace analytics` drawn, not approved | approve route + contract |
| B1-NAV-02 | mobile dock 5 vs 4 | Product Owner names the canonical dock |
| B1-TEST-01 | authenticated verification | an authorised non-production staging environment |
| Receipt HOLD | goods-receipt atomicity | Lead Architect verifies the mounted receipt contract |
