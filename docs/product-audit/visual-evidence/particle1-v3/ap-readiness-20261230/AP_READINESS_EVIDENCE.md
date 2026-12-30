# AP setup readiness and approval errors — producer evidence (30 Dec 2026)

FreePi 1 producer evidence. Independent review belongs to Kevin; this file is not
acceptance. Branch `rehearsal/v3-3-final`, commit `4cba04d`, build
`E_xh8ysw737tzmwE2qN1K`.

## Backend contract identity (verified from the running process)

| | |
| --- | --- |
| `GET http://127.0.0.1:8897/health` | `{"status":"healthy"}` |
| Served OpenAPI | **246 operations / 213 paths / 182 schemas** |
| `GET /api/v2/approvals/readiness` | present |
| `POST /api/v2/approvals/{step_id}/decide` | present |

Matches the published contract manifest exactly. No endpoint was invented: the
client calls only `/approvals/readiness` (new) and the existing decide route.

## What was added

| File | Purpose |
| --- | --- |
| `src/lib/approvalReadiness.ts` | typed read model, `apSetupSteps`, `approvalDecisionState`, `decisionErrorGuidance`, `authorityLabel`, `decisionErrorCode` |
| `src/lib/approvalReadiness.test.ts` | 12 focused cases |
| `src/api/approvals.ts` | `approvalsApi.readiness()` (`GET /approvals/readiness`) |
| `src/hooks/useApprovalsInsightsPO.ts` | `useApprovalReadiness()`; the decision mutation invalidates readiness |
| `src/components/stitch/ap/ApSetupChecklist.tsx` | the post-creation checklist |
| `src/app/dashboard/page.tsx` | renders the checklist on Home |
| `src/app/dashboard/approvals/page.tsx` | decision gating, authority line, typed error panel |

## Behaviour, as measured on the running preview

`readiness` returned for the synthetic owner:

```json
{ "currency": "USD", "can_approve": true, "can_manage_approval_setup": true,
  "approval_ready": true, "mfa_step_up_required": true, "rules_configured": false,
  "invoice": { "configuration_status": "configured", "workspace_authority_count": 1,
               "caller_status": "ready",
               "caller_authorities": [{ "currency": "USD", "limit_amount": "500.0" }] },
  "payment": { "configuration_status": "missing", "workspace_authority_count": 0,
               "caller_status": "missing_configuration", "caller_authorities": [] } }
```

Home (`/dashboard`) then showed exactly the two relevant steps, both linking to
the rules area:

- `rules` — "Set up approval rules" → `/dashboard/settings/ap-rules`
- `payment_authority` — "Add payment approval authority" → `/dashboard/settings/ap-rules`

No invoice-authority step, because the server says invoice authority is
configured. `rules_configured: false` was shown as a step; `null` never is
(unit-tested).

`/dashboard/approvals` at 1440 and 390:

- Reject / Return for correction / Approve are **disabled** — `mfa_step_up_required`
  is true for this caller — with the notice "Verify your authenticator again to
  approve an invoice. Your place in the queue is kept." and the Verify link.
- "Your approval limit: USD 500.0" states the caller's own authority.
- The owner's pending invoice was **not** approved: no decision was submitted.

## Error mapping (unit-tested, one message per published code)

`AP_APPROVAL_CONFIGURATION_MISSING` (409, Configure CTA only when the caller can
manage setup), `AP_APPROVAL_AUTHORITY_INSUFFICIENT` (403, ask an owner/admin to
set or raise the limit), `AP_APPROVAL_SOD_DENIED` (403, policy explained, no
retry), `AP_APPROVAL_VERSION_CONFLICT` (409, reload the invoice), 
`AP_APPROVAL_ALREADY_DECIDED` (409, reload the queue, never replay),
`AP_APPROVAL_SERVICE_UNAVAILABLE` (503, keep the note, re-read, retry),
`MFA_STEP_UP_REQUIRED` (403, verify and come back). A generic 403 maps to a
permission message and is asserted never to claim the rules are missing.
Conflict, already-decided and unavailable all re-read the queue before another
action is allowed.

## Gates

`tsc --noEmit` clean · `eslint` 0 errors on the touched files ·
`node --test approvalReadiness confirmedTotal v3Navigation` **32/32** ·
one production build · preview 200, public edge 200 ·
anonymous `GET /api/bff/approvals/readiness` → **401**.

## Not done / blockers

- **Context preservation through settings and MFA** (`invoice_id`, `workflow_id`,
  `step_id`, draft comment) is not yet wired end to end on this pass: the gates
  above cover the readiness read, the gating and the error mapping only. The
  return path still falls back to `returnTo` as before.
- **Mobile picker / aggregate checks** carried over from the previous round are
  unchanged and were re-verified earlier at `97f2b65`.
- **Focused end-to-end scenario** (setup → configure → return → MFA → explicit
  approval on synthetic fixtures, with negative permissions, tenant switch and
  duplicate-effect cases) was not executed in this pass; the owner's expired
  step-up for `SYN-INV-A-1002` remains the published blocker on the backend side.
