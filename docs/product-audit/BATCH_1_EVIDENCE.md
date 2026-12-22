# Batch 1 evidence — canonical shared shell and Work Queue pilot

Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`, branch
`feat/design-batch-1-canonical-shell`. Independent acceptance is **not** claimed; Kevin
and the Lead Architect determine visual acceptance.

Companion: `BATCH_1_DESIGN_AUTHORITY_REGISTER.md` (PDF hashes, applicable pages, measured
geometry, remaining native-PNG gap).

## 1. Gate classification

| Gate | Result |
|---|---|
| Checkpoint recovered | **PASS** — remote tip `fbfa89d`, no legitimate successor on the branch |
| Design authority retrieved | **PASS** — three PDFs in repo, hashes + pages recorded |
| Canonical shared shell | **PASS** (producer) — one shell, one navigation model, one highlight |
| Desktop Work Queue — Invoices / Exceptions / Approvals | **PASS** (producer) — implemented to p2–p4 |
| Mobile Work Queue | **PASS** (producer) — unchanged per "MOBILE / UNCHANGED" |
| Supported interaction states | **PASS** (producer) — loading, empty, filtered empty, error, denied captured |
| Screenshot delivery | **PASS** — 14 captures + 9 full-page desktop variants, manifest with metadata |
| Exact pixel gate | **BLOCKED — PIXEL REFERENCE AUTHORITY** — no owner-approved native PNG supplied yet |
| Functional / regression | **PASS** — see §7 |
| Authenticated integration | **BLOCKED** — no authorised non-production staging in this environment |
| Independent acceptance | **NOT CLAIMED** |

## 2. Skills read and applied

All under `.agents/skills/<name>/SKILL.md` (byte-identical to the approved shared
collection; hashes in `docs/engineering/FRONTEND_SKILLS_REGISTER.md`).

| Skill | How it changed the work |
|---|---|
| `ui-ux-pro-max` | Navigation hierarchy, active-state treatment and tab prominence checked against the measured artboard instead of invented. |
| `design-system` | Every new value went into the `.sk-app` token block (`--sk-rail-*`, `--sk-accent`, `--sk-header-border`, `--sk-font-display`) before any component used it. No raw hex in JSX except the artboard's chart grid line. |
| `ui-styling` | Shared class-based primitives (`.sk-kpi-*`, `.sk-tab*`, `.sk-next-*`) reused rather than new components; dark rail treatment scoped to `.sk-rail` so the mobile drawer keeps its light surface. |
| `emil-design-eng` | Removed decorative motion; the active nav edge and tab edge are static state, not transitions. Touch targets and focus order preserved. |
| `scroll-craft` | Applied for scrolling quality and overflow: no horizontal overflow at 1140 or 390 px (asserted per capture), no scroll hijack, no cinematic effects on a financial surface. |
| `break-ui` | Drove the empty/error/denied fixtures plus a long-figure case ($842,610.45) that exposed the KPI icon overflow, then fixed it (22 → 20 px figure, 4 px gap). |
| `karpathy-guidelines` | Surgical scope: no token merge, no restyle of other screen families, no new dependencies (recharts already present). |
| `ponytail` | Four KPI cards replaced three; the shell stopped polling three AP endpoints purely for rail badges that the design does not draw — one request removed per route. |
| `ponytail-review` / `code-review` | Self-review pass over the diff; found and removed the two unused props the change orphaned (`userRole` on Sidebar, `pathname` in DashboardShell). |
| `systematic-debugging` | KPI icon clipping and filter ellipsis were measured in the DOM before changing CSS, then re-measured. |
| `test-driven-development` | The URL-state behaviour shipped with a failing-then-passing Playwright test that still runs in the suite. |
| `verification-before-completion` | Every claim in this file is a command output recorded in §7. |
| `receiving-code-review` | Applied the previous round's findings (URL state, debounce) as accepted changes, not as suggestions. |
| `using-git-worktrees` | Work continued in the existing isolated worktree; no new branch. |
| `animate` / `animation-performance` / `animation-vocabulary` / `review-animations` / `improve-animations` | Read; discretionary animation deferred as instructed. The only motion touched is none. |

## 3. Canonical shared components reused

No new shell, no second navigation model, no competing token layer.

| Capability | File | SHA-256 (12) |
|---|---|---|
| Shell composition | `frontend/src/components/stitch/StitchShell.tsx` | `4fb23623009d` |
| Shell host (one per layout) | `frontend/src/components/stitch/DashboardShell.tsx` | `14131ed65d9a` |
| Sidebar | `frontend/src/components/stitch/Sidebar.tsx` | `59617fe3edde` |
| Top bar | `frontend/src/components/stitch/TopBar.tsx` | `ce13f8b15c92` |
| Mobile chrome | `frontend/src/components/stitch/MobileChrome.tsx` | `d360b6deb14e` |
| Navigation model | `frontend/src/components/stitch/nav.ts` | `eb822b1e5d69` |
| Workspace switcher | `frontend/src/components/stitch/WorkspaceSwitcher.tsx` | `91c501576b6b` |
| Global search | `frontend/src/components/stitch/GlobalSearch.tsx` | `9ff008af044f` |
| Profile menu | `frontend/src/components/stitch/ProfileMenu.tsx` | `308e994ed46b` |
| Identity helpers | `frontend/src/components/stitch/shellIdentity.ts` | `16a706f2ed04` |
| Shared tokens + primitives | `frontend/src/app/stitch.css` | `faad6ddca91e` |
| Feature token layer | `frontend/src/app/stitch-features.css` | `187f41e118e0` |
| Pre-Stitch semantic tokens | `frontend/src/styles/design-tokens.css` | `6223044d6be3` |

What changed in the shell:

- rail 256 px → **230 px**, white → `#0e1c36`, one `WORKSPACE` group, 13 destinations,
  32 px rows on a 35 px pitch, active row `#28467c` + 3 px `#a8c1ff` edge;
- workspace pill, `Workspace profile` row with initials avatar;
- top bar: white with `#dde5f2` rule, 302 × 38 search, 38 px documents shortcut,
  30 px account control (still `aria-label="Account menu"`, so the shell tests hold);
- page background `#f3f6fc`; Manrope + IBM Plex Sans added to the one existing Google
  Fonts stylesheet request;
- rail counters removed (the design draws none) and the three per-route AP queries they
  required removed from `DashboardShell` — the shell now issues one request.

`Workspace analytics` is **not** in the navigation: the assignment forbids it until its
design, route and contract are approved (gap `B1-NAV-01`). Personal-workspace, staff,
public and auth navigation boundaries are untouched; the personal nav is one `WORKSPACE`
group as the Side by Side p4 sheet draws it.

## 4. Work Queue pilot (`/dashboard/work-queue`)

**Invoices (p2)** — eyebrow + 35 px title + Export CSV; three tabs with counters;
4 KPI cards (Open invoices, Overdue, Open payables, Overdue balance) from
`open_invoices`, the overdue-filtered queue total, `open_amount` and `overdue_amount`;
`Open payables` area chart from `payables_by_month` (billed − paid, no invented trend,
canonical empty state when the API returns no months); `NEXT TO REVIEW` card with vendor,
reference, status badge and a `Review invoice` action to the existing
`/dashboard/document/<id>/ap-processing`; `Work list` card carrying the existing search,
filters, table, selection, export and pagination.

**Exceptions (p3)** — 2 KPI cards from authoritative totals (`Open exceptions` =
queue total, `High severity` = severity-filtered total); the `Open exceptions by type`
card renders the canonical unavailable state because the contract returns a paged list,
not a category breakdown (documented, not faked); `NEXT TO REVIEW` card from the first
exception row with a `Review exception` action; existing exception work list preserved.

**Approvals (p4)** — 4 KPI cards (Pending approval, Overdue, Due today, Upcoming)
counted from the authoritative approval rows; `Pending approvals by due date` drawn as
three counted buckets, not a fabricated trend; `NEXT TO REVIEW` card with a
`Review approval` action; the existing approval authority banner, work list and
fail-closed permission behaviour are unchanged.

**Mobile** — unchanged, as every page of the PDF states (`MOBILE / UNCHANGED`).

### Financial correctness preserved

- No figure from the PDF is hardcoded; every value comes from the existing hooks.
- The overdue **count** is the overdue-filtered queue total, never a count of the loaded
  page nor the whole dataset.
- Amounts keep their own currency; the KPI caption prints `<currency> only` from the
  summary's currency rather than assuming USD.
- KPI figure is 20 px instead of the artboard's 26 px because the app prints exact
  amounts ($842,610.45) where the design prints rounded ones ($842,610); the 207 px card
  would otherwise clip. Documented in the stylesheet next to the rule.
- Approvals keep failing closed when the permission check errors.

## 5. Screenshot delivery

Directory: `docs/product-audit/visual-evidence/batch-1/`
Manifest: `capture-manifest.json` (route, UI state, candidate SHA, fixture, viewport,
DPR, browser, OS, fonts, theme, locale, timezone, image pixels, horizontal overflow,
design reference, native-PNG status, SHA-256 of every file).

| File | Frame |
|---|---|
| `wq-invoices-desktop.png` | Desktop Work Queue — Invoices, 1140 × 720 @ 2× |
| `wq-exceptions-desktop.png` | Desktop Work Queue — Exceptions |
| `wq-approvals-desktop.png` | Desktop Work Queue — Approvals |
| `wq-invoices-mobile.png` | Mobile Work Queue — Invoices, 390 × 844 @ 2× |
| `wq-exceptions-mobile.png` | Mobile Work Queue — Exceptions |
| `wq-approvals-mobile.png` | Mobile Work Queue — Approvals |
| `*-desktop-full.png` | Full-page variant of each desktop frame |
| `wq-invoices-desktop-{loading,empty,error,denied}.png` | Supported interaction states |
| `wq-{exceptions,approvals}-desktop-empty.png` | Empty lanes |
| `wq-invoices-mobile-{empty,error}.png` | Mobile empty / error |

These comparisons are **design-conformance review against Kevin's PDF direction**, not
exact native pixel acceptance. No PDF page was rasterised as a pixel target.

## 6. Token consolidation (B1-DS-01)

`stitch.css` (`--sk-*`) and `stitch-features.css` (Tailwind `@theme --color-*`) still
carry the same Stitch palette twice. This batch did **not** migrate them: the change
would shift 53 captured frames belonging to families outside the pilot. Every value this
pilot introduces is declared once in the `.sk-app` token block of `stitch.css`, so the
new surface has a single authoritative source. The remaining migration dependency is
recorded in `MISSING_DESIGN_REGISTER.md` (B1-DS-01).

## 7. Verification receipts

| Gate | Command | Result |
|---|---|---|
| Type check | `npm run type-check` | 0 errors |
| Lint | `npm run lint` | 0 errors, 44 warnings (baseline 45) |
| Unit | `npm test` | 124/124 |
| Build | `npm run build` | exit 0 |
| Browser suite | `npx playwright test` (prod build) | 138/138 |
| Captures | `node tests/visual/capture-batch1.mjs` | 14 frames + 9 full-page, 0 horizontal overflow |

Logs: `/tmp/d1-typecheck*.log`, `/tmp/d1-lint*.log`, `/tmp/d1-test.log`,
`/tmp/d1-build7.log`, `/tmp/d1-e2e-full2.log`.

### Performance — before and after

`frontend/tests/visual/perf-work-queue.mjs`, same fixtures, desktop 1280 × 900 DPR 1.

| Route | Viewport | LCP before → after | CLS before → after | BFF before → after |
|---|---|---|---|---|
| `?view=invoices` | 1280×900 | 748 → **600 ms** | 0.187 → **0.038** | 8 → 9 |
| `?view=exceptions` | 1280×900 | 824 → **724 ms** | 0.098 → **0.069** | 9 → 11 |
| `?view=approvals` | 1280×900 | 292 → 304 ms | 0.287 → **0.120** | 8 → 9 |
| `?view=invoices` | 390×844 | 416 → **336 ms** | 0.046 → 0.046 | 8 → 9 |

CLS fell sharply because the shell no longer reflows: the rail draws no counters, so
nothing inside the rail changes height when data lands, and the KPI strip holds its
geometry from first paint. Three of the four lanes are now at or below the 0.1 target;
**approvals is still 0.120** and remains open under `B1-PERF-01`. INP is still not
measured — the script records an event-entry proxy that stays `null` on these navigations,
and production RUM is the only meaningful source.

Request count rose by one on invoices (the authoritative overdue-queue total) and by two
on exceptions (the same count plus the severity-filtered total). The shell itself now
issues one request instead of four.

## 8. Remaining dependencies

| Id | Item | Class |
|---|---|---|
| B1-NATIVE-01 | Owner-approved native PNG per desktop and mobile frame at 1140 × 720 @ 2× and 390 × 844 @ 2× | **BLOCKED** — Product Owner |
| B1-NAV-01 | `Workspace analytics` destination drawn but not approved for implementation | **BLOCKED** — Product Owner |
| B1-NAV-02 | Mobile dock conflict: screens say "MOBILE / UNCHANGED" (5 items), Missing Screen Coverage says "one stable four-item dock" | **BLOCKED** — Product Owner decision |
| B1-DS-01 | Duplicate Stitch token definitions | Open — deferred, out of pilot scope |
| B1-PERF-01 | Font-swap CLS | Open — measured; needs an approved typography decision |
| B1-TEST-01 | Authenticated verification | **BLOCKED** — no authorised staging |


## 9. FreePi 2 integration (combined candidate)

FreePi 2 published `feat/po-detail-receipt-evidence-batch1` (tip `ac6f462`) on a base that
did not include this branch. Its batch-1 changes are confined to
`frontend/src/components/supplier-procurement/*`, a new `goodsReceipts` library, one hook,
its tests and its own evidence directory, so they were merged into this branch as the
single combined candidate.

One conflict, in `frontend/package.json`: both branches extend the `test` script. Resolved
by keeping this branch's list and adding FreePi 2's `src/lib/goodsReceipts.test.ts`.

Combined verification at the merge:

| Gate | Result |
|---|---|
| Type check | 0 errors |
| Lint | 0 errors, 44 warnings |
| Unit | **133/133** (124 + 9 goods-receipt tests) |
| Build | exit 0 |
| Playwright (production build) | **144/144** (138 + 6 `po-receipt-integrity`) |

Both pilots now run on the same shell revision: the Purchase Order Detail route mounts
`DashboardShell` from `app/dashboard/layout.tsx`, so its chrome comes from the 230 px navy
rail and one `WORKSPACE` group without any procurement-side shell code. No competing
procurement shell exists.
