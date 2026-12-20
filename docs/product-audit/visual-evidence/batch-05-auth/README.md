# batch-05-auth — authentication and account workflow evidence

Candidate: branch `feat/stitch-frontend-phase-ii`. Evidence produced from a production build
(`npm run build` + `npx next start -p 3167`) and captured with `tests/visual/frame-compare.mjs`,
which renders each approved reference HTML at the frame's own CSS viewport and device scale factor
and compares at native pixel grid — nothing resized, stretched, masked or blurred.

Percentages are raw Stitch comparisons. They are **not** acceptance: Kevin or the Lead Architect
decides acceptance, and exact pixel identity would require 100 % identical, 0 differing and 0
unmatched pixels.

## Frames captured

| Frame | Approved reference | Identical % | Mean abs Δ | Δ>8 | Δ>16 | Δ>32 | Unmatched px |
|---|---|---|---|---|---|---|---|
| auth-login-desktop | `52fe220c75d343ff92c66ab19d13d952` | 60.371 | 20.900 | see verification.json | | | 0 |
| auth-signup-desktop | `e48f68a035c64c4e8a49b650c46efdc3` | 68.963 | 10.774 | | | | 0 |
| auth-verify-email | `527742fd58b14afd8fe70e97e6b1538f` | 93.295 | 3.569 | | | | 0 |
| auth-reset-password | `5300b47d5a56409393d4aebf15ae686f` | 93.326 | 4.755 | | | | 0 |
| auth-forgot-password | `587e212bcc164c46ad12e61fe2d7e924` | 30.287 | 13.756 | | | | 0 |
| auth-mfa-verification | `392d127b5f9f43868e7e47be1eb1aaad` | 66.161 | 7.200 | | | | 0 |

Exact per-threshold counts and hashes live in each frame's `verification.json`. Reference and
application dimensions match on every frame (0 unmatched pixels).

Measured geometry parity for the two split frames (reference → application, CSS px at 1280×1024):

| Element | Login ref | Login app | Sign-up ref | Sign-up app |
|---|---|---|---|---|
| grid box | x 32 y 52 1216×920 | x 32 y 52 1216×920 | x 32 y 52 1216×920 | x 32 y 52 1216×920 |
| brand panel | 804×920, pad 64 | 803×920, pad 64 | 804×920, pad 64 | 803×920, pad 64 |
| headline | 576 wide, 58 px | 576 wide, 58 px (76 px login) | 58 px | 58 px |
| card | 392×920, pad 48 | 389×920, pad 48 | 392×920, pad 48 | 389×920, pad 48 |
| text input | — | — | h 42 | h 42 |

## Screens: preserved, corrected, new

| Screen | Route | Status |
|---|---|---|
| Login | `/login` | **corrected** — legacy bespoke layout replaced by approved split brand frame; schema, `useAuth` mutation and redirect unchanged |
| Sign up | `/signup` | **corrected** — approved sign-up variant (capability list, Playfair headline, 2-up name grid) |
| Forgot password | `/forgot-password` | **corrected** — approved two-panel recovery frame (proof flow panel + request card), incl. success state, SSO tip, security badges |
| Reset password | `/reset-password` | **corrected** — approved compact card; token-missing, mismatch, failure and success states kept; token stays in memory only |
| Verify email | `/verify-email` | **corrected** — approved 6-digit card; OTP logic, expiry countdown, resend cooldown and error taxonomy untouched |
| MFA challenge / enrollment | `/mfa` | **corrected** — approved enterprise frame (header, account strip, authenticator list, recovery codes); TOTP + recovery-code flows untouched; WebAuthn/SMS shown as *not enabled for this workspace* because no contract exists |
| Settings | `/dashboard/settings` | **not yet migrated** — still on the legacy in-app layout; approved frames `a7cd9d04…` (default), `0026d494…` (Account), `952487937…` (Organization), `9cf189f4…` (Team), `880952b2…` (restricted), `367c5317…` (loading), `42de9381…` (unavailable) |
| Billing | `/dashboard/billing` | **not yet migrated** — approved frames `3c87f02a…` (default), `92b4566a…` (subscription), `5ad4042e…` (usage), `0b410bbf…` (history), `3476de74…` (plan details), `3f3fc6eb…` (approaching limit), `f7c707df…` (limit reached), `0c88a168…` (failure), `2fd5a951…` (no billing info) |
| Workspace switcher | `/workspace` | **not yet migrated** — approved frame `201f4dd5c387465788dcf8fca5ddacb3` |
| Team & invitations | `/dashboard/settings/organization-access` | **not yet migrated** — approved frames `3a22831e…`, `9ebbbbb5…`, `80ded284…` (invite modal), `f5eb939c…` (delegation drawer) |
| Onboarding | `/onboarding` | **not yet migrated** — approved frame `9e2e6a75bc6a42e38a244f217cea1804` (Enterprise Authentication & Workspace Onboarding) |

Unique screens implemented this batch: **6**. Preserved without change: every existing auth
business rule (sessions, cookies, OTP, MFA, invitations) — the campaign changed surfaces, not
contracts.

## Shared system reused

- `src/components/stitch/StitchShell` and friends are deliberately **not** applied to auth routes:
  the approved auth frames draw their own chrome.
- New shared auth surface `src/components/auth/AuthStitchLayout.tsx` + `auth-stitch.css`
  (`AuthSplitLayout`, `AuthCardLayout`, `AuthPasswordField`, `AuthNotice`, `BackToSignIn`), used by
  all six screens so the family cannot drift.
- Design tokens: added a documented `--auth-*` block to `src/styles/design-tokens.css`
  (navy panel, panel-raised, panel ink/muted/soft, accent, amber mark, teal, panel radius) —
  values transcribed from the approved frames, used only by the auth surfaces.
- `Fonts`: `Instrument Serif` added to the existing Google Fonts link for the login headline only;
  the sign-up frame uses Playfair Display, which was already loaded.
- Stitch `@theme` tokens (`surface-white`, `page-bg`, `border-strong`, …) drive the compact cards.

## Accessibility and responsiveness (measured, not asserted)

Script `/tmp/auth-a11y.mjs` (kept in the transcript; results below) over `/login`, `/signup`,
`/forgot-password`, `/reset-password`, `/verify-email`:

| Route | 390 px overflow | unlabelled inputs | h1 count | first Tab stop | focus ring |
|---|---|---|---|---|---|
| /login | none | 0 of 2 | 1 | `#login-email` | visible |
| /signup | none | 0 of 5 | 1 | `#signup-first-name` | visible |
| /forgot-password | none | 0 of 1 | 1 | `#forgot-email` | visible |
| /reset-password | none | 0 of 2 | 1 | `#new-password` | visible |
| /verify-email | none | 0 of 7 | 1 | OTP digit 1 | visible |
| /mfa | none | — | 1 | — | — |

Password fields have a real toggle button with `aria-label` + `aria-pressed`; errors are
`role="alert"` and tied to the field via `aria-describedby`; the OTP group is a labelled
`role="group"` with a polite expiry message; reduced motion is honoured globally by
`design-tokens.css`.

## Verification gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint .` | 0 errors, 42 warnings (all pre-existing elsewhere in the app; 0 added) |
| `npm test` | 79/79 pass |
| `npm run build` | success |
| Frame comparison | 6 frames, dims matched, 0 unmatched px |
| Browser a11y/responsive probe | table above |

## Known deltas and dependencies

- Login card content sits ~26 px lower than the reference (vertical centering of a shorter card);
  sign-up card ~33 px. Not corrected to avoid over-fitting a single viewport.
- `auth-login-desktop` headline uses Instrument Serif as the frame does; the resting sub-line
  alignment differs by ~4 px.
- Settings, billing, workspace switching, team/invitation and onboarding are **not** migrated yet;
  each has an approved frame id above. No new design was invented for them.
- No backend or contract change was made in this batch; nothing about sessions, MFA, invitations or
  authorization was relaxed.
