# CONTINUATION — combined customer frontend (Batch V integration)

Permanent checkpoint for the combined candidate. Read this first, then continue. Keep it under
~150 lines and update it continuously, not only at the end.

## Identity

- Integration agent: FreePi 2, acting on the Lead Architect's Batch V assignment.
- Worktree `/tmp/freepi2-batch-v`, test branch `feat/stitch-frontend-integration-batch-v`.
- Predecessors pinned: FreePi 1 `4cb9bbb15d0a4ed60ca68354419fc0999ccc4bbb` (verified published tip;
  successors `a668992` per-family rail + `9d3f76d` docs/checkpoint adopted, both published on
  `origin/feat/stitch-frontend-phase-ii`), FreePi 2 `d1b7d2625be4b5a189965c4b55e1f77aae2debc5`.
- Agent-level checkpoints remain authoritative for their own scopes:
  FreePi 1 — `/home/developer/invoiai-frontend-launch/CONTINUATION.md`;
  FreePi 2 — `visual-evidence/freepi2/CONTINUATION_CHECKPOINT.md`.

## Consolidation decisions (Batch V)

| Area | Authority | Decision |
| --- | --- | --- |
| Shell, tokens, `stitch.css`, nav, Sidebar, TopBar, mobile chrome | FreePi 1 | adopted verbatim; FreePi 2 extensions (personal nav, longest-prefix active route, drawer Escape/focus/`aria-modal`, workspace picker) merged additively |
| Application chrome mount | one layout | `app/dashboard/layout.tsx` + `app/integrations/layout.tsx` mount `components/stitch/DashboardShell` once |
| Per-family rail width (approved frames: 240/256/288) | FreePi 1 | preserved by the layout, not by per-page shells |
| Page content: Work Queue, Payments, Reports/Aging/Insights, Settings family, Billing, Integrations, Auth | FreePi 1 | their components, their pages, shell wrapper removed (layout owns chrome) |
| Page content: suppliers, purchase orders, goods receipts, upload/intake, document workbench, AP exceptions/approvals/reconciliation | FreePi 2 | unchanged |
| Hermes / Freebuff families | Hermes / Freebuff | preserved unchanged |

## Legacy layout disposition

- `components/layout/DashboardLayout.tsx` had one remaining consumer
  (`/dashboard/settings/organization/advanced`, FreePi 1's comprehensive editor). The page now
  renders its content directly; the legacy layout, `ContextualBackButton`, `Navbar` and the
  legacy `layout/WorkspaceSwitcher` are unreferenced and removed.
- `globals.css` keeps the `.dash-*` content classes (`dash-body`, `dash-page-header`, `dash-title`)
  because maintained page content is written against them. Only chrome rules are obsolete.

## Open items

- MD-01 (mobile 03 correction reference), MD-02/MD-03 (alternate generations, PO hub structure),
  DEP-01..07 (backend contract gaps), MV-01/MV-02 (authorized staging E2E) — each kept separate
  from implementation defects.
- Authenticated signed-in journeys are **not executed** here: no authorized nonproduction
  credentials in this session. All executed verification is fixture-backed and labelled as such.
