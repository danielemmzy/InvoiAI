# FreePi 3 / Particle 1 — Batch V3-2 published candidate

## Batch 2 board rebuild — closed (FreePi 1 handoff)

* Implementation SHA **`cdbc133f6e4ca3be57dba8fc3b539c525323b270`**, production build
  **`6ZL0c7wbX1IE3s4mOQ6B2`** (`feat/v3-frontend-particle1`).
* ONB-01…07 + ONB-JOIN rebuilt on the approved boards, on the shared
  `AuthBoardLayout` (`surface="onb"`). `join.module.css` retired; the brand panel and
  `AuthBoardLayout`'s existing geometry are untouched.
* Private gallery (24 frames, 16 reference panels, 16 side-by-side, 16 difference,
  `manifest.json`, `scores.json`, `measurements.json`, `index.html`):
  `/home/developer/invoiai-v3-handoff/evidence/onboarding/batch2-v3/`
* 24/24 accepted · 0 rejections · 24 unique sha256 · 32/32 measured rows ok ·
  mean panel similarity 97.4 % (mean abs RGB 6.6).
* Gates: tsc 0 · eslint 0 errors (67 warnings, 0 in touched files) · `npm test` **598/598** ·
  next build exit 0 (`6ZL0c7wbX1IE3s4mOQ6B2`) · focused Playwright **74/74**
  (onboarding, invitation, completion recovery, auth, auth recovery).
* Tooling fix: `crop-onb-panels.mjs` threw `ERR_INVALID_ARG_TYPE` with no arguments —
  it now defaults to the local reference pages and validates its inputs.
* Recorded for FreePi 1 (shared `auth-board.css`): approved mobile input height 43 px and
  secondary action 38 px remain as drawn; both are listed per row in `measurements.json`.
* No shared file, security rule, tenant isolation or idempotency guarantee changed.

Date: 2026-12-24
Agent: FreePi 3 (Particle 1)
Worktree: `/home/developer/invoiai-v3-freepi3`
Branch: `feat/v3-frontend-particle1`
Published head: `cb2d9d5` — remote `origin/feat/v3-frontend-particle1`
Recovered checkpoint: `4900955e8fe5f297bdba45bb58b501853160b0fa`
Frozen V3 ancestor preserved: `95b308338cd16d3fb75e4079a9d5204fc20ebc5e`

## 1. Kevin's company-creation recovery finding — closed

`7023765`. A durable attempt (written before dispatch, bound to the
authenticated principal, immutable payload) plus authoritative reconciliation
against `GET /onboarding/draft` (`completed`, `workspace_id` — written by
`complete_onboarding_workspace` in the same transaction as the company).

* The created company is that exact id; no display-name matching, no
  first-workspace fallback, no existing membership as success.
* Unreadable storage / malformed record / unreadable list / completed-but-
  invisible company → uncertainty with read-only "Check again"; no second
  `POST /onboarding/complete`.
* Unavailable storage refuses the dispatch.
* A settled 4xx refusal clears the attempt (corrected retry is legitimate).
* Also fixed: the shell's workspace restore cancelled the in-flight draft read
  and showed "We couldn't load your saved setup".

22 unit tests + 14 browser regressions.

## 2. ONB-JOIN — implemented (`6b6ce24`, polished `30251f3`)

New route `/join` (approved board ONB-JOIN, p. 7), on the shared
`AuthSplitLayout`. Token read once from the link → `sessionStorage` for the tab
→ stripped from the address bar with `history.replaceState`. Never in
`localStorage`, never in a request path, never in a log.

Acceptance is fenced and recorded before dispatch. The answer names a
membership, not a company, so the invited workspace is **the one company that
appeared across the attempt** — zero or several is not an answer and the state
stays unresolved with read-only recovery (`Check again`, company chooser).
Expired / invalid / seat-limit / service / ambiguous each have their own honest
state. A signed-out visitor keeps the invitation for the tab and is returned
here through the shared post-login return path.

13 unit tests + 14 browser regressions.

## 3. ONB-01 — entry and branching (`cd108eb`)

A first visit (empty draft) opens the approved ONB-01 board: **create a
company** (six persisted steps) or **join an invited company** (`/join`).
Navigation only. The role preference and company-count questions have no
contract field and are **not collected** — a role answer must never become a
permission. 3 browser regressions.

## 4. Authentication closure (`30251f3`)

One genuine gap closed: `/login?reason=session-expired` was set by the API client
but never shown. The rest of the family (sign in, sign up, verification,
password recovery/reset, MFA challenge, recovery codes) is unchanged.
2 browser regressions.

## 5. Gates at `cb2d9d5`

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors, 46 warnings (baseline) |
| `npm test` | **319 / 319** |
| `npx next build` | exit 0 |
| `b4-auth-recovery` | 15 / 15 |
| `particle1-onboarding` | 17 / 17 |
| `particle1-completion-recovery` | 14 / 14 |
| `particle1-invitation` | 14 / 14 |
| `particle1-auth` | 2 / 2 |
| Full suite (all specs) | 308 passed / 1 flaky double-press test → stabilised, re-run 14 / 14 |

Visual evidence: `docs/product-audit/visual-evidence/particle1-v3/join/`
(12 PNGs: ONB-JOIN entry + code, ONB-01, at 1440/768/390/320) plus the existing
24 onboarding PNGs. **No horizontal overflow at any width; no control under
44px.**

## 6. Owned files changed (no shared file touched)

```
frontend/src/lib/onboardingCompletionAttempt.ts (+ .test.ts)
frontend/src/lib/invitationAcceptance.ts        (+ .test.ts)
frontend/src/api/members.ts                     (acceptInvite)
frontend/src/api/workspaces.ts                  (draft response type)
frontend/src/app/onboarding/page.tsx
frontend/src/app/join/page.tsx, join.module.css
frontend/src/app/(auth)/login/page.tsx          (session-expiry notice)
frontend/tests/e2e/particle1-*.spec.ts
frontend/tests/visual/capture-particle1-join.mjs
frontend/package.json                           (test script)
```

`stitch.css`, `globals.css`, `StitchShell.tsx` and `components/stitch/**` were
not modified.

## 7. Open backend dependencies (full text in the register, B1–B6)

1. `accept-invite` does not bind the invitation to the authenticated principal's
   email — a wrong authenticated user can accept a token they hold. **Not
   fixable in the frontend** without a preview endpoint we must not invent.
2. `accept-invite` should return `org_id` instead of the "one new company"
   inference.
3. Recovery-code acknowledgement for ONB-06.
4. Consent persistence for AUTH-01.
5. Missing ONB-01…05 questionnaire fields.

## 8. Open FreePi 1 dependency

Reset heading wrap in the shared auth split column — unchanged, still yours.

## 9. Not claimed

No production deployment, no mounted authenticated acceptance, no pixel
identity, no terms/consent persistence. Kevin retains independent acceptance.
