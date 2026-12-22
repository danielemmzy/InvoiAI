# FreePi 1 → FreePi 2 — Batch 1 shared-component handoff

From: FreePi 1 (canonical shared design system, sole combined integration owner).
To: FreePi 2 (Purchase Order Detail and receipt-evidence pilot).
Worktree: `/home/developer/invoiai-design-batch1`, branch
`feat/design-batch-1-canonical-shell`.

Supersedes the handoff published at `fbfa89d`. **The shared shell changed in this
revision** (Kevin's Desktop Navigation Side by Side), so FreePi 2 must rebase onto this
candidate before its pilot can be integrated.

## 1. Consume these files — do not fork or rebuild them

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

`DashboardShell` is mounted once per route family from a Next.js layout
(`app/dashboard/layout.tsx`, `app/integrations/layout.tsx`). If your pilot route lives
under `/dashboard`, it already has the shell — mount nothing.

## 2. Shared-component contracts you must match

### Navigation configuration (`nav.ts`)

One group, one order, exported as `NAV_GROUPS`:

```
Workspace
  Work Queue                    /dashboard/work-queue
  Invoices                      /dashboard/ap
  Exceptions                    /dashboard/ap/exceptions
  Approvals                     /dashboard/approvals
  Suppliers                     /dashboard/vendors
  Purchase Orders & Receipts    /dashboard/purchase-orders
  Document Intake               /dashboard/upload
  Documents                     /dashboard/history
  Reports                       /dashboard/insights
  Settings                      /dashboard/settings
  Team                          /dashboard/settings/organization-access
  Integrations                  /integrations
  Billing & Usage               /dashboard/billing
```

`Workspace analytics` is drawn in Kevin's design but is **not** approved for
implementation — do not add it, and do not add a route for it.

Active state comes from `activeHref(groups, pathname)` (longest-prefix). It already keeps
`/dashboard/purchase-orders/<id>` highlighting **Purchase Orders & Receipts** and
`/dashboard/vendors/<id>` highlighting **Suppliers**. Do not replace it with exact
matching.

Personal workspaces use `PERSONAL_NAV_GROUPS` (one `WORKSPACE` group, 9 destinations).
`navGroupsFor(workspaceType)` and `mobileNavFor(workspaceType)` stay the single switch.

### Semantic tokens (declared once in `.sk-app`)

| Purpose | Token |
|---|---|
| Rail surface / ink / label | `--sk-rail-bg` `#0e1c36`, `--sk-rail-ink` `#dce6f8`, `--sk-rail-label` `#b7c6e3` |
| Rail active row / edge | `--sk-rail-active` `#28467c`, `--sk-rail-active-edge` `#a8c1ff` |
| Rail pill / avatar | `--sk-rail-pill` `#1a3159`, `--sk-rail-avatar` `#395589` |
| Page background | `--sk-page-bg` `#f3f6fc` |
| Header rule / field | `--sk-header-border` `#dde5f2`, `--sk-field-bg` `#f4f6fb`, `--sk-field-border` `#dee6f3` |
| Ink | `--sk-ink-strong` `#142643`, `--sk-ink-value` `#101a36`, `--sk-muted` `#546484`, `--sk-muted-2` `#506481` |
| Accent | `--sk-accent` `#234edc` |
| Display / numeric type | `--sk-font-display` (Manrope), `--sk-font-mono-num` (IBM Plex Sans) |
| Rail width | `--sk-rail-w` 230 px |

Use the token, never the hex. A new colour is a token proposal to FreePi 1, not a local
variable.

### Responsive breakpoints

- `≥ 1024 px` — desktop shell: 230 px rail, 64 px fixed top bar, `.sk-desktop-only`.
- `< 1024 px` — 60 px compact bar + 64 px bottom navigation, `.sk-mobile-only`.
- `≤ 1023 px` — Work Queue KPI strip collapses 4 → 2 columns, chart/next row stacks.

### Shared state components

Reuse, do not clone: `.sk-state` (+ `--error`), `.sk-skeleton`, `.sk-btn`
(`--primary` / `--secondary`), `.sk-field`, `.sk-table-card` / `.sk-table`,
`.sk-mobile-card`, `.sk-chip`, `.sk-panel`, `.sk-kpi-*`, `.sk-tab*`, `.sk-next-card`
(`.sk-next-label`, `-vendor`, `-ref`, `-badge`, `-action`).

### What changed in this revision that reaches you

- Rail 256 → 230 px, white → navy, one `WORKSPACE` group, profile row replaced.
- Top bar no longer renders the Reporting / Period pills; it has one search field, one
  documents shortcut and the account control (`aria-label="Account menu"` preserved).
- `StitchShell` no longer accepts `counts` or `reportingCurrency`; `Sidebar` no longer
  accepts `userRole` or `counts`. If your code passed them, drop the props.
- `--sk-page-bg` is now `#f3f6fc`.

## 3. Purchase Order Detail pilot boundaries

- Work Queue → Purchase Order Detail stays **Work Queue → Purchase Orders & Receipts →
  Purchase Order Detail**. No new Work Queue → PO shortcut was added, and none should be.
- Your procurement and receipt-evidence safeguards are untouched by this batch.
- Do not restyle your pilot's page content to another reference; Batch 1 stops at the
  shell and the Work Queue pilot.

## 4. What FreePi 2 must not pick up

- `B1-DS-01` duplicate Stitch token definitions — FreePi 1 owns the migration.
- `B1-PERF-01` font-swap CLS — FreePi 1 owns it.
- `B1-NAV-01` Workspace analytics — blocked on Product Owner approval.
- `B1-NAV-02` mobile dock count conflict (4 vs 5) — Product Owner decision; the
  five-item dock stays until then.

## 5. Verification before you hand back

`npm run type-check`, `npm run lint`, `npm test`, `npm run build` in `frontend/`, plus
`PW_BASE_URL=… npx playwright test tests/e2e/shell-consistency.spec.ts
tests/e2e/mobile-shell.spec.ts` so the shared-shell invariants stay proven across your
routes.

Trap: after `next build`, kill the listening `next-server` pid (not the `npx` wrapper) and
start one fresh server — a stale server over a rebuilt `.next` throws `ChunkLoadError`
for every new client chunk and every view renders empty.
