# Batch V — combined customer frontend integration register

**Owner of this integration batch:** FreePi 2 (acting on the Lead Architect's Batch V assignment)
**Integration worktree:** `/tmp/freepi2-batch-v`
**Test branch:** `feat/stitch-frontend-integration-batch-v`
**Design authority:** approved Stitch project `2880789520122948086`; shared-shell authority is FreePi 1's
canonical shell (Work Queue reference).

---

## 1. Predecessors, pinned

| Agent | Pinned identity | Note |
| --- | --- | --- |
| FreePi 1 | `4cb9bbb15d0a4ed60ca68354419fc0999ccc4bbb` | Lead Architect's verified published tip |
| FreePi 1 successors | `a668992fd5a67bafa87231ad5e9773dfffdb9ba5`, `9d3f76dd26b0cff22c8d6c43c184afc038531cf2` | Adopted as legitimate successors: per-family rail width from the approved frames, then its checkpoint/register update. Both published on `origin/feat/stitch-frontend-phase-ii`. |
| FreePi 2 | `d1b7d2625be4b5a189965c4b55e1f77aae2debc5` | Batch U candidate (single canonical shell + in-shell recovery) |

Neither implementation branch was rewritten: the combination is a merge on an isolated worktree.

## 2. Ownership reconciliation (no branch was taken wholesale)

| Area | Authority | Resolution |
| --- | --- | --- |
| Shell, tokens, `stitch.css`, `nav`, `Sidebar`, `TopBar`, mobile chrome | FreePi 1 | their files; FreePi 2's additive extensions kept (personal nav set, longest-prefix active route, drawer Escape/focus/`aria-modal`, workspace picker) |
| Application chrome mount | one layout | `app/dashboard/layout.tsx` + `app/integrations/layout.tsx` mount `components/stitch/DashboardShell` exactly once |
| Per-family rail width (240 / 256 / 288) | FreePi 1 | preserved through `src/lib/shellRail.ts` + the one `DashboardShell`, instead of a per-page shell |
| Work Queue, Payments, AP Aging/Insights, Settings family, Billing, Integrations | FreePi 1 | their `*Stitch` components and pages; per-page `StitchShell` wrapper removed because the layout owns chrome. Billing keeps its hooks, Stripe-return handling and `canManageBilling` wiring |
| Authentication family, workspace onboarding (`AuthStitchLayout`, `auth-stitch.css`, `stitch-features.css`, `WorkspaceOnboardingFlow`) | FreePi 1 | taken as-is |
| Suppliers, purchase orders, goods receipts, intake/upload, document workbench, AP exceptions/approvals/reconciliation | FreePi 2 | unchanged |
| Hermes intake/capture/history, Freebuff payments/reporting surfaces | Hermes / Freebuff | preserved unchanged (no file of theirs was rewritten) |
| `package.json` test script | both | union of both suites (121 tests) |
| `playwright.config.ts` | both | `PW_BASE_URL` (existing server) and `PW_WEBSERVER` (command override) both supported |
| `globals.css` | both | FreePi 1's frame CSS + auth stylesheet import, plus FreePi 2's `.sk-content.dash-body` content inset |

Conflict count at the merge: 14 files. Every one was resolved by domain ownership and verified by
typecheck, lint, unit tests and the production build before the merge was committed.

## 3. Canonical shared foundation in the combined application

Verified present exactly once (no divergent copies):

- `components/stitch/StitchShell.tsx` — one shell implementation (FreePi 1's, with `rail`, `workspaceType`, `onSwitchWorkspace`).
- `components/stitch/DashboardShell.tsx` — one composition (FreePi 2), now also supplies the frame's rail width.
- `components/stitch/{Sidebar, TopBar, GlobalSearch, ProfileMenu, MobileChrome, StitchFooter, shellIdentity}` — one each, from FreePi 1.
- `components/stitch/nav.ts` — one navigation model (FreePi 1's groups + FreePi 2's personal groups and active-route resolution).
- `components/stitch/ShellWorkspacePicker.tsx` — one workspace switch control, bound to the real `useSwitchWorkspace`.
- `components/stitch/ShellErrorFallback.tsx` + `app/dashboard/error.tsx` + `app/integrations/error.tsx` — one in-shell recovery surface.
- `app/stitch.css` — one token layer; no competing token system introduced.

Intentional standalone layouts kept: authentication routes (`(auth)` with `AuthStitchLayout`), public
marketing/docs, `/vendor-portal/[token]`, `/onboarding`, `/workspace`.

## 4. Legacy layout disposition

| Item | Disposition |
| --- | --- |
| `components/layout/DashboardLayout.tsx` | Had exactly one remaining consumer, `/dashboard/settings/organization/advanced` (FreePi 1's comprehensive editor). The page now renders its content directly; the file is deleted. |
| `components/layout/ContextualBackButton.tsx` | Only mounted by the legacy layout. Deleted. |
| `components/layout/Navbar.tsx`, `components/layout/WorkspaceSwitcher.tsx` | Unreferenced after the shell unification (the canonical workspace block + picker replaced them). Deleted. |
| `globals.css` `.dash-*` classes (`dash-body`, `dash-page-header`, `dash-title`, form/table/focus styles) | **Kept.** Maintained page content is written against them; only the chrome rules became obsolete. |

Verified after removal: `grep` finds no import of `components/layout/`, `tsc` 0, `next build` exit 0,
and the shell-consistency lane asserts zero legacy chrome nodes (`.dash-layout`, `.sidebar`,
`.dash-topbar`, `.dash-main`) on every owned route.

## 5. Defects corrected in this batch

| Finding | Class | Disposition | Verification |
| --- | --- | --- | --- |
| Recovery copy claimed "Nothing was submitted" after a render failure | **Correctness/truthfulness defect** | A render failure is not evidence about a submission. The surface now says the page could not be displayed and tells the reader to check the action's current status. | `shell-resilience.spec.ts`: the copy asserts `check its current status` and asserts the false claim is absent |
| `queryClient.clear()` on recovery discarded mutation identity | **Recovery-safety defect** | Recovery now `resetQueries()` (cached reads only) so an unresolved write keeps its identity for the authoritative readback, and issues no write at all. | `shell-resilience.spec.ts` records every non-GET request and asserts none during error + retry |
| A successful AP status read was treated as admission | **Financial correctness defect (Kevin)** | `lib/batchHandoff.ts` interprets the read from the AP fields (`ap_enabled`, `ap_status` from `InvoiceAPStatus`, AP processing step). Unknown verdicts stay held. Only confirmed non-admission (or a documented 4xx refusal) unlocks a retry. | 12 unit tests + 4 new browser scenarios (not-admitted, queued, read-confirmed, readback-unavailable) |
| A 202 `prepare` was treated as admission | **Financial correctness defect** | The response body decides: `ready` → confirmed (ready for matching), `queued` → accepted extraction in progress, `intelligence_in_progress` → readback, anything else → unknown. | same lanes; the summary says "ready for AP matching", never "handed to AP matching" |
| A held hand-off lost its identity on reload | **Recovery defect** | Workspace-scoped session markers hold the document ids of unresolved attempts; on mount the surfaces reconcile them read-only and never re-prepare. | `pendingOutcomes`/`readPendingHandoffs`/`writePendingHandoffs` unit tests + the held-state browser scenarios |
| An unreadable workspace answer crashed the shell or read as "no workspaces" | **Resilience defect** | The workspace list is validated at each consumer: the picker reports an unreadable answer with a retry, the dashboard and workspace switcher treat a non-array as no list instead of throwing. | `tsc`/build/gates + the shell lanes; the picker's error path is exercised by the shell-consistency switch test |
| Delayed-pagination isolation test used too few rows to paginate | **Missing verification (Kevin)** | New case: 250 POs in A (two pages), A's second page held open, switch to B, release, assert B's records/total/permission state only, then switch back. Workspace identity is proven per request via `X-Org-Id`. | `po-hub-freshness.spec.ts` 5/5 |

## 6. Verification receipts (combined candidate)

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` | exit 0, 0 errors / 43 warnings |
| `npm test` (`node --test`) | 121/121 |
| `next build` (Turbopack) | exit 0, 44 routes |
| Playwright main lane (production build) | see §6.1 |
| Hermes lane (`playwright.hermes.config.ts`) | see §6.1 |
| FreePi 1 visual frames (targeted) | see §6.2 |

### 6.1 Browser lanes, combined candidate (production build, `PW_BASE_URL`)

| Lane | Result |
| --- | --- |
| Playwright main lane, all specs (`--trace=off`, single clean run at the candidate) | **137/137 passed** (9.1 min) |
| Included: `shell-consistency` | 19/19 — every owned route has exactly one rail, one topbar, one mobile nav, zero legacy chrome nodes |
| Included: `mobile-shell` | 36/36 — canonical mobile chrome, hidden rail, no horizontal overflow, scroll reachable, drawer `aria-modal` + Escape |
| Included: `shell-resilience` | 3/3 — unreadable inbox, answerless document, in-shell recovery with no write on retry |
| Included: `hermes-batch-diagnostics` | 16/16 — including the four new authoritative-state cases |
| Included: FreePi 2 procurement/recovery lanes (`po-hub-freshness`, `po-hub-totals`, `vendor-credits`, `supplier-modal-focus`, `reconciliation-inbox`, `settings-states`, `ap-action-permissions`, `intake-review`, `local-safety`) | all green |
| Included: FreePi 1 lanes (`work-queue-stitch`, `workspace-isolation`) | green — `workspace-isolation` "a held second A page never crosses a workspace switch" passes against the combined shell |
| Hermes lane (`playwright.hermes.config.ts`, own dev server on 3234, at the candidate) | **36/36 passed** |

Note on determinism: an earlier full run reported six failures whose only error was
`browserContext.close: ENOENT ... /test-results/.playwright-artifacts-*/traces/...` — two Playwright
runs were writing the same artifacts directory at once. Re-run alone with `--trace=off`: **137/137**.
The six affected specs were also re-run on their own first (42/42) to confirm they were not
assertion failures. One real test incompatibility was found and fixed in that pass: the auth family's
new password-visibility toggle is labelled "Show password", so `getByLabel("Password")` matched two
elements — the Batch T test now uses `getByLabel("Password", { exact: true })`.

### 6.2 FreePi 1 visual frames, combined candidate

Run with FreePi 1's own frame harness (`frontend/tests/visual/frame-compare.mjs`) against the combined
build, output under `docs/product-audit/visual-evidence/batch-v/`:

| Frame | Route | Measured | Shell |
| --- | --- | --- | --- |
| `team-members-rbac` | `/dashboard/settings/organization-access` | differing 44.693%, identical 55.307%, mean \|Δ\| 17.544, no horizontal overflow | one rail, 288px (the 288 frame family) |
| `settings-account-desktop` | `/dashboard/settings/organization?section=account` | differing 25.581%, identical 74.419%, mean \|Δ\| 8.006, no horizontal overflow | one rail, 240px (the 240 frame family) |

These two numbers are recorded as the combined candidate's visual state for those frames, not as an
acceptance claim; the reference frames themselves contain content this application honestly does not
have (documented deviations), and the batch instruction was explicitly not to re-chase percentages.

Frame-level rail widths measured directly on the combined build (single `aside[aria-label="Primary
navigation"]` on each route, `--sk-rail-w` matching):

| Route | Rail |
| --- | --- |
| `/dashboard/work-queue` | 256px |
| `/dashboard/settings` | 240px |
| `/dashboard/settings/organization-access` | 288px |

This is a targeted regression check of the shared shell in the combined application, not a new
pixel-chasing batch (per the batch instruction). It also confirms that the second `<aside>` the frame
harness counts on the Team frame is a page content column (`bg-surface-white rounded-xl`), not a
second shell.

### 6.3 Combined route gallery

`visual-evidence/freepi2/batch-v/` — 78 captures at the combined candidate: 41 desktop routes + 36
mobile routes + the reference mobile pair. Manifest asserts `canonical_shell=true` on every capture,
`legacy_shell=false` on every capture, and the three approved rail widths (240/256/288) actually
rendered.


## 7. What this batch does **not** claim

- **No authenticated signed-in journeys.** MV-01 remains open: this session has no authorized
  nonproduction credentials or staging URL. Every executed check is fixture-backed (intercepted
  `/api/bff/**`) and is labelled as such. Journey A (upload → review → approve → terminal readback) and
  Journey B (PO hub → receipt → hub refresh) are **not** executed against live Campaign III APIs.
- **No independent acceptance.** Kevin and the Lead Architect determine acceptance.
- **No new design work.** MD-01 (mobile correction reference), MD-02/MD-03 (alternate generations,
  PO hub structure) remain product decisions; DEP-01..07 remain backend contract gaps.
- Exact-pixel percentages were not re-chased this batch; the visual question asked here was whether one
  shell renders every family consistently, which the route gallery and the lanes answer.
