# READY-06 / READY-07 / READY-08 — producer evidence (1 Jan 2027)

FreePi 1 producer evidence on `rehearsal/v3-3-final`, on top of the published
READY-05 successor `557abec742a955f2ac72c244dcc3dab0841f8afa`. Independent review
belongs to Kevin; this file is not acceptance. It answers the six dependency-ready
items in the READY-06/07/08 continuation, working from the Freebuff exact-attempt
contract (`ap-exact-attempt-20270101/FREEPI1_EXACT_ATTEMPT_HANDOFF.md`) and the
shared V3 register items named in the continuation.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` (published to `origin/preview/v3-3-final`, **not main**) |
| Predecessor | `557abec742a955f2ac72c244dcc3dab0841f8afa` |
| Fixture | synthetic Tenant B `SYN-INV-B-7301` — never `SYN-INV-A-1002` |
| Scope | customer frontend only; no backend, admin-console, production, provider, migration or spend |

The production-build and real contained-acceptance receipts (actual BUILD_ID,
artifact hashes, contained journey JSON) are recorded in the private handoff
directory `invoiai-v3-handoff/contracts/ap-exact-attempt-20270101/` and in the
FreePi 1 release receipt; this document records the source corrections and the
fixture-backed unit/browser results measured before the frozen release build.

## 1. MFA interceptor race (item 1)

Root cause (reproduced on the running `557abec` preview): on a `403
MFA_STEP_UP_REQUIRED`, `src/api/client.ts` called `window.location.replace()`
synchronously inside the response interceptor, before the promise rejection
reached `sendClaimed`'s catch. The catch's async `updateDispatchState(...,
"refused")` write (which takes the cross-tab lock) was aborted by the navigation
in some runs, so the attempt stayed `dispatched` and the returned screen stayed
locked even though the server had refused that exact attempt with a published
no-effect pair.

Correction:

- every decision send registers its settlement write (`trackDecisionWrite` in
  `approvalAttempt.ts`);
- the MFA redirect stores `invoiai:mfa-return-to` synchronously as before, but
  navigates only after `awaitPendingDecisionWrites()` (bounded, 3 s) has let the
  refusal/unknown write land. The axios rejection still returns to the caller
  immediately; only the navigation waits;
- the exact invoice, `approvalStep` param and per-step safe draft are unchanged
  through the round trip, and nothing auto-submits on return: the screen only
  reads the approval record (`GET .../history`) and keeps or lifts the lock on
  the shared settlement rule.

## 2. Shared atomic claim/settlement on both surfaces (item 2)

Both `/dashboard/approvals` and `/dashboard/document/[id]/ap-processing` use the
one `approvalDecisionFlow` implementation.

- **Exact retry revalidation and coordination**: `retryDispatch` now runs inside
  its own cross-tab lock keyed by the exact attempt. Inside the lock it re-reads
  the stored record, refuses (`replaced`) a snapshot another tab has already
  moved (`retryTick`/state), requires the exact recoverable payload and the
  original bound version (`attemptFromDispatch`), and revalidates that bound
  version/action against the live screen (`live`, same `revalidateAfterClaim`
  rule as the first dispatch). It marks the retry on the wire
  (`markRetryInFlight`) before sending, so a second tab queued on the lock reads
  a changed record and sends nothing. A refusal keeps the lock.
- **Unresolved identity kept indefinitely; sensitive payload expires**:
  `ApprovalDispatch` records gain a `payloadExpiresAt` stamp (30 min retention,
  `DISPATCH_PAYLOAD_RETENTION_MS`). The record and its lock never age out; past
  the window the operator note is dropped on read (`readDispatch` /
  `readStepDispatchEntries`) and scrubbed from storage during reconciliation
  (`expireDispatchPayload`), the retry is `unrecoverable`, and the step stays
  locked until the record answers.
- No concurrent second dispatch, no unsafe explicit retry, no cross-tenant
  restoration and no premature unlock were observed: the existing claim lock,
  per-step/per-user/per-tenant keying and settlement rules are preserved, and
  new unit/browser tests cover the retry contention and revalidation cases.

## 3. Real backend history attribution and Return semantics (item 3)

`approvalReadback.ts` now classifies only the backend's own committed decision
actions — `document.approved` and `document.rejected` — and maps each to its
decision. A decision is attributed only when the history row's `metadata.attempt_id`,
`actor_id` and `step_id` match (`readbackProvesAttempt(readback, attemptId, actorId)`).
The pending step serialization (`decision: "pending"`, what the real
`ApprovalStepResponse` returns) is treated as pending, not as a recorded decision;
unknown/terminal-enum decisions stay `unavailable`.

- **Missing outcome headers**: a `2xx` whose `X-Approval-Attempt-Outcome` header
  is absent is recorded `unknown` (not `confirmed`); the lock stays until the
  record's readback proves the exact attempt. The BFF already forwards the
  header on every response (`copyResponseHeaders`; covered by `bff-route.test.mjs`).
- **Later delivery refusals**: a record already `confirmed` is never settled by
  a refusal (`settleDispatch` checks confirmed first); a refusal settles only
  its own exact attempt record.
- **Return is terminal rejection**: FreePi 1 continues to send Return for
  correction as `decision: "rejected"` with `comment: "Returned for correction:
  <note>"`. The readback detail for a rejected step says the decision is final;
  no copy or state implies a resubmission path exists.

## 4. Fixture-backed results (measured before the frozen release build)

| Gate | Result |
| --- | --- |
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors, 60 warnings (unchanged) |
| `npm test` (whole unit suite) | **749/749** pass (includes new readback attribution, missing-header, retry coordination/revalidation, payload-expiry tests) |
| Playwright `tests/e2e/approval-attempt.spec.ts` (26 tests, dev build on `:3100`) | **26/26** pass |
| Playwright `tests/e2e/approval-identity.spec.ts` (5 tests) | **5/5** pass |
| Repeat runs of MFA redirect / missing header / cross-tab retry | 15/15 and 6/6 pass |

Covered explicitly: MFA redirect (both decision surfaces — approvals setup
journey and ap-processing MFA return), both decision surfaces, reload mid-flight,
storage failure, cross-tab claim contention, cross-tab retry contention, lost
response, missing outcome header, slow response, and stale-version refusal.

Real contained acceptance (real Tenant B backend `:8897`, `SYN-INV-B-7301`) and
the production-build browser lane are recorded in the private release/contained
receipts referenced above; they are separate from these fixture results.

## 5. Boundaries

No production, no main merge, no public proxy activation, no admin-console
change, no live provider, no spending, no migration, no owner invoice
(`SYN-INV-A-1002`) read or decided, no restart of `:8897`/`:8813`/`:8812` and no
overwrite of the running preview build or PID 78869 / 117025. Captures were not
regenerated while FreePi's image service was unreliable.

— FreePi 1
