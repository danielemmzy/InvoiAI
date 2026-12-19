# Freebuff screen register — Payments, Reporting & Analytics, ERP Integrations, Reconciliation

Branch: `feat/stitch-payments-reporting-freebuff` (worktree `/home/developer/invoiai-payments-reporting-freebuff`)
Base: `555127c016a845757b863c4bf097cc804168f3eb` (canonical shared shell merged fast-forward from `feat/stitch-frontend-phase-ii`, shell files not edited)

Status vocabulary (from the assignment):
**Implemented & visually verified** · **Functional verification pending** · **Missing approved design** ·
**Missing backend capability** · **Owner-gated** · **Ready for owner approval**

## Payments — `/dashboard/ap/payments`

| Design object | Screen / state | Implementation | Status |
|---|---|---|---|
| `d30f6953…` | Payment Instructions & Manual Status Handoff | `components/stitch/payments/PaymentsStitch.tsx` on `StitchShell`; queue from `GET /ap/payments/queue`, permission check from `GET /ap/action-access` | Implemented & visually verified; live-session functional verification pending |
| `52ac51b3…` | SEPA XML Export & Batch Modal | SEPA modal with server-side account note, execution date, voucher list; **Generate & Download SEPA XML** is gated | Implemented & visually verified; missing backend capability (no approved SEPA pain.001 export contract) |
| `1e517e3b…` | Record Banking Status Handoff | Full-page handoff view; records `customer_reported_handoff` / scheduled via `POST /ap/payments/{doc}/instructions`, cancel via instruction cancel; requires `payments:authorize` | Implemented & visually verified; functional verification pending |
| `45b708a2…` | SEPA XML Compiling & In-Progress | Compiling state modal reachable from the SEPA modal; no file is generated | Implemented & visually verified; missing backend capability |
| `163d9044…` | SEPA Batch Sanctions Exception | Sanctions modal from a blocked voucher (Screening action), remediation entry point | Implemented & visually verified; functional verification pending |
| `35a8df6e…` | Import Remittance CSV Modal | Client-side CSV preview only (bounded, no upload/mutation); bulk settlement actions gated | Implemented & visually verified; missing backend capability for import apply |
| `cfc78f2e…` | Generated Batches Management | Batches tab; no batch API exists, so no batch is created or listed | Implemented & visually verified; missing backend capability |
| `505a9bcd…` | Banking Exceptions & Blocked Beneficiaries | Exceptions tab, blocked/override vouchers from the queue contract | Implemented & visually verified; functional verification pending |
| — | Payment lifecycle states | `authorized / needs_review / blocked / override_required` rendered from server status; no optimistic financial state | Implemented |

Guards preserved: `payments:authorize` permission check fails closed; `paid` (provider-confirmed) is
never sent; idempotency key is composed per document/state/date; cancelling requires a reason.

## ERP integrations — `/integrations`

| Design object | Screen / state | Implementation | Status |
|---|---|---|---|
| `cc888398…` | Accounting Integrations & ERP Sync Hub | Connections (`GET /integrations`), sync telemetry ledger (`GET /ap/erp-sync`), recovery queue, tax-code mappings | Implemented & visually verified; functional verification pending |
| `7ee2ae4f…` | Connect Provider Modal | QuickBooks / Xero OAuth start buttons hit the BFF connect route (`/api/bff/integrations/{provider}/connect`) and require server-side fresh MFA; Sage/SAP/NetSuite are marked not enabled | Implemented & visually verified; real provider authorization is server-gated and not tested live |
| `ed59b842…` | Sync Error & Bill Recovery | Attempt detail modal (`GET /ap/erp-sync/{attempt}`, `GET /ap/erp-sync/documents/{id}`); **Request retry** only when server marks it retryable and user holds `finance:manage` | Implemented & visually verified; live retry execution pending backend |
| `f751d97c…` | Sync In Progress & Live Logs | Live-logs drawer for pending/claimed attempts; no local progress is invented | Implemented & visually verified; functional verification pending |
| — | Disconnect flow | `DELETE /integrations/{id}`, requires fresh MFA + permission; error message on 403 | Implemented; functional verification pending |

No provider was invented: only QuickBooks and Xero expose connect buttons; the server enforces fresh MFA.

## Reporting & analytics

### `/dashboard/ap/aging`

| Design object | Screen / state | Implementation | Status |
|---|---|---|---|
| `ac919826…` | AP Reports & Aging Insights | Summary cards, stacked bucket bar, 5 bucket cards, overdue dossier, supplier breakdown, SOX note — all from `GET /ap/dashboard/summary`, `/aging`, `/invoices` | Implemented & visually verified; functional verification pending |
| `9d8fee27…` | Empty Filtered Zero-State & Recovery | Zero buckets/rows show the recovery layout with active filter chips and reset actions | Implemented & visually verified |
| `8e839bd9…` | Export Aging Report & Audit Snapshot | Modal layout; **Generate & Download** gated (no approved snapshot/export contract); no client-side hash invented | Implemented & visually verified; missing backend capability |
| `c65d9856…` | Delinquency & Overdue Deep-Dive | Second view toggled from the header; totals derive only from returned buckets/rows; dossier export and vendor-call scheduling are gated | Implemented & visually verified; some actions missing backend capability |
| `8656b081…` | Mobile AP Aging | Mobile composition under `lg` breakpoint | Implemented & visually verified |

### `/dashboard/insights`

| Design object | Screen / state | Implementation | Status |
|---|---|---|---|
| `8d1daa52…` | AP Insights Loading & Generating | Header disabled "Generating Insights…" button, status banner, summary/vendor/insight skeletons while queries load or `POST /insights/generate` is pending | Implemented & visually verified |
| `7ffb2d1f…` | Empty & Dismissed State | Context strip + "No active AP insights" card with Generate Insights action (`POST /insights/generate`) | Implemented & visually verified |
| `b558f0b0…` | Load Failure & Retry | Summary strip stays usable; insights error card with Retry (`GET /insights` refetch) | Implemented & visually verified |
| — | Populated insights | Insight cards rendered from `GET /insights` with Dismiss (`PATCH /insights/{id}/dismiss`) and inspect-invoice link | Implemented; no dedicated Stitch frame — built from the loading skeleton card pattern |
| `3c074485…` | Mobile AP Insights | Mobile filters (date preset / currency / supplier search), summary, Billed vs Paid trend, aging buckets, supplier cards | Implemented & visually verified |

No reporting calculation is performed in the browser: buckets, monthly trend, top vendors and
insights come from the APIs; the trend chart renders an "insufficient periods" state below 2 active months.

## Reconciliation — `/dashboard/ap/reconciliation`

| Design object | Screen / state | Implementation | Status |
|---|---|---|---|
| — (no approved Stitch frame in the manifest) | Existing reconciliation inbox (FI-08) | Preserved unchanged: read-only lanes, evidence, discrepancy keys, unavailable ≠ empty, provider coverage unknown | **Missing approved design** — design dependency recorded; not restyled or replaced |
| `09006c99…` | Route-map sub-journey filtered view | Reference only; it is a route map, not an inbox screen — no visual change made | Design dependency |

## Verification summary (this session)

| Check | Command | Result |
|---|---|---|
| Type check | `npm run type-check` | clean |
| Lint | `npm run lint` | 0 errors, 41 warnings (canonical phase-ii baseline; 0 warnings in Freebuff feature files) |
| Unit tests | `npm test` | 68 passed, 0 failed |
| Production build | `npm run build` | success; `/dashboard/ap/aging`, `/dashboard/ap/payments`, `/dashboard/insights`, `/integrations` emitted |
| Browser tests | `npx playwright test` against the production build on port 3200 | 30 passed — 3 reconciliation inbox, 4 AP action permissions, 6 settings states, 3 vendor credits, 2 local safety, 2 intake review, 10 Work Queue reference screen |
| Visual capture | Playwright route-mocked fixtures against the production build; desktop 1280×1024 @2x, mobile 390×1386 / 390×1746 @2x viewport captures | 20 desktop + 2 mobile screenshots, 21 comparison sets (64 files) and 21 reference artifacts with hashes under `visual-evidence/freebuff/` |

**Not verified / not claimed:** live authenticated sessions against a deployed backend, real OAuth
provider authorization, real payment execution or SEPA generation, real ERP retries, cross-tenant
authorization, and owner approval of the measured visual differences listed in
`visual-evidence/freebuff/README.md`. Known visual gaps include the shorter Integrations hub
(reference prototype sections with no backend contract), slight mobile AP Aging amount overflow in
the summary cards, and non-identical data values in every frame.

## Files changed

- `frontend/src/app/dashboard/ap/payments/page.tsx`, `frontend/src/components/stitch/payments/PaymentsStitch.tsx`
- `frontend/src/app/integrations/page.tsx`, `frontend/src/components/stitch/integrations/IntegrationsStitch.tsx`
- `frontend/src/app/dashboard/ap/aging/page.tsx`, `frontend/src/components/stitch/reports/AgingStitch.tsx`
- `frontend/src/app/dashboard/insights/page.tsx`, `frontend/src/components/stitch/reports/InsightsStitch.tsx`
- `frontend/src/app/stitch-features.css` (Freebuff-owned: Tailwind `@import "tailwindcss" important;`, Stitch `@theme` tokens, `.sf-*` helpers)
- Canonical shell (`stitch.css`, `StitchShell.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `MobileChrome.tsx`, `nav.ts`, `app/layout.tsx` font links) taken from `555127c`; shared files not edited. `globals.css` is unchanged from the canonical owner copy.
- `visual-evidence/freebuff/` (screenshots, comparisons, metrics, README)
