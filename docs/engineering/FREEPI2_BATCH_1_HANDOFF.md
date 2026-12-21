# FreePi 1 → FreePi 2 — Batch 1 scoped handoff

From: FreePi 1 (canonical shared design system, sole combined integration owner).
To: FreePi 2 (Purchase Order Detail and receipt-evidence pilot).
Worktree: `/home/developer/invoiai-design-batch1`, branch
`feat/design-batch-1-canonical-shell`, based on combined candidate `d1d9b45`.

## 1. What you must consume — and must not rebuild

Consume these files from the combined candidate; do not fork, copy or re-implement them.

| Capability | File | SHA-256 (12) |
|---|---|---|
| Shell composition | `frontend/src/components/stitch/StitchShell.tsx` | `a32fd0c29108` |
| Shell host + live state wiring | `frontend/src/components/stitch/DashboardShell.tsx` | `3de2fba7ce67` |
| Sidebar | `frontend/src/components/stitch/Sidebar.tsx` | `ffa3287433ea` |
| Top bar | `frontend/src/components/stitch/TopBar.tsx` | `e425ab26252a` |
| Mobile chrome | `frontend/src/components/stitch/MobileChrome.tsx` | `d360b6deb14e` |
| Navigation model | `frontend/src/components/stitch/nav.ts` | `cc5aec75ddc5` |
| Workspace switcher | `frontend/src/components/stitch/WorkspaceSwitcher.tsx` | `91c501576b6b` |
| Global search | `frontend/src/components/stitch/GlobalSearch.tsx` | `9ff008af044f` |
| Profile menu | `frontend/src/components/stitch/ProfileMenu.tsx` | `308e994ed46b` |
| Footer | `frontend/src/components/stitch/StitchFooter.tsx` | `6edc6dc518d2` |
| Shared tokens + primitives | `frontend/src/app/stitch.css` | `c7af3d58e77a` |
| Feature token layer | `frontend/src/app/stitch-features.css` | `187f41e118e0` |
| Pre-Stitch semantic tokens | `frontend/src/styles/design-tokens.css` | `6223044d6be3` |

`DashboardShell` is mounted once per route family from a Next.js layout
(`app/dashboard/layout.tsx`, `app/integrations/layout.tsx`). If your pilot route lives
under `/dashboard`, it already has the shell — mount nothing.

## 2. What Batch 1 changed that reaches you

Only one file changed:
`frontend/src/components/stitch/WorkQueueStitch.tsx` (Work Queue only).

- The Work Queue tab and search text are now written back into `?view=` / `?q=`
  (`router.replace`, `scroll: false`). Nothing outside the Work Queue route is affected.
- The Work Queue invoice search is debounced 250 ms.

No shell component, no token file and no navigation definition changed, so your
procurement and receipt-evidence work needs no re-base beyond the shared base commit
`d1d9b45`.

## 3. Work Queue → Purchase Order Detail navigation

The assignment's navigation requirement (§16 K) is satisfied by the existing supported
path: Work Queue → **Purchase Orders & Receipts** (`/dashboard/purchase-orders`) →
Purchase Order Detail (`/dashboard/purchase-orders/<id>`). No new Work Queue → PO
shortcut was added, and none should be added to satisfy a test.

Your `activeHref()` contract in `nav.ts` keeps `/dashboard/purchase-orders/<id>`
highlighting **Purchase Orders & Receipts**, and `/dashboard/vendors/<id>` highlighting
**Suppliers**. Do not widen that to exact matching.

## 4. Blocked on the same authority as FreePi 1

Kevin's redesign PDFs (`InvoiAI - Consistent Customer Desktop.pdf`,
`InvoiAI - Desktop Navigation Side by Side.pdf`, `InvoiAI - Missing Screen Coverage.pdf`)
are not retrievable in this environment, and there is no owner-approved native PNG for the
desktop Work Queue frames. See
`docs/product-audit/BATCH_1_DESIGN_AUTHORITY_REGISTER.md`.

Consequence for you: **do not restyle your Purchase Order Detail pilot to an unreviewed
design in the meantime.** Keep the current approved geometry and tokens.

## 5. Open items you should not pick up

- `B1-DS-01` (two Stitch token definitions) — FreePi 1 owns the merge; do not start one.
- `B1-PERF-01` (Work Queue font-swap CLS) — FreePi 1 owns it; needs an approved
  typography decision.
- `B5-MOB-01` / `B5-MOB-02` (mobile chrome conflict, duplicate mobile generations) —
  Product Owner decisions; keep using the pinned generation `b82bcae9…` / `57fdf63e…`.

## 6. Verification to run before you hand back

`npm run type-check`, `npm run lint`, `npm test`, `npm run build` in `frontend/`, plus
`PW_BASE_URL=… npx playwright test tests/e2e/shell-consistency.spec.ts
tests/e2e/mobile-shell.spec.ts` so the shared shell invariants stay proven across your
routes.

Trap: after `next build`, kill the listening `next-server` pid, not the `npx` wrapper, and
start one fresh server — a stale server over a rebuilt `.next` throws `ChunkLoadError` for
every new client chunk and every view renders empty.
