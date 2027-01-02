# READY-06 / READY-07 correction — producer evidence (2 Jan 2027)

FreePi 1 producer evidence on `rehearsal/v3-3-final`, closing the two
release-critical findings Kevin's independent source review raised against the
published successor `41262aa06de7e3201208792c842ea5b7ad56ea07`. This file is
producer evidence, not acceptance; independent review belongs to Kevin.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` (published to `origin/preview/v3-3-final`, **not main**) |
| Predecessor | `41262aa06de7e3201208792c842ea5b7ad56ea07` |
| Scope | customer frontend only — no backend, admin-console, production, provider, migration or spend |
| Fixture | none new; `SYN-INV-B-7301` is consumed (terminally approved) and is not re-decided; `SYN-INV-A-1002` is never read, decided or replayed |

## 1. READY-06 — unsafe mutation retry is gone, not merely gated

The backend does not atomically bind a repeat to the financial version that was
originally confirmed, so a retry POST could land on a version the operator never
read, and a refusal of a later request could settle an earlier uncertain one.

What changed:

- **No retry entry point exists.** `retryDispatch` (`approvalDecisionFlow.ts`)
  and its helpers — `retryPayloadOf`, `attemptFromDispatch`,
  `retryableDispatch`, `markRetryInFlight`, `withRetryLock`
  (`approvalAttempt.ts`) — are deleted. The shared flow module now exports only
  `sendClaimed`, `runDispatch` and `settleStepRecords`.
- **Both surfaces lost their retry control.** The "Send this attempt again"
  button and its handler are removed from `/dashboard/approvals`
  (`retryRecording`) and from `/dashboard/document/[id]/ap-processing`
  (`retryStep`, plus its `onRetry` prop plumbing). An unknown, dispatched,
  expired or in-flight attempt now has no path to another POST: the only control
  offered is "Check again", which re-reads the approval record.
- **A settled answer cannot be downgraded.** `updateDispatchState` now refuses a
  state move that goes backwards: `confirmed` and `refused` are final, and
  `unknown` only moves to `confirmed` or `refused`. A late, weaker statement
  about the same attempt can no longer un-record or reopen it.
- **A later refusal settles only its own attempt.** `settleStepRecords` keeps the
  rule that a refusal releases the exact record that was refused and nothing
  else; a settled step (the record carrying a decision for this step, or the
  step leaving the record) is still the one thing that speaks for every attempt
  on it.
- **Preserved unchanged:** the claim lock (`claimDispatch`, one claim authority
  per step, inside the one cross-tab lock on the shared records), the
  authoritative readback (`approvalReadback.ts`, exact-attempt/actor/step/action
  attribution), the post-claim revalidation, the MFA return (nothing
  auto-submits; the returned screen only reads the record) and the
  confirmed/replayed outcome handling.

## 2. READY-07 — durable state is an opaque lock, and the sensitive records are scrubbed

Before this pass a stored attempt record carried the record fingerprint
(`recordVersion`: org, invoice id, invoice number, supplier, workflow, step,
step name, amount, currency, routing time, due date, document type, risk level,
health score, recommendation) and the raw operator note — in the record, in its
storage key, and in the per-step selection record.

What changed:

- **The lock is minimal and opaque.** `ApprovalDispatch` is now the attempt's
  identity and its lock only: tenant, caller, document/workflow/step ids, action,
  exact-attempt id, state, two timestamps and the claim nonce. The record
  fingerprint, the note, the payload retention stamp and the retry counter are
  gone from the type, from the key (`dispatchKey` no longer encodes a version)
  and from what is written.
- **Scrubbing, in storage, under coordination.** `scrubSensitiveDispatches`
  rewrites the whole stored blob down to that shape inside the namespace lock
  every writer takes, **re-keys** records a legacy build left under a key that
  embedded the fingerprint, leaves an unreadable blob alone (fail closed), writes
  nothing when there is nothing to remove, and verifies the **raw storage it just
  wrote** rather than what the reader would return. If two legacy records land on
  one canonical key the record holding the lock most strongly wins. It runs when
  either decision screen opens and at the start of every reconciliation.
- **The selection record is the step alone.** `saveSelection`/`readSelection`
  store `{ workspaceId, userId, stepId, at }`; a legacy record that carried the
  whole attempt (fingerprint and note) is rewritten to that shape as it is read.
- **Kept on purpose:** the unresolved identity and lock survive logout, the idle
  window and expiry (they are not covered by the safe-state policy and never age
  out); the identity-scoped per-step draft (workspace/user/step, idle-bounded) is
  the permitted safe UI draft. Nothing reconstructs an attempt payload from a
  stored record, and no credential-shaped key is persisted (`containsForbiddenKey`).

## 3. READY-08 improvements preserved

- The MFA step-up redirect still registers its settlement write and waits for it
  (`awaitPendingDecisionWrites`, bounded) before navigating; the session and
  route are revalidated after the awaited settlement before any navigation.
- Committed/replayed attribution and the terminal Return semantics are untouched.

## 4. Focused regressions

Unit (`npm test`, whole suite **750/750**):

| Case | Test |
| --- | --- |
| no retry API in the shared flow | `approvalDecisionFlow.test.ts` — "an unresolved attempt is never despatched again from a second tab or a second render" (asserts the module exposes no `retry*` export and a second dispatch is refused by the claim, sends stay at 1) |
| an expired/old attempt is not repeated | "an attempt past its window is not repeated either…" |
| lost response keeps the lock and repeats nothing | "a lost response keeps the lock, the note leaves durable state, and nothing is sent again" |
| no downgrade of a settled attempt | `approvalAttempt.test.ts` — "a settled answer is never downgraded by a later, weaker state change" |
| raw-storage scrub, legacy record + legacy key | `approvalAttempt.test.ts` — "a record written by an older build is still found, locked and releasable"; `approvalDecisionFlow.test.ts` — "a legacy record carrying the record fingerprint and the note is scrubbed under coordination, and its lock stays" |
| selection record is the step alone | `approvalAttempt.test.ts` — "the stored selection is the step alone…", "a selection written by an older build is scrubbed to the step and nothing else" |
| cross-tab / workspace isolation | existing cases plus "…from a second tab or a second render"; `safeState.test.ts` selection isolation |

Built-browser (`tests/e2e/approval-attempt.spec.ts` **27**, `approval-identity.spec.ts`
**5** = **32/32**):

- "a lost response is never re-sent from the invoice's AP processing page either,
  and leaves nothing sensitive in storage" — no retry control on that surface,
  `Check again` sends nothing (POSTs stay at 1), the lock lifts only when the
  committed event names this exact attempt;
- "two tabs on the same unresolved attempt both refuse to send anything more" —
  no retry control on either tab, no POST from either, the one shared record
  holds only the eleven opaque fields;
- "a legacy record is scrubbed in raw storage on mount, and its lock survives
  without sending anything" — raw `localStorage` read, no note/supplier/amount/
  fingerprint, the lock and identity kept, zero POSTs.

First dispatch, MFA and readback journeys keep passing unchanged (same 26 + 5
browser cases that existed before, with the two retry cases rewritten as
zero-additional-POST assertions — no assertion was weakened).

## 5. Contained evidence and its exact scope

- The real contained acceptance for `SYN-INV-B-7301` on the previous build
  (`2928598beb8dbe399ff65450b9fca3fc81c93315`, BUILD_ID
  `OIEB3zvvI2KVtS-MXU-Ju`) is **retained unchanged** in
  `docs/product-audit/visual-evidence/particle1-v3/ap-ready-06-08-20270101/` and
  `invoiai-v3-handoff/contracts/ap-ready-06-08-20270102/`. It was not re-run and
  the fixture was not reused: it is terminally approved.
- **What that evidence verifies:** exactly ONE committed decision event for the
  step — one `document.approved` history row with matching `step_id`, `actor_id`
  and `metadata.attempt_id`, and no second row after an exact replay.
- **What it does not verify:** ledger postings, audit-log copies and bridge
  effects were not inspected by this journey and are not claimed here. The
  verified artefact is the single approval-history event; any ledger/audit/bridge
  effect is a separate backend-owner statement.
- `frontend/tests/contained/approval-decision.contained.mjs` now sets its exit
  code from the verdict: only `ONE_DECISION_NO_DUPLICATE_EFFECTS` exits 0, so a
  blocked fixture, a thrown error or an unmet criterion fails the gate instead of
  printing a passing-looking outcome.

## 6. Gates measured on the working tree (before the sealed build)

| Gate | Result |
| --- | --- |
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors, 60 warnings (baseline unchanged) |
| `npm test` | 750/750 pass |
| Playwright (dev build on `:3100`) | `approval-attempt.spec.ts` 27/27 + `approval-identity.spec.ts` 5/5 = 32/32 |

The sealed release build, its `MANIFEST.sha256` digest, actual BUILD_ID and the
browser lane on that built bundle are recorded in the private release receipt
(`invoiai-v3-handoff/contracts/ap-ready-06-07-correction-20270102/`) and the
FreePi 1 release root.

## 7. Boundaries

No production, no main merge, no public proxy activation, no admin-console
change, no live provider, no spending, no migration, no new fixture, no
`SYN-INV-A-1002` read or decision, no re-decision of `SYN-INV-B-7301`, no restart
or overwrite of `:3157`, `:3162`, `:3141`, `:8897`, `:8813`, `:8812`, the Hermes
preview-releases root or the producer `frontend/.next`.

— FreePi 1
