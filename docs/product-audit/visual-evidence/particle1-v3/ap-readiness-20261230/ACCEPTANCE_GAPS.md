# AP readiness acceptance gaps — producer evidence (30 Dec 2026)

Branch `rehearsal/v3-3-final`, commit `5582f40`, build `djHN9fXWzJAk2D7pwsbr8`.
Producer evidence only; independent review belongs to Kevin.

## What changed

| Gap | Change |
| --- | --- |
| 1 | Selection is bound to the requested step; a requested step that has left the queue renders "no longer in your queue — already decided or has moved on" with a reload, never another invoice. The board is keyed on `workspaceId:userId`, so a workspace or session change remounts it and no draft, selection or pending confirmation crosses tenant or invoice. The draft comment and step persist in `sessionStorage` per workspace, user and step. |
| 2 | A failed / conflicting / decided / unreachable decision sets a lock; the controls re-enable only after the authoritative readback (`pending`, `overdue`, `readiness`) has been awaited. Transport failures map to their own message (`decisionFailureKind` → `network`) and are never reported as permission errors. |
| 3 | `secondaryDecisionState` keeps Reject and Return for correction available to a caller with approval permission and a fresh step-up even where no monetary limit covers them. Payment setup now follows the caller's own `payments:authorize` grant (`ap/action-access`) instead of an assumed payments workspace. The checklist renders a loading state and an "could not be checked — ask an owner or admin" state instead of hiding. |

## Measured on the rebuilt preview (`127.0.0.1:3155`, edge 200)

Two widths, synthetic owner, readiness `rules_configured: false`,
`mfa_step_up_required: true`:

- Home checklist: **one** step — `rules` → `/dashboard/settings/ap-rules`
  (payment step not offered: the caller's grants do not include `payments:authorize`).
- Approvals: Reject / Return / Approve all disabled by the expired step-up, with
  "Verify your authenticator again…" and "Your approval limit: USD 500.0".
- The owner's pending invoice was not decided.

## Tests

`node --test approvalReadiness confirmedTotal v3Navigation` → **36/36**.
New cases: reject/return allowed without monetary authority; reject/return still
require step-up and permission; payment setup requires the payments capability;
transport failure is never a permission error. `tsc` clean, `eslint` clean on
the touched files.

## Not done / blockers

- The focused end-to-end scenario in the brief (setup → settings → return → MFA →
  explicit approval, two invoices with the first disappearing, workspace switch,
  lost response, stale version, rejected readback, duplicate-effect refusal) was
  **not executed as a browser suite** in this pass; the behaviour is covered by
  unit cases and the two live probe readings above. The owner's expired step-up
  for `SYN-INV-A-1002` keeps the decision route unreachable with real fixtures.
- 320px capture was not taken in this pass (1440 and 390 only).
