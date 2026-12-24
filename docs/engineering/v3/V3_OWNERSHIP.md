# V3 ownership register — FreePi 1

## FreePi 1 (this worktree, `feat/v3-frontend-core`)

Sole final frontend integrator. Owns:

- shared design tokens and canonical primitives
- shell, grouped navigation, Work Queue integration
- authentication shell compatibility (FreePi 3 owns the auth product pages)
- Overview / HOME-01
- Payments
- Settings
- Team
- Billing
- Integrations
- Reports and Insights
- reconciliation summary and entry points

## FreePi 2 (worktree `/home/developer/invoiai-v3-freepi2`)

Owns suppliers, procurement, receipts, document intake/classification and review,
AP workflow, matching, GL coding, exceptions, approval preparation, and the four
reconciliation UI families including every reconciliation **detail** screen.

FreePi 1 does not duplicate those screens. The reconciliation summary card and
its entry link are the boundary.

## FreePi 3 (worktree `/home/developer/invoiai-v3-freepi3`)

Bounded delegated scope: authentication and onboarding product pages. FreePi 1
preserved the current auth page bytes and did not restyle them.

## Backend

One rotating custodian across Hermes/Freebuff/OpenCode. Published reconciliation
read checkpoint `e94c802`, feature commit `35acda5`.

## Kevin

Read-only independent acceptance authority. Not self-accepted here.
