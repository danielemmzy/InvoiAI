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

---

## Pass 2 — READY-03 closure and READY-04 (31 Dec 2026, continued)

Continues the immutable-attempt pass. All work is on `rehearsal/v3-3-final`;
nothing was reset, recloned or merged to main.

### READY-03 — what was closed or hardened

| Requirement | Where | Proof |
| --- | --- | --- |
| Dispatch/uncertainty record written **before** the POST | `approvalAttempt.recordDispatch` + the commit path | unit `approvalAttempt.test.ts`; browser `a lost response does not unlock the controls` |
| Synchronous duplicate fence | `claimDispatch` (module-level set, checked and written synchronously) | unit; browser `a rapid double click dispatches exactly one decision` |
| Lock restored across reload, navigation, A→B→A, MFA | `dispatchRead` + the reconcile effect keyed on the step | browser `a lost response stays locked across a reload…`, `an unresolved attempt keeps its lock across another step and back`, `setup → exact draft → MFA refusal` |
| **Fail closed on a storage error** | `recordStore.readable()` + `dispatchStoreReadable` + `dispatchUnreadable` in the board | unit `an unreadable store is not the same as an empty one`; browser `a browser that cannot read its decision records stays closed` |
| Authoritative exact workflow/step/version + final outcome before retry | `classifyStepReadback` (document, workflow, step, decision, active workflow, current stage) | unit `approvalReadback.test.ts`; browser stale-version / already-decided / malformed-history cases |
| Per-step drafts, never another invoice's note | `readDraft` keyed by step + the exact `selectedStepId` guard | unit `a note belongs to one exact step…`; browser `an explicit URL step never inherits another step's draft` |
| Reject/Return separate from a monetary approval limit | `secondaryDecisionState` | unit `approvalReadiness.test.ts`; browser `setup → …` |

A storage that could not be read used to look exactly like a storage that had
nothing in it, so the lock could silently fail open. The record store now
answers `readable()`, and the board holds the decision controls closed when the
dispatch store cannot be read.

### Shared state persistence (drafts, selections, return locations)

`src/lib/safeState.ts` is the one policy for browser-persisted screen state:

- a persisted record is bound to the workspace and user that wrote it (the
  callers already key on `workspaceId:userId`);
- a step selection or note untouched past the 30-minute idle window is **not**
  restored (`safeStateFresh`), so an abandoned screen does not reopen its state
  by itself;
- nothing that looks like a credential (password, OTP, token, secret, permission)
  is ever written (`containsForbiddenKey`);
- an **unresolved financial attempt is not covered by the idle window**: the
  dispatch records never expire and never unlock on their own — only an
  authoritative readback of the exact step settles them (unit
  `an unresolved dispatch record is never aged out and never unlocks by itself`);
- logout already drops this user's drafts (`clearDraftsForUser`, unchanged) and
  keeps the unresolved dispatch records, which is correct — they are the record
  of a write that may already have happened.

### READY-04 — what was closed

1. **Readiness is validated on Home as well as approvals.** `ApSetupChecklist`
   (dashboard Home) runs the same `readApprovalReadiness` body contract as the
   decision screen: a body that is not the contract is reported as *could not be
   checked*, never "no rules configured".
2. **Unknown statuses are refused.** `CALLER_STATUSES` / `CONFIGURATION_STATUSES`
   are exact sets; an unknown `caller_status` or `configuration_status` makes the
   whole readiness read *not known*, and `approval_ready` must be a real boolean
   (no silent `false`).
3. **Real authorised settings destinations.** A limit gap sends the operator to
   `/dashboard/settings/organization-access` (`Set up approval limits`), which is
   where a limit can actually be set; a rules gap or the decision error CTA points
   at `/dashboard/settings/ap-rules`. Both routes exist and are authorised.
4. **Unsupported selections in `SettingsGovernanceBoard` are fixed against the
   published contract:**
   - `approver_role` was `finance_lead`, which is not an `OrgRole` the routing
     engine can resolve (`OrgRole(approver_role)` would raise). It is now
     `finance_manager`, and the option label matches.
   - a threshold currency other than the workspace currency cannot be stored on
     this contract (there is no currency column). Only the workspace currency is
     offered, and the select shows the workspace's own currency once it loads.
   - a named approver must be a real workspace member and a group must be a real
     approval group; an unsupported selection is refused with the reason, never
     saved as `null`.
5. **320px invoice identity.** The two field rows now stack to one column below
   560px (`ap-wiz-grid-2`), so `SYN-INV-B-7301 • server version` is fully readable
   at 320px (measured, not clipped). Notices use the compact phone padding
   (8/10px) below 560px.

### Focused regression (this pass only — no broad re-run)

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 |
| `npm run lint` (changed files) | 0 errors |
| Focused unit (readiness, attempt, readback, binding, apSelection, response-validation, recordStore, safeState) | **83/83** |
| Focused browser: `approval-attempt` (15), `approvals-authority` (4), `approval-identity` (5) | **24/24** |
| `npm run build` | exit 0 |
| Captures | 12 frames, 0 horizontal overflow, 0 page errors |

The focused browser lane ran against the production build on
`http://127.0.0.1:3155`.

### Contained synthetic journey (actual runtime, `:8897`)

`tests/contained/approval-decision.contained.mjs` on the contained runtime:

- tenant B signs in with a real TOTP code and lands on `/dashboard`;
- `/dashboard/settings/organization-access` shows the approval authority surface;
- a real approval rule is created through `/dashboard/settings/ap-rules` and is
  stored with `approver_role: finance_manager`;
- readiness answers `rules_configured: true`, `invoice.caller_status: ready`,
  `approval_ready: true`.

The **decision stage is blocked on one backend fixture**: `GET /api/v2/approvals`
for tenant B is empty, so there is no synthetic pending step that is not the
owner's `SYN-INV-A-1002` (never touched). Tenant A's synthetic factor was deleted
(`mfa_enrolled: false`) and its MFA verify answers `401 AUTHENTICATION_FAILED`.
The exact ask is in
`/home/developer/invoiai-v3-handoff/contracts/ap-ready-closure-20261231/FREEBUFF_BACKEND_DEPENDENCY.md`.

### Not done

- The owner's `SYN-INV-A-1002` pending invoice was not read, decided or replayed.
- No production, no shared `:8812`, no live provider, no spending.
- The read-only "Amount" input still clips its long placeholder text at 320px
  (page overflow is 0). It is not the invoice identity and was not restyled.

---

## Pass 3 — READY-03 lock closure (1 Jan 2027, continued)

Continues pass 2 on `rehearsal/v3-3-final`. Nothing was reset, recloned or merged
to main; the interrupted working tree was inspected and kept.

### 1. One rule for releasing the lock

`settleDispatch` in `src/lib/approvalAttempt.ts` is now the single rule, and it
has exactly two ways out:

| Answer | Meaning |
| --- | --- |
| `settled` | the approval record itself carries a decision for this exact step, or the step is no longer part of the record |
| `not-admitted` | the record explicitly answers that this exact step is still awaiting a decision, the request can no longer land, the route never reported success, and the fresh queue still lists **this exact step in the exact version that was sent** |

Everything else keeps the lock: a queue refetch, a **changed row**, an unreadable
or malformed readback, and a request that is still on the wire. Whether the
request was still in flight is captured **before** the reads begin, so a read
taken while the POST was on the wire can never settle it afterwards — the
previous pass reconciled on `verdict === "same" || verdict === "changed"`, which
let a changed version, or a read taken mid-flight, release the lock.

Unit `only settlement or a definite non-admission releases the lock` enumerates
every one of those answers.

### 2. Attempt identity and the record store

- `dispatchKey` is workspace / user / document / workflow / step / version /
  **action**. Two actions on one invoice version are two records, so a return
  never overwrites an unresolved approval attempt.
- `recordDispatch` no longer stores the operator's note. The dispatch record
  lives until an authoritative answer settles it — which may be days — and a
  financial comment may not live that long. `saveAttempt` likewise stores an
  empty comment: the note lives only in the per-step draft store, which the
  30-minute idle window governs. `validDispatch` rebuilds the record from its
  published fields, so a note written by an older build is dropped on the way in.
- `recordStore` reads the storage afresh on every read **and** every write,
  refuses a record that is not the published shape, treats one invalid record as
  an unreadable store (fail closed), and after a write reads it back — a write
  another tab clobbered is merged onto the newer blob again instead of being
  reported as landed.
- Unit: `an attempt is never overwritten by another action or another version`,
  `a write another tab overwrote is merged again, and never reported as landed`,
  `an invalid record is refused by write and never persisted`.

### 3. Deterministic browser coverage — `approval-attempt` **19/19**

The A→B→A journey and the delayed-POST journey no longer rest on a clock. Each
one waits for the request it is actually about: the notice written when the
readback answers, and the count of answered approval-record reads. No assertion
was weakened and no `waitForTimeout` remains in the lane.

| # | Journey | Proves |
| --- | --- | --- |
| A→B→A | an unresolved attempt keeps its lock across another step and back | the record is read back for the exact step, reconciled, and the lock survives the round trip |
| switch | an unresolved attempt keeps its lock across a workspace switch and back | the record is bound to the workspace and user that wrote it; returning keeps the lock |
| tabs | a second tab cannot dispatch the step the first tab already sent | the record is shared, one record exists, and no decision leaves the second tab |
| delayed POST | a slow decision response is never unlocked by a pending read while it is still in flight | a pending read mid-flight settles nothing; a reported success is settled only by the record |
| refresh | an unresolved dispatch survives a reload in the middle of the request | the record comes back with the step, nothing is despatched automatically, and only the record's answer lifts the lock |
| corrupt | a browser that cannot read its decision records stays closed | fail closed, no decision from an unreadable store |
| readback | a failed / malformed readback keeps the decision locked | no unlock without a whole answer |
| refusal | stale version (409) and already-decided (409) are reported once, never replayed | |
| settled | the record saying "decided" settles it and lifts the lock | |

Duplicate requests cannot occur: the synchronous `claimDispatch` fence refuses a
second dispatch in the same tick, the record is written before the POST, the
cross-tab record is read before anything is sent, and each journey above asserts
`decisions.length` explicitly.

### 4. 320px

The read-only identity fields no longer append prose to the value: "Invoice /
workflow version" shows the invoice number alone and "Amount" shows the figure
alone, with the wording kept as the field's own description. The full identity
now fits the field at 320px for any invoice number — measured against the real
text width, because an `<input>` reports `scrollWidth === clientWidth` even when
its text is cut off. The 320px test now uses `INV-2026-000148-A`, which the
fixture's own `SYN-INV-B-7301` had been too short to prove.

### 5. Gates (this pass, on `BUILD_ID SxtLwVCHQ5MxbSf1c1IOk`)

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 |
| `npm run lint` | 0 errors, 60 pre-existing warnings |
| Focused unit (readiness, attempt, readback, binding, apSelection, response-validation, recordStore, safeState) | **89/89** |
| Focused browser: `approval-attempt` (19), `approvals-authority` (4), `approval-identity` (5) | **28/28** |
| `approval-attempt` repeat-each 2 (flake check) | **38/38** |
| `npm run build` | exit 0 |
| Captures (1440 / 390 / 320) | 12 frames, 0 horizontal overflow, 0 page errors |

### 6. Not done

- The owner's `SYN-INV-A-1002` pending invoice was not read, decided or replayed.
- No production, no shared `:8812`, no live provider, no spending, no migration.
- The contained journey's decision stage is still blocked on the backend fixture:
  `:8897` is not running and `GET /api/v2/approvals` for tenant B has no
  synthetic pending step. No live acceptance is claimed. The ask is in
  `/home/developer/invoiai-v3-handoff/contracts/ap-lock-closure-20270101/FREEBUFF_BACKEND_DEPENDENCY.md`.
