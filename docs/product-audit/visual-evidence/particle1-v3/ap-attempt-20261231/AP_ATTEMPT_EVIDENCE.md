# AP approval — one immutable attempt (producer evidence, 31 Dec 2026)

FreePi 1 producer evidence on `rehearsal/v3-3-final`. Independent review belongs
to Kevin; this file is not acceptance. It continues the readiness pass recorded
in `../ap-readiness-20261230/AP_READINESS_EVIDENCE.md`.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` |
| Candidate SHA | `7062c5c93c5f49123971c49907f59c504dd2b9a4` |
| Predecessor SHA | `54b22439d95420cacb46900f11d989d3050721a3` |
| Previous published candidate | `3e11af3` (unchanged as the base; no reset) |
| Production build | `BUILD_ID 6XN34Zj-uIqKW2iLdPhlA` |
| Preview | `http://127.0.0.1:3155` (serves that BUILD_ID in the rendered HTML) |
| Fixture | synthetic `SYN-INV-B-7301` / `SYN-WS-7301` — never `SYN-INV-A-1002` |

## 1. The readiness read that crashed the decision screen

`approvals-authority.spec.ts` intercepts every `/api/bff/**` path and answers the
unlisted ones with `[]`. The approvals page read that readiness body field by
field, so `target.invoice` was `undefined` and the screen threw. That test was
not weakened: the body is now validated against the published contract in
`readApprovalReadiness` and a body that is not the contract is *not known*.

- checks the two approval types, both `caller_status` / `configuration_status`
  strings and the `caller_authorities` list, including each authority row the
  limit label renders from;
- checks every gate the screen switches on (`can_approve`,
  `can_manage_approval_setup`, `mfa_step_up_required`, `rules_configured`
  boolean-or-null);
- a missing / wrongly typed answer becomes `block: "unknown"` — it is never
  "no rules configured", never a permission refusal, never a crash;
- the same body is reused by `apSetupSteps`, `approvalDecisionState`,
  `secondaryDecisionState` and `authorityLabel`.

Reject and return have their own readiness read (`secondaryDecisionState`): they
need permission and a fresh step-up, never a monetary approval limit.

## 2. One immutable decision attempt

`src/lib/approvalAttempt.ts` captures the decision when the confirmation opens
(workspace, user, invoice, workflow, step, record version, action, draft
comment). `attemptProblem` refuses the dispatch on any difference — a changed
amount or currency, another invoice, another tenant, another user, another step.

`src/lib/approvalReadback.ts` classifies exactly one step against the approval
record for its invoice: `pending` (may act again), `decided` (never replayed),
`missing` (nothing to retry), `unavailable` (controls stay locked). Only a
successful, awaited readback that still lists this exact step as pending
unlocks the controls.

- An explicit `?approvalStep=` outranks the stored selection; the stored
  selection outranks the queue's first row, and that first row is pinned once
  read so a background refetch cannot swap the invoice.
- A decision that did not answer, conflicted or was already decided is never
  replayed before the awaited readback of that exact step has come back.
- A failed or unreadable readback keeps Approve, Reject and Return disabled.
- The board is keyed on `workspaceId:userId`, so a workspace or session change
  remounts it and no draft or confirmation survives into another tenant.
- The setup link is the real authorised AP surface
  (`/dashboard/settings/ap-rules`); the step-up link is `/mfa?step_up=1`, which
  stores `invoiai:mfa-return-to` and returns to the same step and draft.

## 3. Focused browser coverage — `tests/e2e/approval-attempt.spec.ts` (8/8)

| # | Journey | Proves |
| --- | --- | --- |
| 1 | setup → exact draft → MFA refusal → same draft → explicit decision | setup link is the AP rules surface; Reject/Return stay open without a monetary limit; the 403 step-up goes to `/mfa?step_up=1`; the draft and step come back; the second decision is explicit |
| 2 | requested step left the queue | named, never swapped for another invoice |
| 3 | tenant switch | no draft and no bound step cross tenants; each tenant keeps its own attempt |
| 4 | lost response | named as transport, not permission; locked until readback; one request only |
| 5 | stale version (409) | own message, not replayed, re-read before another action |
| 6 | failed readback (503) | controls stay locked; a second queue row does not unlock it |
| 7 | already decided (409) | readback says decided, never replayed |
| 8 | 320px board | no horizontal overflow (measured `scrollWidth - innerWidth <= 1`) |

Companion specs, unchanged and re-run against the same build:
`approvals-authority.spec.ts` **4/4**, `approval-identity.spec.ts` **5/5**.

## 4. Captures — 12 frames at 1440×900, 390×844, 320×720

Four states of the same board per viewport (fixture-backed, `networkidle`, no
live provider):

| State | What it shows |
| --- | --- |
| `setup` | no monetary authority: Approve closed, Reject/Return open, "Configure approval rules" → `/dashboard/settings/ap-rules` |
| `confirm` | the confirmation group with the exact bound draft and "Confirm approval" |
| `locked` | the failed-readback lock: red state notice, Retry, Approve disabled |
| `missing` | the requested step is gone, and no other invoice takes its place |

Every frame measured `horizontal_overflow_px: 0` and `page_errors: []`
(`capture-receipts.json`, per-frame SHA-256). Frames were inspected on the build
at 3155.

## 5. Gates (this pass, on the committed candidate)

- `npx tsc --noEmit` — **0**.
- `npm run lint` — **0 errors**, 60 warnings (all pre-existing in untouched files).
- Focused unit: `approvalReadiness` 19/19, `approvalAttempt` 6/6,
  `approvalReadback` 6/6, `approvalBinding` 7/7, `apSelection` 26/26,
  `response-validation` 3/3 — **67/67**.
- Focused browser: **17/17** (8 + 4 + 5) on `BUILD_ID 6XN34Zj-uIqKW2iLdPhlA`.
- `npm run build` — exit 0.
- No broad suite re-run, no production, no live provider, no spending.

## 6. Not done

- The owner's `SYN-INV-A-1002` pending invoice was not read or decided.
- Visual appearance is the approved board, unchanged: no token, layout or
  styling change was made. A pre-existing cosmetic detail remains — the
  read-only "Invoice / workflow version" input clips its placeholder at 320px
  (`overflow: 0` on the page overall). It is recorded here, not restyled.
- Backend acceptance of the readiness contract stays with Kevin.
