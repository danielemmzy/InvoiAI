# READY-06 closure — producer evidence (2 Jan 2027)

FreePi 1 producer evidence on `rehearsal/v3-3-final`, closing the two remaining
findings the independent review raised against the published successor
`7745452d49e67a060b8fa114c9dbb573e266f85b`. This file is producer evidence, not
acceptance; independent review belongs to Kevin.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` (published to `origin/preview/v3-3-final`, **not main**) |
| Published head | `b18eb211dd128da0fb840d77dcf86608505d63ff` |
| Built app commit | `663fd81` (test-only delta to head: `frontend/tests/e2e/approval-attempt.spec.ts`) |
| Predecessor | `7745452d49e67a060b8fa114c9dbb573e266f85b` |
| Scope | customer frontend only — no backend, admin-console, production, provider, migration or spend |
| Fixture | none used, none created; `SYN-INV-A-1002` and `SYN-INV-B-7301` untouched |

## 1. The note no longer outlives the tab

Before this pass the operator's comment was written to **local storage**, under
its own key (`invoiai.approval-drafts.v1`), beside the opaque lock. A comment
typed for one invoice survived the tab, the session and the sign-out.

What changed (`frontend/src/lib/approvalAttempt.ts`):

- **Drafts moved to session storage.** `draftStorage()` returns the browser's
  session store; both decision surfaces read and write the per-step draft
  through it (`approvals/page.tsx`, `document/[id]/ap-processing/page.tsx`). The
  record shape and the `workspace/user/step` binding are unchanged, so a note is
  still written for one exact step and never inherited by another.
- **The MFA round trip is preserved.** The challenge is a same-tab navigation,
  so the session store survives it: the returned screen still shows the exact
  note for the exact step (asserted in `approval-attempt.spec.ts` — "setup →
  exact draft → MFA refusal → same draft → explicit decision" and "a MFA step-up
  refusal returns the AP processing screen to the same invoice, step and note").
- **Expired records are deleted, not withheld.** `readDraft` removes a record
  past the idle window from the store and `readSelection` does the same, so the
  bytes are gone and not merely unreadable through the reader.
- **The legacy local-storage blob is purged.** `purgeLegacyDraftStorage`
  removes `invoiai.approval-drafts.v1` from local storage and reads the raw
  store back to confirm it is gone.
- **Inactive identities are purged.** `purgeStaleDrafts` and
  `purgeInactiveSelections` drop notes and selections bound to a
  `(workspace, user)` identity that is no longer the active one, and any record
  past the idle window. `purgeInactiveSensitiveData` runs when either decision
  screen opens.
- **The opaque unresolved locks are not touched.** They keep their own key
  (`invoiai.approval-dispatches.v1`) and their own settlement rule; the purge
  never reads, rewrites or removes one. Asserted in unit: a claimed attempt is
  still `dispatched` with its exact-attempt id after every purge path ran.
- **Behaviour consequence, stated plainly:** a note typed for a workspace that
  is no longer active is dropped when another workspace's screen opens. The lock
  still holds its step across that round trip. The two tenant-switch cases in
  `approval-attempt.spec.ts` assert exactly this (the note of the inactive
  identity is gone from raw session storage, the lock is still closed, and no
  second POST is sent).

## 2. The MFA return path is written only for the screen that was refused

The step-up redirect still waited for the decision request it had just settled
to record its outcome (`awaitPendingDecisionWrites`, bounded), but it then
navigated without checking that the screen was still the one that was refused —
and it wrote the return path *before* the wait.

What changed (`frontend/src/api/client.ts`, `frontend/src/lib/mfa-redirect.ts`):

- The return path is no longer written before the wait. After the settlement
  the interceptor revalidates, and only then writes `invoiai:mfa-return-to` and
  navigates.
- The revalidation is the original request context (the session epoch and the
  active workspace it was captured in, `isRequestContextCurrent`) **and** the
  exact route — path, query and hash — **and** that the screen is not already
  `/mfa`. The decision is the pure `mfaReturnTarget` guard, so the race is a
  unit test and not a timing observation.

## 3. Focused regressions (affected lanes only, as instructed)

Unit — `node --test` on the affected modules, **117/117** pass:

| Case | Test |
| --- | --- |
| the note is in session storage, nothing of it in local storage | `approvalAttempt.test.ts` — "a note lives in session storage and nothing of it lands in local storage" (walks the raw local store: no key, no bytes) |
| the legacy local-storage blob is deleted, bytes verified | "the note an older build left in local storage is deleted, raw bytes verified" |
| an expired note is removed from the raw store | "an expired note is removed from the raw store, not only withheld" |
| inactive identities and expired records purged, locks kept | "inactive identities and expired records are purged, and the opaque locks stay" |
| the stale redirect race | `mfa-redirect.test.ts` — "the return path and redirect are taken while that screen is still the one on screen", "a settlement wait that outlives the screen does not write a return path or redirect" (session/workspace gone, route changed, already on `/mfa`, no redirect asked) |

Files run: `approvalAttempt.test.ts`, `approvalDecisionFlow.test.ts`,
`safeState.test.ts`, `mfa-redirect.test.ts`, `recordStore.test.ts`,
`request-context.test.ts`, `approvalReadback.test.ts`, `apSelection.test.ts`,
`approvalBinding.test.ts`, `approvalHistory.test.ts`.

Built-browser on the sealed release (`127.0.0.1:3146`, mocked API):
`approval-attempt.spec.ts` **27/27** and `approval-identity.spec.ts` **5/5** =
**32/32** pass. The two tenant-switch cases were rewritten to assert the new,
intended behaviour (inactive identity's note dropped; lock retained; no
additional POST) — no assertion was weakened elsewhere.

## 4. One sealed successor build

| Field | Value |
| --- | --- |
| Release root | `/home/developer/.local/share/invoiai/freepi1-preview-release` (FreePi 1's own; Hermes root untouched) |
| Checkout | `staging/src-663fd81` (detached worktree), `npm ci`, package-lock sha256 `6b41dba654cb41f8cc619b286f52b34b1aae70c74c05b04a65b6769e8c20974d` (unchanged) |
| Build | `npm run build` once; generated BUILD_ID **JHjX4JHrPABFAX1vuoFFu** |
| Sealed artifact | `releases/663fd81185b922ca505d93aeb28e30bd9eccd3db--JHjX4JHrPABFAX1vuoFFu` |
| Members | 5232, root mode `dr-xr-xr-x` |
| `MANIFEST.sha256` sha256 | `81e83f1fd821da0fb96721cc3b8bb4bebae048b846862b1e4cd192fa8997486b` |
| Readback | `sha256sum -c MANIFEST.sha256` → OK |
| Clean | no `.env`/credential/database/log-named file; no escaping symlink |
| Contained runtime | `runtime/run-20270102-ready06closure/app`, listener `127.0.0.1:3146`, `/login` serves BUILD_ID `JHjX4JHrPABFAX1vuoFFu` (200) |

Gates: `npm run type-check` 0 errors; `eslint` on the eight changed files 0
errors (3 pre-existing warnings in the AP processing page); affected unit
117/117; built-browser 32/32. The full suite was not re-run and is not claimed
here — per instruction, only the affected regressions ran.

## 5. Boundaries

No production, no main merge, no public proxy activation, no admin-console
change, no live provider, no spending, no migration, no new fixture, no
`SYN-INV-A-1002` read or decision, no re-decision of `SYN-INV-B-7301`, no
rebuild by Hermes, and no restart or overwrite of `:3157`, `:3162`, `:3141`,
`:8897`, `:8813`, `:8812`, the Hermes preview-releases root or the producer
`frontend/.next`.

— FreePi 1
