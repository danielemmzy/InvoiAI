# READY-03A / READY-03B — producer evidence (1 Jan 2027)

FreePi 1 producer evidence on `rehearsal/v3-3-final`. Independent review belongs
to Kevin; this file is not acceptance. It continues the lock-closure pass
recorded in `AP_ATTEMPT_EVIDENCE.md` and answers Kevin's independent READY-03A
and READY-03B findings on published commit `3a4208d`.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` |
| Implementation SHA | `ee12da4ce7199ea4f91bff5ab55795a49609cb6c` |
| Reviewed predecessor | `3a4208d68a5b0a7f535ec5d48b4846ca5e8c461f` |
| Published on | `origin/preview/v3-3-final` (fast-forward, **not main**) |
| Production build | `BUILD_ID kek2OtD_29CR3nSZWg4LB` |
| Preview | `http://127.0.0.1:3157` — serves that BUILD_ID in the rendered HTML |
| Fixture | synthetic `SYN-INV-B-7301` / `syn-ws-7301` — never `SYN-INV-A-1002` |

Kevin's READY-03A/B findings were read from the review space. The page is
auth-gated and client-rendered, so the findings were worked from the text of
the request; nothing was inferred beyond what it states.

## READY-03A — the lock lifts on the server's answer only

`settleDispatch` (`frontend/src/lib/approvalAttempt.ts`) now has exactly two
ways out, and both of them are the server's statement:

| Answer | Evidence it requires |
| --- | --- |
| `settled` | the approval record itself carries a decision for this exact step, or the step is no longer part of the record |
| `refused` | the server answered this exact attempt with a typed client refusal (a 4xx that is not 408 or 429) |

Removed: the whole `not-admitted` branch. A pending readback no longer releases
anything, however often it is read, because the record saying *the step is still
awaiting a decision* is a statement about the step and not about the attempt of
ours — it is the client doing the server's reasoning. Also removed with it: the
`QueueVerdict` / `inspectFreshQueue` machinery, which only existed to support
that inference.

Not a refusal, and therefore still locked:

- a client timeout, a lost response, an aborted request (no response at all);
- a reload or a background refetch in the middle of the request;
- a pending readback, an unreadable readback and a malformed record;
- a `5xx`, including a typed `503 AP_APPROVAL_SERVICE_UNAVAILABLE` — the service
  may have committed before it failed;
- a `408` or `429`, which is a request that was not processed;
- a `2xx` reported success, which is settled by the record and by nothing else.

A typed `4xx` does end the attempt: `decisionRefusalIsDefinitive`
(`frontend/src/lib/approvalReadiness.ts`) is the one place that decides it, it
is a statement about that exact attempt only (the record for it is cleared by
identity, not the whole step), and the MFA step-up refusal path still returns
the operator to the same step with the same draft.

### The misleading pending message is gone

`approvalReadback.ts` no longer tells the operator "Your decision was not
recorded … you can make it again". A pending record now reads:

> This step is still awaiting a decision. That does not say whether the last
> attempt was recorded, so the controls stay locked until the server answers.

The readback test now asserts that the pending detail does **not** match
`/not recorded/` and does **not** match `/make it again/i`.

### The regressions that expected Approve to re-open are corrected

Three browser journeys asserted the old inference and now assert the new rule:

| Journey | Was | Now |
| --- | --- | --- |
| a lost response does not unlock the controls | Approve and Reject enabled after an aborted decide | all three actions stay disabled; `you can make it again` is asserted absent |
| a lost response stays locked across a reload until the record answers | Approve enabled once the record could be read and answered *pending* | stays disabled while pending; only the record carrying a decision settles it |
| an unresolved dispatch survives a reload in the middle of the request | Approve enabled before the held request was released | disabled while the original request is unreleased, and still disabled after it is released and reports success |

No assertion was weakened and no journey was deleted; `a stale version is
refused once and never replayed` still ends with Approve re-enabled, because a
typed `409 AP_APPROVAL_VERSION_CONFLICT` is now the single case that releases.

## READY-03B — one atomic claim per step, across already-open tabs

The module-local `Set` is no longer the fence. `claimDispatch`
(`frontend/src/lib/approvalAttempt.ts`) is now async and takes the claim on the
**shared dispatch record**:

1. it runs inside one exclusive cross-tab lock
   (`navigator.locks.request("invoiai.approval-dispatch.claim:<key>", {mode:"exclusive"})`)
   where the browser has one;
2. inside it the store is read **afresh and validated** — a store that cannot be
   read yields no claim at all, so the tab fails closed;
3. a record already present for this exact attempt key, or for the same step
   under any action or version, refuses the claim;
4. the record is written with a unique value, then **read back**: a tab that
   reads its own value back owns the claim, a tab that reads somebody else's
   value stops and dispatches nothing;
5. the record is written **before** the request leaves the browser, so a refused
   claim is a proven attempt and not a coincidence of timing.

Where `navigator.locks` does not exist the claim falls back to the same
write-and-read-back comparison, which fails closed when it detects the write it
made is no longer the one stored.

Unrelated unresolved attempts are preserved: the write is a fresh read-merge-
write through `recordStore`, so another step's or another invoice's record is
kept and never overwritten with a stale snapshot, and an exact attempt identity
is never replaced — the loser of a claim writes nothing at all.

The local Set remains, renamed: `markDispatchInFlight` / `isDispatchInFlight`
only answer, for the reconciliation of one exact record, whether a request of
*this* tab is still on the wire. It is not a fence and it is not a claim.

The refusal the operator reads is now accurate:
"A decision for this step was already sent from this browser and has not been
settled yet. Nothing more was sent — check the current state of the step."

### Deterministic regressions for both shapes Kevin named

| Journey | Proves |
| --- | --- |
| two tabs that both rendered an enabled Approve send exactly one decision | both tabs open the same step and confirm in the same moment, with the decide route held open; exactly one decision reaches the server, one record exists, the losing tab reads the winner's value back and says so |
| a decision still waiting on the server is claimed once and never re-sent from another tab | the second tab is opened before any record exists (the stale rendered button), the first tab's request is held on the server, the second tab's confirm is refused and sends nothing, and nothing is re-sent when the server finally answers |

Both hold the decide route on a promise, not on a clock, so neither depends on
a delay being long enough.

Unit coverage added in `approvalAttempt.test.ts`: a second claim on the same
attempt is refused and the record proves who won; an unrelated attempt on
another step is untouched by it; a tab that loses the write race reads the
winner's value and does not dispatch; the claim is taken inside the exclusive
lock; the in-flight signal is tracked and is not a claim.

## Backend dependency — unchanged, and failed closed

Nothing was invented. The definitive decision-status contract asked for in
`FREEBUFF_BACKEND_DEPENDENCY.md` has **not** been answered by the backend, so:

- the frontend does not fake a `decision_in_progress` / `recorded |
  not_recorded | in_progress` field;
- the inference that used to stand in for it is deleted rather than tuned;
- the lock therefore fails closed on every ambiguous outcome — the operator is
  not told an attempt can be repeated until the server says so.

The synthetic Tenant B pending fixture is still the blocker for the contained
journey: `:3141` (the contained frontend) is not running, so no contained run
was attempted and **no live acceptance is claimed**. `:8897` answers `/health`
but that alone reaches no decision stage. The owner's `SYN-INV-A-1002` was
neither read, decided nor replayed by any of this work.

## Gates on this candidate

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 |
| `npm run lint` | 0 errors, 60 pre-existing warnings (unchanged) |
| `npm test` (whole unit suite) | **720/720** |
| Focused unit (readiness, attempt, readback, binding, apSelection, response-validation, recordStore, safeState) | **92/92** |
| Focused browser (`approval-attempt` 21, `approvals-authority` 4, `approval-identity` 5) | **30/30** |
| `approval-attempt` `--repeat-each=2` | **42/42** (no flakes) |
| `npm run build` | exit 0, `BUILD_ID kek2OtD_29CR3nSZWg4LB` |
| Captures 1440 / 390 / 320 | 12 frames recaptured, 0 horizontal overflow, 0 page errors |

The browser lane ran against the production build serving
`http://127.0.0.1:3157` after that BUILD_ID was confirmed in the rendered HTML.

## Preserved

The readiness checklist and its real settings links
(`/dashboard/settings/organization-access`, `/dashboard/settings/ap-rules`),
the MFA return path with the same step and the same draft, Reject/Return as
separate from a monetary limit, per-step draft restoration, the shared
safe-state idle window and logout behaviour, and the 320px invoice identity
fields are all covered by the journeys above and unchanged.

## Not done

- No production, no shared `:8812`, no live provider, no spending, no migration.
- No approval-limit auto-grant, no permission expansion.
- No main merge. No reset, reclone or discarded work.
- Backend acceptance of the readiness and decision contract stays with Kevin.

---

# READY-03A / READY-03B — correction pass (1 Jan 2027, second entry)

This entry continues the pass above after the session was interrupted at the
focused unit run. Nothing was reset or re-implemented; the work in flight was
recovered from the working tree and finished.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` |
| Correction commit | `83bf7cf` (parent `b7a2068`) |
| Files | `frontend/src/lib/approvalAttempt.ts`, `frontend/src/lib/approvalReadiness.ts`, `frontend/src/lib/approvalAttempt.test.ts`, `frontend/src/app/dashboard/approvals/page.tsx` |
| Published on | `origin/preview/v3-3-final` (fast-forward, **not main**) |

## What the correction changed

### READY-03B — one step-wide claim authority, and it fails closed

- The cross-tab lock is the **step's**, not the attempt's:
  `dispatchStepLockName({workspaceId,userId,documentId,workflowId,stepId})`.
  Approve, Reject, Return and every record version of one step queue behind the
  same lock, so two tabs that rendered different actions or different versions
  of the same step cannot each take their own.
- `claimDispatch` refuses with `no-coordination` when the browser has no
  `navigator.locks` or the lock cannot be taken. The write-and-read-back
  fallback is gone: it was never atomic, so it is not a substitute for a lock,
  and the screen now says so instead of pretending to coordinate.
- Ownership of a claim is proved by `claimOwnedBy` — the nonce **and** the whole
  attempt identity (tenant, caller, invoice, workflow, step, version, action) at
  the key that was written.
- `updateDispatchState` and `clearDispatch` are async and run inside the same
  step lock, re-reading the record they move: a stale snapshot never replaces
  another tab's attempt, and a state change or a removal for an attempt that is
  no longer in the slot does nothing (`sameDispatchIdentity`).
- The claim record is still written before the request leaves the browser, and
  unrelated records — another step, another invoice — are untouched.

### READY-03A — only a contract-proven refusal releases the exact attempt

`decisionRefusalIsDefinitive` (`frontend/src/lib/approvalReadiness.ts`) no
longer treats "any 4xx that is not 408/429" as a refusal. It requires a status
in 4xx **and** one of the published no-effect codes:

`AP_APPROVAL_CONFIGURATION_MISSING`, `AP_APPROVAL_AUTHORITY_INSUFFICIENT`,
`AP_APPROVAL_SOD_DENIED`, `AP_APPROVAL_VERSION_CONFLICT`,
`AP_APPROVAL_ALREADY_DECIDED`, `MFA_STEP_UP_REQUIRED`.

Everything else keeps the lock: an untyped 401/403/404/422, a 408, a 429, a
5xx (including `AP_APPROVAL_SERVICE_UNAVAILABLE`), a timeout, an abort and a
lost response. `MFA_STEP_UP_REQUIRED` still returns the operator to the same
step with the same draft.

### The claim is awaited, so the bound context is read again

`revalidateAfterClaim` re-reads the whole bound context immediately before the
dispatch: the attempt rebuilt from the live row, the workspace epoch captured
before the claim, and whether the screen still offers this exact action. Any
difference refuses and **gives the claim back** (nothing was sent, so the claim
must not lock the step). New refusal text: `authority-changed`.

## Gates on the correction commit

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 |
| `npm run lint` | 0 errors, 60 warnings (unchanged from `ee12da4`) |
| `npm test` (whole unit suite) | **724/724** (720 + 4 new) |
| Focused unit (readiness, attempt, readback, binding, apSelection, response-validation, recordStore, safeState) | **96/96** |
| `npm run build` | exit 0, `BUILD_ID liQJJiRYyrTp3SVU7eGS2` |
| Browser lane (approval-attempt 21, approvals-authority 4, approval-identity 5) | **not re-run to a pass — see below** |

### Browser lane — why it is not claimed here

The lane was launched against `:3157` in the middle of the preview recovery
coordination (`/home/developer/invoiai-v3-handoff/contracts/PREVIEW_RECOVERY_COORDINATION_20270101.txt`).
A production build had already replaced `.next` while the old server process
was still the listener on that port, so the served HTML referenced chunks the
running process did not have and every page in the lane rendered only the shell:
29 of 30 failed with `element(s) not found` / click timeouts, not with a
behavioural assertion. That is an artifact of rebuilding under a running server,
not a result about this code.

FreePi 1 has acknowledged the coordination note
(`PREVIEW_RECOVERY_FREEPI1_ACK_20270101.txt`), holds `.next` unchanged and does
not restart `:3157` itself. **The 30/30 browser evidence on `ee12da4` stands as
the last valid browser evidence for this file; no browser pass is claimed for
`83bf7cf` until the lane is re-run after the port is released.**

## Finding handed back, not fixed here

`src/app/dashboard/document/[id]/ap-processing/page.tsx` decides a step through
`decideApproval.mutateAsync` with no claim, no cross-tab lock and no dispatch
record — only the rendered `isPending` button and the invoice-binding verdict.
That is a second decision surface that does not go through the READY-03B
mechanism. It is outside the corrections requested on `b7a2068` and is reported
rather than changed here, because changing it means moving that screen's
decision path onto the shared claim-and-settle rule and re-baselining the
`approval-identity` journeys. Recommended as the next unit of work.

## Still blocked on the backend

- The definitive decision-status contract in `FREEBUFF_BACKEND_DEPENDENCY.md`
  is still unanswered: the six codes above are the published contract, and no
  `decision_in_progress` / `recorded | not_recorded | in_progress` field is
  invented.
- The synthetic Tenant B pending fixture is still missing, so the one
  authorized synthetic decision journey could not be run. Nothing was decided,
  read or replayed on `SYN-INV-A-1002`, no production, no `:8812`, no provider,
  no spending.
