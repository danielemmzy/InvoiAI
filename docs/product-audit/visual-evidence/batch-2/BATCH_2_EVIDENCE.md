# Batch 2 — implementation checkpoint

Implementation candidate: **`13dd255`** (`13dd255eb6bd1ab1df4d4dc0d53c0735d9142f2b`)
on `feat/design-batch-1-canonical-shell`. Evidence is published in a separate commit so
the evidence SHA never changes the implementation SHA the captures came from.

Batch 1 corrections (`b8f767e`) are frozen and unchanged by this batch.

## 1. What shipped

### AP route mapping (Product Owner direction applied)

`/dashboard/ap` hosts two approved views through URL state:

| URL | View | Design |
|---|---|---|
| `/dashboard/ap` (bare) | Invoices register — what the Invoices destination has always opened | Consistent Customer Desktop p7 |
| `/dashboard/ap?view=overview` | AP Overview | p5 |

Aging, Exceptions and Payments remain on their own routes and are linked from the AP
tab strip. No duplicate route, no duplicate API client, no second store.

### New shared component

`frontend/src/components/stitch/PageHeading.tsx` — the one heading composition for
customer pages: uppercase eyebrow (`--sk-accent`, 10px 700, tracked) + Manrope 35px
display title on `--sk-ink-strong`, with an action slot. Built from the existing
`.sk-eyebrow` / `.sk-wq-title` tokens, so it adds no new token.

### AP Overview (`components/stitch/ap/APOverviewStitch.tsx`) — p5

| Element | Source |
|---|---|
| Open payables | `summary.open_amount` in `summary.currency`, captioned `<currency> · reporting currency` |
| Overdue balance | `summary.overdue_amount` |
| Open invoices | `summary.open_invoices` |
| Open vendors | `summary.open_vendors` |
| Payables by month | `payables_by_month` billed + paid (two series — never a fabricated balance) |
| Aging snapshot | `useAPAging()` buckets; `61+ days` = `61_90` + `90_plus` |
| Needs attention | links to the existing overdue-filtered register and `/dashboard/ap/exceptions` |

### Workspace overview (`app/dashboard/page.tsx`) — p17

Replaces the legacy lucide / `PageState` composition. Reports only authoritative counts
(documents needing review, open exceptions, open invoices, pending approvals), the aging
snapshot, the needs-attention links (Work Queue, AP Overview) and the recent-documents
list. Personal workspaces still route to the personal dashboard.

The design's monthly *Invoice intake* chart has **no contract behind it** — the document
summary is a point-in-time count, not a monthly series — so the card renders the
canonical unavailable state naming exactly what is missing. Recorded as `B2-CONTRACT-01`.

### Legacy register

`app/dashboard/ap/page.tsx` moved to `components/stitch/ap/ApInvoiceRegister.tsx` and
still renders unchanged inside the Invoices view: search, filters, sorting, pagination,
export and selection all preserved.

## 2. Not done in this batch

| Item | Status |
|---|---|
| Eyebrow + Manrope heading pass on the Stitch-era AP/Payments/Reports pages (aging, payments, exceptions, insights, reconciliation, history, approvals) | **CORRECTION REQUIRED** — they keep their Stitch-era headers |
| Inner styling of the Invoices register (legacy `dash-*` / lucide / `PageState`) | **CORRECTION REQUIRED** — wrapped, not restyled |
| Remaining inventory entries (payments detail, instruction detail, reconciliation, report variants) | **CORRECTION REQUIRED** — inspected only, no page-level change this batch |
| Exact native pixel comparison | **BLOCKED — PIXEL REFERENCE AUTHORITY** (no owner-approved native PNG) |
| Authenticated verification | **BLOCKED** — no authorised staging |

## 3. Screenshots

`docs/product-audit/visual-evidence/batch-2/captures/` — 13 frames, all captured from
the production build of `13dd255`, DPR 2, locale `en-GB`, timezone `Europe/London`,
theme light, reduced motion, deterministic synthetic fixtures, fonts awaited.
Manifest: `capture-manifest.json` (route, viewport, DPR, overflow, SHA-256 per PNG,
candidate SHA).

| File | Frame |
|---|---|
| `ap-overview-desktop.png` | AP Overview, 1140 × 720 @2× |
| `ap-invoices-desktop.png` | Invoices register, 1140 × 720 @2× |
| `ap-aging-desktop.png` | AP Aging |
| `ap-exceptions-desktop.png` | AP Exceptions |
| `ap-payments-desktop.png` | Payments |
| `ap-insights-desktop.png` | AP Insights |
| `workspace-overview-desktop.png` | Workspace overview |
| `invoice-history-desktop.png` | Invoice history |
| `approvals-desktop.png` | Approvals |
| `ap-overview-mobile.png` | AP Overview, 390 × 844 @2× |
| `ap-aging-mobile.png` | AP Aging, mobile |
| `ap-payments-mobile.png` | Payments, mobile |
| `workspace-overview-mobile.png` | Workspace overview, mobile |

Every frame reports **0 px horizontal overflow**. These are structural
design-conformance captures; they are not exact pixel acceptance.

## 4. Verification at 13dd255

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors, 41 warnings (down from 44 — the legacy dashboard's unused imports are gone) |
| `npm test` | 141/141 |
| `npm run build` | exit 0 |
| `npx playwright test` | 146/146 |
| `tests/e2e/ap-route-views.spec.ts` (new) | 3/3 — overview figures, bare-route Invoices, back + reload across the two views |

## 5. Financial and security safeguards

- No figure from the PDF is hardcoded; every KPI reads the authoritative contract.
- Nothing is summed across currencies; the summary is already in the reporting currency
  and the caption says so.
- `payables_by_month` is plotted as billed/paid, never as an outstanding balance.
- Aging aggregation only adds buckets of the same currency from the same endpoint.
- The unavailable monthly-intake card says what is missing instead of drawing a trend.
- No new mutation path, no new API client, no change to permissions, MFA, idempotency or
  the receipt HOLD.

## 6. Remaining dependencies

| Id | Item | Smallest action |
|---|---|---|
| B1-NATIVE-01 | Owner-approved native PNGs (1140×720 @2×, 390×844 @2×) | Product Owner exports them |
| B2-CONTRACT-01 | No monthly document-intake series in the contract | backend exposes an intake-by-month aggregate |
| B1-NAV-01 | Workspace analytics destination | approve route + contract |
| B1-NAV-02 | mobile dock 5 vs 4 | Product Owner names the dock |
| B1-TEST-01 | authenticated verification | authorised non-production staging |
| Receipt HOLD | goods-receipt atomicity | Lead Architect verifies the mounted contract |
