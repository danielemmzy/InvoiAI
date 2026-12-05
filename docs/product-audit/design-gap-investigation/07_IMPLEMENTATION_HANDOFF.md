# Implementation handoff

This document is for a later implementation phase after the product owner supplies approved mobile Stitch exports and resolves any noted API/decision blockers.

## Guardrails

1. Work only in `C:\Users\SAMSUNG\.codex\worktrees\invoiai-mobile-workqueue`, branch `feat/frontend-mobile-workqueue`, unless the owner explicitly changes the boundary.
2. Treat `docs/PRODUCTION_ROADMAP.md` as product scope authority and `docs/design/stitch/invoiai-enterprise-work-queue/` as visual authority. Existing desktop designs are locked. Mobile is unapproved until a dedicated mobile export is supplied.
3. Preserve current Work Queue, `/dashboard/ap`, invoice/AP processing, API client, navigation, and uncommitted work. Do not recreate completed work.
4. Backend owns API and contract changes. Never fabricate endpoints/fields, financial figures, provider behavior, permissions, audit events or mobile receipt workflows.
5. Personal finance, vendor portal, AR, payment execution, AI approval, bank custody, mobile receiving, generic SSO/FIDO2, unsupported providers and automated external screening remain out of AP MVP scope.

## Implementation order after design supply

1. Resolve canonical Stitch export count/duplicate discrepancy and classify the three unclassified top-level artifacts.
2. M1-01 Work Queue mobile: bind each view to its own existing client/query; validate counts/pagination/context; do not aggregate across endpoints.
3. M1-02 invoice review/AP processing: source preview, capture, matching, coding, exception, approval history and saved-step navigation. Show only returned PO/receipt and variance evidence.
4. M1-03 exceptions and M1-04 approvals: wire permissions, reason/decision semantics, history and return navigation. No synthetic success.
5. M2 intake and supplier; then approved PO evidence/read-only mobile behavior if product owner confirms it is in the mobile scope.
6. Reports, payment status and administration only when API contract and mobile scope are sufficient.

## Existing implementation to preserve

- `/dashboard/work-queue` and shared `WorkQueueScreen` / `DashboardLayout` shell.
- `/dashboard/ap` and its summary/control-center workflows.
- `/dashboard/document/[id]` and `/dashboard/document/[id]/ap-processing`, including `APMatchingPanel`, `GLCodingPanel`, saved workflow state, invoice-currency handling and `returnTo` preservation.
- API client modules and React Query hooks; workspace-aware cache key and mutation invalidation conventions.
- Existing desktop Stitch references for every mapped row in `04_STITCH_REFERENCE_MATRIX.md`.
- Existing provisional responsive/mobile code: preserve as-is during this investigation; do not label it approved.

## Required coordination before implementation

- Confirm current provider launch decision because the roadmap records conflicting QBO/Xero/Sage direction across revisions; current backend routes do not show Sage.
- Obtain decisions D1/D2 for matching tolerances; D3 for statement reconciliation; D5 for sender allowlist/security; D6/D10 for worker controls; D7 for payment webhook/status scope; D8 for report snapshots; D9 for overdue/escalation policy; D11 for vendor disputes; D12 for persistent payment batches.
- Confirm actual server fields/actions and permission responses before implementing each design; update an API gap only through backend-owned contract coordination.

## Verification checklist

- Compare desktop against the exact Stitch export at the reference viewport; do not change desktop layout while building mobile counterparts.
- Compare mobile against supplied mobile Stitch export at 390px and 430px, including phone navigation and touch targets; don’t infer tablet behavior.
- Verify loading, empty, filtered-empty, errors/retry, permission denial, missing/partial data, validation, in-flight, success/failure, and stale-state behavior for reachable actions.
- Test route context, `returnTo`, saved workflow state, invoice identity and query invalidation.
- Run focused ESLint, TypeScript, relevant frontend tests, production build and `git diff --check` from the isolated worktree.
- Keep backend, migrations, environment files, Stitch sources and original checkout untouched. Do not commit/push/merge without authorization.
