# Batch 3 — auth/onboarding acceptance preparation checkpoint

Agent: FreePi 3 (Particle 1)
Worktree: `/home/developer/invoiai-v3-freepi3` · branch `feat/v3-frontend-particle1`
Base: `cdbc133` (impl) / `041580a` (docs) · **Head: `73cfc56`**
Production build at Head: **`W27OorawKNdmU7Zb3l_bI`** (served on `127.0.0.1:3178`)
Frozen contracts and contained fixtures only — no mounted staging, no combined acceptance claimed.

## Cross-family risk review (fixture-backed)

| Risk seam | State before | Action |
| --- | --- | --- |
| login → new account → onboarding | covered by unit `auth-routing` only | **integration test added** |
| login → existing account → dashboard | covered by units only | **integration test added** |
| MFA challenge → destination (login and step-up) | **broken**: the rebuild dropped the continue step; a settled challenge stranded the visitor on `/mfa` | **scoped fix + 3 tests** |
| step-up 403 → return to the original screen | return key read, but no continuation after verify | covered by the same fix |
| invitation link → sign-in → MFA → `/join` | return path dropped across the challenge | **fixed** (`consumePostLoginPath` fallback) + test |
| invitation → invited organization (tenant isolation) | covered (`particle1-invitation`) | unchanged |
| reload / recovery (completion + invitation) | covered (`particle1-completion-recovery`, `particle1-invitation`) | unchanged |
| onboarding completion → dashboard | covered (`particle1-onboarding`, `particle1-completion-recovery`) | unchanged |
| mobile navigation | shell routes covered (`mobile-shell`); ONB captured | invited journey → mobile chrome at 390px **test added** |
| board-only questions never become permissions | covered | unchanged |

## Scoped fix (`frontend/src/app/(auth)/mfa/page.tsx`)

* After a settled challenge (`recovery_codes` absent) the page now continues to the
  destination instead of stopping on `/mfa`: `mfa-return-to` (step-up), then
  `consumePostLoginPath()` (invitation `/join`, session-expiry return), then
  `/dashboard` or `/onboarding`. The approved AUTH-08 board is unchanged (no control added).
* No change to token handling, MFA enforcement, recovery-code hold, contracts or the shell.

## New integration spec

`frontend/tests/e2e/batch3-auth-workspace-journey.spec.ts` — 7 fixture-backed journeys:
sign-in → onboarding; sign-in → dashboard; MFA challenge → onboarding; MFA challenge →
dashboard; step-up → original protected screen; invitation through sign-in + MFA → invited
organization with token still tab-only; invited journey ends on canonical mobile chrome at 390px.

## Verification at `73cfc56`

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint` (touched files) | 0 errors / 0 warnings |
| `npx next build` | exit 0, BUILD_ID `W27OorawKNdmU7Zb3l_bI` |
| New journey spec | **7 / 7 passed** |
| Preserved focused suites (onboarding, invitation, completion recovery, auth, b4-auth-recovery) | **74 / 74 passed** on this build (32 + 42) |
| 24 Batch 2 captures | preserved, unchanged (bound to `cdbc133` / `6ZL0c7`) |

## Open / not claimed

* No mounted staging (`D5`); every response is a contained fixture.
* No combined/backend acceptance, no production change, no FreePi 1 worktree touch, no shell fork.
* Backend holds unchanged (B1–B6: invitation binding, `org_id` receipt, recovery-code
  acknowledgement, consent persistence, questionnaire fields).
* Handoff: `/home/developer/invoiai-v3-handoff/evidence/onboarding/batch3-auth-onboarding/`.
