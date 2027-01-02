# READY-07 lifecycle closure — producer evidence (2 Jan 2027)

FreePi 1 producer evidence on `rehearsal/v3-3-final`, closing Kevin's remaining
READY-07 finding against the predecessor `963f2cc`: the note draft cleanup ran
only when a decision screen mounted. This file is producer evidence, not
acceptance; independent review belongs to Kevin.

| | |
| --- | --- |
| Branch | `rehearsal/v3-3-final` (published to `origin/preview/v3-3-final`, **not main**) |
| Source commit | `f5f22075beb990c172208b5b01483b1175406312` |
| Predecessor | `963f2cc89469f595346f5355920bb52e730fca5f` |
| Scope | customer frontend only — no backend, admin-console, production, provider, migration or spend |
| Fixture | none used, none created; `SYN-INV-A-1002` and `SYN-INV-B-7301` untouched |

## 1. The finding and the correction

Before this pass the permitted per-step note was scrubbed only when
`/dashboard/approvals` or `/dashboard/document/[id]/ap-processing` mounted
(`purgeInactiveSensitiveData`). Three lifecycle paths did nothing:

- **Sign-out.** `useAppStore.logout()` called `clearDraftsForUser(window.localStorage, …)` —
  the *legacy* store — while this build keeps the note in session storage, so
  the note survived the real Sign out control and the same user signing back in
  could restore it.
- **401 / session expiry.** `clearAuthStorage()` (the API client's 401 path)
  never touched the note at all.
- **App-level idle / visibility.** Nothing ran while the operator was on any
  route other than a decision screen.

What changed:

- `approvalAttempt.ts`: `purgeDraftStorage` (removes the whole per-tab note blob
  and verifies the raw bytes), `scrubSensitiveStateOnSignOut` (legacy local blob
  plus the tab's notes) and `sweepSensitiveState` — the one sweep shared by the
  decision screens, the sign-out path and the app lifecycle. With an active
  identity it keeps that identity's fresh note; with no identity it drops every
  note in the tab.
- `useAppStore.logout()` scrubs through `scrubSensitiveStateOnSignOut` using the
  session store (and the legacy local blob), not local-storage drafts.
- `client.ts` `clearAuthStorage()` (the 401 / session-expiry sign-out) runs the
  same scrub, before the session epoch advances.
- New `SensitiveStateLifecycle` mounted in `src/app/providers.tsx` runs the sweep
  app-wide: on mount, on `visibilitychange` when the app becomes visible again,
  and every 60 s while the tab is open (idle window `SAFE_STATE_IDLE_MS`). It
  waits for the persisted session to be read before treating "not
  authenticated" as signed out, so a fresh page load (the same-tab MFA return, a
  reload) never drops a live note.
- **Preserved unchanged:** the opaque unresolved locks keep their own key
  (`invoiai.approval-dispatches.v1`) and are never read, rewritten or removed by
  any sweep; the same-tab return paths (`invoiai:mfa-return-to`,
  `invoiai:return-after-login`) are separate keys and survive, so a valid
  same-session MFA return still shows the exact note for the exact step; no
  retry exists and nothing auto-submits.

## 2. Focused regressions

Unit (`node --test`, affected lanes only): **120/120** pass.
Files: `approvalAttempt`, `approvalDecisionFlow`, `safeState`, `mfa-redirect`,
`recordStore`, `request-context`, `approvalReadback`, `apSelection`,
`approvalBinding`, `approvalHistory`.

| Case | Test |
| --- | --- |
| sign-out drops the tab's notes, keeps the lock and the MFA return path | `approvalAttempt.test.ts` — "sign-out drops every note in the tab, and keeps the lock and the MFA return" |
| same user signing back in cannot restore a note | "the same user signing back in cannot restore a note typed before the sign-out" |
| app sweep keeps a fresh same-session MFA note, clears past idle and with no identity | "the app-level sweep keeps a fresh note for a valid same-session MFA return and clears notes without an identity" |

Built-browser on the sealed release (`127.0.0.1:3147`, mocked API):
`approval-attempt.spec.ts` **29/29** + `approval-identity.spec.ts` **5/5** =
**34/34** pass. Two new cases:

- "a note does not survive sign-out, even when the same user signs back in and
  arrives from another route" — types a note, uses the real Sign out control,
  confirms the raw session store is clean, re-signs the same user in, opens the
  AP processing route first and then the approvals board: the note is gone and
  zero decision POSTs were sent;
- "a 401 session expiry scrubs the tab's note and remembers where the operator
  was" — the session answers 401 on the next read, the note is scrubbed from raw
  storage, the same-tab return path is kept, zero decision POSTs.

## 3. One sealed successor build

| Field | Value |
| --- | --- |
| Release root | `/home/developer/.local/share/invoiai/freepi1-preview-release` (FreePi 1's own; Hermes root untouched) |
| Checkout | `staging/src-f5f2207` (detached worktree), `npm ci`, package-lock sha256 `6b41dba654cb41f8cc619b286f52b34b1aae70c74c05b04a65b6769e8c20974d` (unchanged) |
| Build | `npm run build` once; generated BUILD_ID **cIG96aMnC93yEMmz6nGTo** |
| Sealed artifact | `releases/f5f22075beb990c172208b5b01483b1175406312--cIG96aMnC93yEMmz6nGTo` |
| Members | 2958, root mode `dr-xr-xr-x` |
| `MANIFEST.sha256` sha256 | `979cdfb85c2d1edb9438919c3440b6f9b4a668464fd142ae6bd39189926700a2` |
| Readback | `sha256sum -c MANIFEST.sha256` → OK (all 2958 members) |
| Clean | no `.env`/credential/database/log-named file; no escaping symlink |
| Contained runtime | `runtime/run-20270102-ready07closure/app`, listener `127.0.0.1:3147`, `/login` serves BUILD_ID `cIG96aMnC93yEMmz6nGTo` (200) |

Gates: `npm run type-check` 0 errors; `eslint` on the seven changed files 0
errors / 0 warnings; affected unit 120/120; built-browser 34/34. The full unit
suite was not re-run and is not claimed here — per instruction, only the
affected regressions ran.

## 4. Boundaries

No production, no main merge, no public proxy activation, no admin-console
change, no live provider, no spending, no migration, no new fixture, no
`SYN-INV-A-1002` read or decision, no re-decision of `SYN-INV-B-7301`, no
rebuild by Hermes, and no restart or overwrite of `:3157`, `:3162`, `:3141`,
`:8897`, `:8813`, `:8812`, the Hermes preview-releases root or the producer
`frontend/.next`.

— FreePi 1
