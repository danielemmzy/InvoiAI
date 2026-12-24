# FreePi 3 / Particle 1 — Batch V3-2 completion register

Branch: `feat/v3-frontend-particle1`
Worktree: `/home/developer/invoiai-v3-freepi3`
Recovered checkpoint: `4900955e8fe5f297bdba45bb58b501853160b0fa`
Frozen V3 ancestor (preserved): `95b308338cd16d3fb75e4079a9d5204fc20ebc5e`
Mandatory authority: functional masterplan `3ee63f47…da8c`, premium visual review
`1feb7a49…6fb7` (both byte-verified in this session).

## 0. Authority and scope

* Kevin's release-critical finding (company-creation recovery) — closed.
* ONB-JOIN — implemented.
* ONB-01 entry and branching — implemented (navigation only).
* ONB-02…ONB-07 — preserved, re-verified.
* Authentication family — preserved; one genuine gap closed (session-expiry notice).
* Shared files (`stitch.css`, `globals.css`, `StitchShell`, `components/stitch/**`) — untouched.

## 1. Completion matrix

| Family | Approved board | Route | Status | Tests | Evidence |
| --- | --- | --- | --- | --- | --- |
| Company creation recovery | ONB-07 | `/onboarding` | **complete** | `onboardingCompletionAttempt.test.ts` (22), `particle1-completion-recovery.spec.ts` (14) | `src/lib/onboardingCompletionAttempt.ts` |
| Durable attempt protection | — | `/onboarding` | **complete** | same | attempt record written before dispatch, principal-bound, cleared only on an authoritative answer |
| ONB-01 entry/branching | ONB-01 | `/onboarding` | **complete (supported parts)** | `particle1-onboarding.spec.ts` (3) | create → six persisted steps; join → `/join`; role/company-count not collected |
| ONB-02 … ONB-07 | ONB-02…07 | `/onboarding` | **preserved** | `particle1-onboarding.spec.ts` (14) | see `PARTICLE1_V3_ONBOARDING_EVIDENCE.md` |
| ONB-JOIN | ONB-JOIN | `/join` | **complete** | `invitationAcceptance.test.ts` (13), `particle1-invitation.spec.ts` (14) | `src/app/join/page.tsx` |
| Invitation acceptance security | — | `/join` | **complete** | same | token in sessionStorage only, stripped from the address bar, never in a request path |
| Authentication screens | AUTH-01/02/04 | `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/mfa` | **preserved + 1 gap closed** | `b4-auth-recovery.spec.ts` (15) | session-expiry notice on `/login?reason=session-expired` |
| Password recovery | AUTH-04 | `/forgot-password`, `/reset-password` | **preserved** | `b4-auth-recovery.spec.ts` | unchanged |
| MFA and recovery authority | ONB-06 | `/mfa`, `/onboarding` step 5 | **preserved (verified correction)** | `particle1-onboarding.spec.ts` | a verified TOTP factor never claims recovery codes were saved; a failed read never implies MFA is off |
| Workspace handoff | — | `/join` → `/dashboard` | **complete** | `particle1-invitation.spec.ts` | invited workspace = the one company that appeared across the attempt |
| Terms and consent authority | AUTH-01 | `/signup` | **blocked — Product Owner** | — | the sign-up contract has no consent field; nothing is claimed or fabricated |
| Mobile responsiveness | — | all owned routes | **complete** | visual capture script | 1440 / 768 / 390 / 320 |
| Shared integration dependencies | — | — | **open — FreePi 1** | — | see §5 |
| Regression verification | — | — | **complete** | see §3 | |
| Visual evidence | — | — | **complete** | `capture-particle1-join.mjs` | 24 onboarding + 12 join/entry PNGs |
| Remote publication | — | — | **complete** | — | `origin/feat/v3-frontend-particle1` |

## 2. Kevin's company-creation recovery finding

### What was wrong at `4900955`

`reconcileCompletion()` returned `list[0]` from `GET /workspaces`. On an empty
list it reported "still no company" and cleared the unresolved flag — inviting a
second `POST /onboarding/complete`.

### What it does now

* `src/lib/onboardingCompletionAttempt.ts` writes an attempt
  `{ id, userId, payload, createdAt }` **before** dispatch and refuses to send
  anything when the record cannot be stored (`unavailable`/`uncertain`).
* `GET /onboarding/draft` is authoritative: `complete_onboarding_workspace`
  writes `completed = true` and `workspace_id` in the same transaction as the
  company, its owner membership, its settings and its usage row.
* The created company is that exact `workspace_id`, and it must also be visible
  in the account's own workspace list. No display-name matching, no
  first-workspace fallback, an existing membership is never success.
* Unreadable storage / malformed record / unreadable list / a completed draft
  whose company is not visible → **uncertainty**: the attempt stays, the screen
  offers only "Check again" (read-only), and no second creation can be sent.
* A settled 4xx refusal clears the attempt, so a corrected retry is legitimate.
* A verified non-creation (`completed: false` on the authoritative draft) is
  reported as "not created", never as "created" — and is based on the draft, not
  on an empty workspace list.

### Also closed while verifying

The shell's workspace restore advanced the request context and cancelled the
in-flight draft read, showing "We couldn't load your saved setup" for an account
that already had a workspace. The read is now retried against the settled
context.

## 3. Test inventory (candidate-bound)

| Suite | Result |
| --- | --- |
| `npm test` | 319 / 319 (284 baseline + 22 completion + 13 invitation) |
| `b4-auth-recovery.spec.ts` | 15 / 15 |
| `particle1-onboarding.spec.ts` | 17 / 17 |
| `particle1-completion-recovery.spec.ts` | 14 / 14 |
| `particle1-invitation.spec.ts` | 14 / 14 |
| `particle1-auth.spec.ts` | 2 / 2 |
| **Full browser suite (all specs)** | **309 passed, 1 flaky (fixed, re-run 14/14)** |

## 4. Not claimed

No pixel identity, no mounted authenticated acceptance, no production readiness,
no terms/consent persistence. Fixture renders are fixtures, not authenticated
acceptance.

## 5. Open dependencies

* **Backend** — an invitation↔principal binding: `accept_org_member_invitation`
  does not compare the authenticated user's email with `invite_email`, so a
  wrong authenticated user can accept a token they hold. The frontend cannot
  verify this without a preview endpoint, which it must not invent.
* **Backend** — an identity for the invited workspace in the acceptance answer
  (`org_id`), which would replace the "one new company" inference.
* **Backend** — recovery-code acknowledgement, so ONB-06 can leave Unconfirmed.
* **Backend** — consent persistence for AUTH-01.
* **Backend** — missing ONB-01…ONB-05 questionnaire fields (role preference,
  company count, trading name, revenue band, purchase-order habits, provider
  company, per-invite role).
* **FreePi 1** — shared heading-wrap correction in the auth split column.

## 6. Consolidated minimal backend contract proposal

One proposal covering every field and state that has no authoritative contract.
Nothing below is invented in the frontend; each item names the exact gap.

| # | Area | Ask | Why it cannot be done in the frontend |
| --- | --- | --- | --- |
| B1 | Invitation identity | `POST /members/accept-invite` returns `{ membership_id, status }`. Add `org_id` (and `role`). | Today the invited workspace is inferred as "the one company that appeared across the attempt". `org_id` makes it exact. |
| B2 | Invitation binding | Compare the authenticated user's email with the row's `invite_email` before activating; return 403 when they differ. | `accept_org_member_invitation` activates the row for whoever presents the token. The frontend cannot verify this without a preview endpoint. |
| B3 | Device pre-check | Optional: `GET /members/invitation?token=…` returning `{ org_name, role, expires_at, status }` for an authenticated user and nothing else. | Not to be invented client-side. Without it ONB-JOIN shows a deliberately limited-information state. |
| B4 | Recovery acknowledgement | A field or endpoint recording that recovery codes were acknowledged at enrolment. | `GET /auth/mfa/factors` carries no acknowledgement, so ONB-06 must stay Unconfirmed. |
| B5 | Consent | A field on sign-up (or a separate endpoint) persisting `{ policy, version, accepted_at }`. | AUTH-01 draws a terms checkbox; the sign-up contract has none. No consent is recorded or claimed. |
| B6 | ONB-01…05 questionnaire | Optional new draft/complete fields: role preference, company count, trading name, revenue band, purchase-order habit, provider company, per-invite role. | `OnboardingDraftUpdate.step <= 6` and `OnboardingComplete` has exactly ten fields. None of these may become a permission. |

## 7. Skills applied in this session

Read and applied from `.agents/skills/`: `ponytail` + `ponytail-review` (smallest
complete change; every line justified), `karpathy-guidelines` (surgical edits,
stated assumptions), `test-driven-development` (regression tests written with
each change and run before claiming), `systematic-debugging` (the draft-load
cancellation and the stale-build chunk failures were diagnosed from the actual
network log, not guessed), `verification-before-completion` (every gate below
was executed), `ui-ux-pro-max` / `design-system` / `ui-styling` (canonical
tokens only: `--ink-secondary`, `--border-subtle`, `--motion-fast`),
`emil-design-eng` and `animate`/`animation-performance` (one 140ms
background transition, a `prefers-reduced-motion` block, no layout animation),
`break-ui` (320px, long codes, missing fields, errors), `accessibility`
(44px targets measured at every viewport, real `<fieldset>`/`<label>`/`role="status"`).

## 8. Gates (final, source-stable)

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors, 46 warnings (unchanged from the recovered baseline) |
| `npm test` | 319 / 319 |
| `npx next build` | exit 0 |
| Full Playwright suite | 308 passed / 1 flaky → fixed, invitation suite re-run 14 / 14 |
| Visual capture 1440 / 768 / 390 / 320 | no horizontal overflow; no control under 44px |
