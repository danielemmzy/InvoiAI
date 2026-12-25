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

## Shared ownership decisions — this session

- **Heading wrap / auth layout / company-switching entry / invitation acceptance
  destination**: FreePi 3 owns the auth and onboarding pages; FreePi 1 owns the
  `/workspace` company switcher and the `/dashboard` destination. Inbound
  invitation acceptance lands on FreePi 3's onboarding route; FreePi 1 does not
  duplicate it. No change to FreePi 3's files was made.
- **Workspace creation handoff**: `useCreateWorkspace` (FreePi 1) navigates to
  `/dashboard` after creation; FreePi 3's onboarding flow hands over to the same
  store state.
- **Heading wrap**: FreePi 1 applied the 7/5 auth split above 1280px in
  `components/auth/auth-stitch.css`; FreePi 3 accepts it and keeps ownership of
  the auth page files.
- **Company switching**: countersigned to FreePi 1 — FreePi 3's request to move
  the switcher into its lane is declined; onboarding hands off to `/dashboard`.
- **Mobile implementation**: not delegated — no precise delegation register was
  issued this session, so FreePi 1 keeps the mobile navigation it already owns.
- **Reconciliation detail screens**: still FreePi 2; the summary card is the boundary.

## Kevin

Read-only independent acceptance authority. Not self-accepted here.

## Closure note (25 Dec 2026)

FreePi 1 keeps sole final integration. FreePi 3's `f2daf2d` (receipt role set)
and FreePi 2's `3e7f8e0` are integrated. FreePi 2's resumed matching, procurement
and reconciliation work is expected as a later reviewed successor.
