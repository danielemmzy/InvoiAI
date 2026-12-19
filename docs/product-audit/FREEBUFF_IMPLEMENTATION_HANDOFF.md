# Freebuff implementation handoff — payments, reporting, ERP integrations, reconciliation

**Purpose:** preserve and hand over everything built by Freebuff for the customer frontend so FreePi 1
can continue without rebuilding it. No visual acceptance or pixel-perfect completion is claimed.

| Item | Value |
|---|---|
| Branch | `feat/stitch-payments-reporting-freebuff` |
| Worktree | `/home/developer/invoiai-payments-reporting-freebuff` |
| Feature commit | `fffaaaaae589cb8f9edf5d9884f40e3e29604e54` (`fffaaaa`) — screens, CSS, evidence, screen register |
| Docs commit | the commit that adds this file — see `git log -1` on the branch |
| Base merged | `555127c016a845757b863c4bf097cc804168f3eb` from `feat/stitch-frontend-phase-ii` (canonical shared shell), merged fast-forward |
| GitHub branch URL | https://github.com/danielemmzy/InvoiAI/tree/feat/stitch-payments-reporting-freebuff |
| Feature commit URL | https://github.com/danielemmzy/InvoiAI/commit/fffaaaaae589cb8f9edf5d9884f40e3e29604e54 |
| Evidence | `visual-evidence/freebuff/` (see `README.md` inside) |
| Register | `docs/product-audit/FREEBUFF_SCREEN_REGISTER.md` |

No merge into `main`, no deployment, no production access, no worktree deletion and no edits to other
agents' files were made.

---

## 1. Implemented routes and components

| Route | Page file | Feature component | Design frames |
|---|---|---|---|
| `/dashboard/ap/payments` | `frontend/src/app/dashboard/ap/payments/page.tsx` | `frontend/src/components/stitch/payments/PaymentsStitch.tsx` | `d30f6953…` (main), `52ac51b3…` (SEPA modal), `1e517e3b…` (banking status handoff), `45b708a2…` (SEPA compiling), `163d9044…` (sanctions), `35a8df6e…` (remittance CSV), `cfc78f2e…` (generated batches), `505a9bcd…` (banking exceptions) |
| `/integrations` | `frontend/src/app/integrations/page.tsx` | `frontend/src/components/stitch/integrations/IntegrationsStitch.tsx` | `cc888398…` (hub), `7ee2ae4f…` (connect provider modal), `ed59b842…` (sync error & bill recovery), `f751d97c…` (sync in progress & live logs) |
| `/dashboard/ap/aging` | `frontend/src/app/dashboard/ap/aging/page.tsx` | `frontend/src/components/stitch/reports/AgingStitch.tsx` | `ac919826…` (main), `9d8fee27…` (empty zero-state), `8e839bd9…` (export modal), `c65d9856…` (delinquency deep-dive), `8656b081…` (mobile) |
| `/dashboard/insights` | `frontend/src/app/dashboard/insights/page.tsx` | `frontend/src/components/stitch/reports/InsightsStitch.tsx` | `8d1daa52…` (loading/generating), `7ffb2d1f…` (empty/dismissed), `b558f0b0…` (load failure/retry), `3c074485…` (mobile); populated cards built from the loading-skeleton pattern |
| `/dashboard/ap/reconciliation` | unchanged (`frontend/src/app/dashboard/ap/reconciliation/page.tsx`) | unchanged | **No approved Stitch frame** — inbox preserved as-is (design dependency recorded) |

Shared assets used (owner: FreePi 1, not modified by Freebuff):
`frontend/src/app/stitch.css`, `frontend/src/components/stitch/StitchShell.tsx`, `Sidebar.tsx`,
`TopBar.tsx`, `MobileChrome.tsx`, `WorkspaceSwitcher.tsx`, `GlobalSearch.tsx`, `ProfileMenu.tsx`,
`StitchFooter.tsx`, `nav.ts`, and the Material Symbols `<link>` tags in `frontend/src/app/layout.tsx`.

Freebuff-owned CSS: `frontend/src/app/stitch-features.css` (Tailwind import + Stitch `@theme` tokens +
`.sf-frame`, `.sf-pulse`, `.sf-focus`, `.sf-scroll-hide` helpers). `frontend/src/app/globals.css` is
byte-identical to the canonical owner copy.

## 2. API integrations (all through the existing hooks and BFF client)

| Screen | Reads | Writes / actions | Gated / not sent |
|---|---|---|---|
| Payments | `GET /ap/payments/queue`, `GET /ap/payments/{documentId}/instructions`, `GET /ap/payments/instructions/{id}/events` (via hook), `GET /ap/action-access`, dashboard summary/exceptions/approvals for shell counts | `POST /ap/payments/{documentId}/instructions` (customer-reported handoff / scheduled), instruction cancel with reason | No paid status, no SEPA generation, no batch creation, no provider reconciliation, no bulk settlement apply, no ERP sync of payments |
| Integrations | `GET /integrations`, `GET /ap/erp-sync` (infinite list), `GET /ap/erp-sync/{attemptId}`, `GET /ap/erp-sync/documents/{documentId}`, `GET /ap/action-access`, tax-mapping list | `POST /integrations/{provider}/sync/vendors`, `DELETE /integrations/{id}`, OAuth start via BFF `/api/bff/integrations/{provider}/connect`, `POST /ap/erp-sync/documents/{id}/retry` (only when server says retryable) | Sage/NetSuite/SAP connect, mTLS, bulk "Run All Syncs", "Test Auth"/"Activate", record-count telemetry |
| AP Aging | `GET /ap/dashboard/summary`, `/aging`, `/invoices` (overdue dossier), `/top-vendors` (insights only) | — | Snapshot/export generation, dossier export, scheduled vendor call |
| AP Insights | `GET /ap/dashboard/summary`, `/aging`, `/top-vendors`, `GET /approvals` (pending), `GET /insights` | `POST /insights/generate`, `PATCH /insights/{id}/dismiss` | No client-side insight, score, trend, or forecast calculation |

## 3. Functional workflows, permissions and financial safeguards (preserved)

- **Permissions:** `useAPActionAccess()` from `GET /ap/action-access` fails closed; missing endpoint or
  error means no payment status recording, no supplier trigger, no ERP retry. `finance:manage` is
  required for sync cycle and retry; `payments:authorize` for manual payment status; disconnect and
  OAuth start remain server-enforced (fresh MFA + integrations permission).
- **Idempotency:** manual status uses a per-document/state/date key (`{documentId}:{executionState}:{valueDate}`);
  no optimistic financial state — queries are invalidated instead.
- **No invented financial state:** `authorization_status` values are rendered exactly as returned
  (`authorized`, `needs_review`, `blocked`, `override_required`). "Provider-confirmed paid" is offered
  in the UI only as an explanation and the handler returns early without sending anything.
- **Cancellation:** requires a reason of at least 3 characters and an existing instruction id.
- **Retry:** request only when `retryable` is true on the server document status; blocked reason shown
  otherwise.
- **Reports:** zero state, totals, delinquency categories and percentages derive only from returned
  bucket/row data. No browser-side calculation of unsupported metrics (no DSO, forecast, score).
- **Exports:** SEPA XML, remittance CSV download, aging snapshot/export, batch CSV, payment export and
  report PDF remain gated buttons with stated reasons.
- **Insights:** Generate calls `POST /insights/generate`; dismiss calls `PATCH /insights/{id}/dismiss`
  with rollback on error. Mobile trend renders an "insufficient periods" state below two active months.
- **Reconciliation inbox:** untouched; read-only lanes, discrepancy keys, unavailable≠empty, provider
  coverage unknown notice, bounded page.
- **Tenancy:** all data hooks keep workspace scoping; nothing new caches or forwards a workspace id.

## 4. Outstanding visual discrepancies (honest list, not acceptance)

- No frame is pixel-identical. Measured whole-frame differing share ranges from 3.7 % to 78.0 %
  (`visual-evidence/freebuff/README.md` table and `Comparison/comparison-metrics.json`).
- Every screenshot uses API fixture values; references carry illustrative prototype values, so all
  amounts, counts, vendor names and dates differ.
- Reference frames captured at 2048 px height (SEPA modal, sanctions, remittance, aging export,
  insights empty/failure) are populated prototype flows; the app keeps the layout but disables gated
  actions and uses a different fixture state — hence high whole-frame difference (43–78 %).
- **Integrations hub is shorter than the reference** (3586 px app vs 5212 px ref at 2×) — see §5.
- **Mobile AP Aging:** long amounts slightly overflow the two summary cards at 390 px (visible in
  `Mobile/mobile-ap-aging.png`). Not corrected in this handoff pass.
- Desktop full-page heights differ where the reference has more prototype rows/sections (e.g. aging
  delinquency 4176 vs 2176; payments main 3874 vs 4140).
- AP Insights populated state has no dedicated Stitch frame; its card layout follows the loading
  skeleton and Empty & Dismissed shell.
- Reconciliation inbox has no approved frame and was not restyled.

## 5. Integrations height investigation (missing backend vs avoidable omission)

Reference `cc888398…` content (`/home/developer/stitch-recovery/screens/cc888398…/…html`) has, in order:

| Reference block | Status in implementation | Classification |
|---|---|---|
| Header + sync/connect actions | Implemented | — |
| Two status alert cards ("SAP S/4HANA connected", "OAuth 2.0 credentials server-side") | Replaced by real connected-provider count and real recovery/running alerts from API | Data differs; no fake "SAP connected" |
| Configured ERP & Ledger Connectors: **SAP S/4HANA** (mTLS, entity #1042, "Synced 4m ago", invoice/vendor capability checklist, Configure/Sync Now) | Not shown | **Missing backend capability** — no SAP connector, mTLS, per-entity sync or "last verified sync" contract exists; server `supported` list only exposes QuickBooks/Xero/Sage connection records |
| QuickBooks card: token validity, sync policy, "Test Auth", "Activate", chart-of-accounts seed, vendor attachment count | Shown with real connection state (`Connected` / `Inactive`), `account_name`, Import suppliers, Disconnect | **Missing backend capability** for token validity, test-auth, activation and attachment counts; card body is intentionally thinner |
| Xero card: "Docs", "Connect Xero", description | Connect via modal OAuth button (`Authorize via Xero`) | Missing backend capability for docs link; connect flow present |
| Sync Telemetry Ledger: entity/sub-subsidiary, record type, records synced (412/412), "Run All Syncs", "Trigger Sync", "Logs" per row | Real ERP sync attempts table with provider filter, state filter, document, external bill, last update, Logs / Recover | **Missing backend capability** for bulk sync, per-entity/record-type/record-count telemetry; ledger uses real `/ap/erp-sync` attempts instead |
| Architecture Boundary & GL Separation card | Implemented | — |
| (Reference has no tax-code mapping UI) | Tax-code mappings section kept from existing approved functionality | Extra real capability, not a drop |

**Conclusion:** the main height difference is **missing backend capability / prototype data** (SAP
connector, mTLS, per-entity sync, record counts, token health, bulk sync). **Avoidable visual
omissions** that remain for FreePi 1: the connector card typography/spacing density is looser than the
reference (the reference uses a taller, richer card grid with two-column detail rows), the telemetry
ledger row height and padding are shorter, and legacy filter/mapping sections add height not present
in the reference. These are markup/layout differences, not missing data, and can be corrected without
inventing backend behaviour.

## 6. Backend contract gaps and unsupported actions

- SEPA `pain.001` XML generation / download, batch management and lifecycle.
- Provider-confirmed `paid` status and provider reconciliation.
- Remittance CSV import upload/apply and bulk settlement.
- Aging report snapshot/export and dossier PDF.
- Vendor intervention scheduling.
- Bulk ERP sync, SAP/mTLS, record-count telemetry, token test/activate.
- Reconciliation inbox broker mediation.

All of these render as disabled or gated controls with an explicit reason; none send requests.

## 7. Unverified functionality

- Live authenticated sessions against a deployed backend, real OAuth redirect/consent with Intuit or
  Xero, real MFA step-up, real payment status recording against PostgreSQL, real ERP retry execution.
- Cross-tenant authorization and production environment behaviour.
- Visual approval by the Product Owner.
- Screenshot capture used route-mocked API fixtures, not a live backend.

## 8. Verification — exact commands and results (final state, commit `fffaaaa`)

Run from `/home/developer/invoiai-payments-reporting-freebuff/frontend` unless stated.

| Check | Command | Result |
|---|---|---|
| Type check | `npm run type-check` (`tsc --noEmit`) | **clean** (no output, exit 0) |
| Lint | `npm run lint` | **0 errors, 41 warnings** (canonical phase-ii baseline 41; none in Freebuff files) |
| Unit tests | `npm test` | **`# tests 68 / # pass 68 / # fail 0`** |
| Browser tests | `npx playwright test --config=playwright.freebuff.config.ts` (points at production build on `127.0.0.1:3200`; temp config removed) | **30 passed** — 3 reconciliation inbox, 4 AP action permissions, 6 settings states, 3 vendor credits, 2 local safety, 2 intake review, 9 Work Queue reference screen |
| Production build | `npm run build` | **success**, BUILD_ID `p8pirBeQAeMMS45sqbTJa`; `/dashboard/ap/payments`, `/dashboard/ap/aging`, `/dashboard/insights`, `/integrations` emitted |
| Visual capture | `node /tmp/capture/capture.cjs` against `next start` (PROD) on port 3200 | **20 desktop + 2 mobile** screenshots; one transient `payments-sepa` navigation timeout was retried and captured |
| Visual compare | `node /tmp/capture/compare.cjs` | **21 comparison sets**, 64 files total under `Comparison/`, metrics in `comparison-metrics.json` |

Note: the Playwright e2e config in the repo hard-codes port 3100, which is occupied by another
worktree; the temp config ran the same `tests/e2e` suite against port 3200 instead. No test was
skipped or weakened.

## 9. Tailwind, global CSS and icon-loading corrections (do not lose on integration)

1. **Symptom:** on first render the Payments/Integrations/Aging/Insights pages were completely
   unstyled (no flex, spacing, colours, typography) because:
   - Tailwind v4 only generates utilities from a CSS entry that imports `tailwindcss`; `@theme`
     tokens in a route-imported CSS file did not produce the `bg-surface-white`, `text-headline-lg`,
     `p-space-lg`, … utilities.
   - `frontend/src/app/globals.css` has an unlayered `* { margin: 0; padding: 0; box-sizing: border-box; }`
     reset. Unlayered CSS beats Tailwind's `@layer utilities`, so every margin/padding utility was
     overridden.
2. **Fix in the final state (Freebuff-owned file only):** `frontend/src/app/stitch-features.css`
   starts with `@import "tailwindcss" important;` followed by the Stitch `@theme` block, then the
   `.sf-*` classes. The `important` flag makes the generated utilities beat the shared unlayered
   reset without touching `globals.css`. Feature components import this CSS once
   (`import "@/app/stitch-features.css";`).
3. **Alternative for FreePi 1 (preferred long-term):** move the `@theme` block into
   `globals.css` (owner: FreePi 1) and wrap the universal reset in `@layer base { … }`; then remove
   `@import "tailwindcss" important;` from `stitch-features.css` and keep the `@theme` only in
   `globals.css`. If you do this, re-run the browser tests and re-capture evidence.
4. **Icons:** Material Symbols must be linked from `app/layout.tsx` (canonical change in `555127c`);
   a CSS `@import` is dropped in the production pipeline and turns every icon into its literal name.
5. **Shell spacing:** canonical `.sk-main` now owns the 64 px top bar offset and no longer adds 24 px
   horizontal padding. The feature `<main>` elements therefore have no `pt-16`, and `.sf-frame` has
   `margin: 0` (it previously used `margin: -24px` against the old shell snapshot).
6. **Rollback note:** an earlier Freebuff attempt modified `globals.css`; that edit was reverted before
   commit. `globals.css` in the branch is the canonical version.

## 10. What FreePi 1 needs to do (no rebuild required)

1. Read `visual-evidence/freebuff/README.md`, `Comparison/comparison-metrics.json` and
   `docs/product-audit/FREEBUFF_SCREEN_REGISTER.md`.
2. Keep the four feature components and pages as they are; they already mount the canonical
   `StitchShell` (Sidebar / TopBar / MobileChrome) with `counts`, `workspace`, `user` and
   `reportingCurrency` props. Do not add another sidebar/header/bottom nav.
3. If the shell CSS changes again (e.g. `.sk-main` padding, `.sk-app` tokens), re-check `.sf-frame`
   offsets in `stitch-features.css`.
4. Decide the tailwind entry: either keep `@import "tailwindcss" important;` in
   `stitch-features.css` or move the tokens into `globals.css` and layer the reset (§9.3).
5. Continue visual corrections:
   - Integrations: tighten connector card and ledger density to `cc888398…`; do not add SAP/mTLS/
     record-count/Test-Auth UI without backend contracts.
   - Mobile AP Aging: make summary-card amounts wrap/shrink so they do not clip at 390 px.
   - Optional: replace the per-route modal/full-page compositions with shared `.sk-*` primitives
     where they duplicate canonical primitives.
6. Re-run `npm test`, `npm run type-check`, `npm run lint`, `npm run build` and the Playwright e2e
   suite after any shell/token change.
7. Preserve all gating documented in §3 and leave `/dashboard/ap/reconciliation` as it is until an
   approved design exists.

## 11. Evidence inventory and original reference hashes

`visual-evidence/freebuff/`:

- `Desktop/` — 20 PNG screenshots (2560 px wide, 1280×1024 @2x, production build)
- `Mobile/` — 2 PNG viewport screenshots (780 px wide: 390×1386 and 390×1746 @2x)
- `Comparison/` — 21 × (`*.side-by-side.jpg`, `*.overlay.jpg`, `*.diff.jpg`) + `comparison-metrics.json`
  = 64 files
- `References/` — 21 reference PNG + 21 reference HTML artifacts copied verbatim from
  `/home/developer/stitch-recovery/screens/<id>/` plus `reference-hashes.json`, which contains the
  `sha256` of every image and HTML file exactly as recorded in
  `docs/product-audit/visual-evidence/stitch-manifest.json` (Stitch project `2880789520122948086`).
  All hashes were verified against the copied files at capture time via the manifest `sha256` field.
- `README.md` — evidence index, metrics table, disclosed differences.

The capture scripts (`capture.cjs`, `compare.cjs`) stay outside the repository in `/tmp/capture/`
because they embed local absolute paths; their method is described in `README.md`.

## 12. Disclosure

This handoff claims only what was executed: the screens render, the listed tests pass, and the
measured differences are published. It does **not** claim visual approval, pixel-perfect fidelity,
live backend verification or production readiness. Outstanding visual differences, backend contract
gaps and unverified functionality are listed in §4–§7.
