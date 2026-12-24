# FreePi 3 / Particle 1 — V3 authentication family, implementation and evidence

Campaign: InvoiAI V3 frontend — FreePi 3 (Particle 1)
Baseline: `95b308338cd16d3fb75e4079a9d5204fc20ebc5e` (frozen customer frontend, preserved)
Branch: `feat/v3-frontend-particle1`
Worktree: `/home/developer/invoiai-v3-freepi3`

## 1. Authorities recovered and verified

Retrieved once from `github.com/danielemmzy/invoiai-frontend-handoff`,
branch `handoff/v3-approved-authority-20261224`, published to the shared
`/home/developer/invoiai-v3-handoff/authority/` so FreePi 1 and FreePi 2 do not
download a second copy.

| File | SHA-256 | Verified |
| --- | --- | --- |
| `InvoiAI_Frontend_UX_Masterplan_v3.pdf` | `3ee63f4712022ed4d511f1a09db6a6ff64211112078e026ae410b27fc26dda8c` | matches the brief exactly |
| `InvoiAI_V3_Premium_Screen_Review.pdf` | `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` | matches the brief exactly |
| `FRONTEND_ENGINEERING_PROTOCOL.md` | 19 sections, read in full | — |
| `V3_SHARED_HANDOFF.md` | sequence 79, read in full | — |
| `SHA256SUMS` | agrees with both PDFs | — |

Both PDFs were read. The visual review carries four account boards — AUTH-01
Create your account, AUTH-02 Sign in, AUTH-03 Verify your email, AUTH-04 Reset
request — and **no onboarding board**: company onboarding is defined by the
175-page functional masterplan only, so the existing onboarding wizard keeps its
token-aligned styling and was not restyled speculatively (B5-ONB-01, category A).

## 2. What changed

Three screens, on the existing canonical `AuthSplitLayout` / `AuthBanner`
primitives. No new shared component, no token added to `stitch.css`, no new
dependency.

### `(auth)/forgot-password/page.tsx` — AUTH-04

Rebuilt. It was a bespoke `sfa-recovery-*` page that duplicated the brand panel,
and it carried several claims the authority does not support:

| Removed | Why |
| --- | --- |
| "we'll send you a secure link", "an encrypted token valid for 15 minutes has been delivered" | claimed delivery and a token lifetime that is not in the contract |
| "v4.18.2-cloud" | a version string rendered as UI |
| "256-Bit Signed", "ISO 27001 Certified · TLS 1.3 Strict", "Immutable Audit Trail", "Pipeline Proof Flow", "Global Financial Controls" | invented security/compliance callouts — protocol §13 forbids rendering them |

Now, on the canonical split layout with the approved AUTH-04 copy:

- heading **Reset your password**, lede **Enter your email to request a reset link.**
- label **Account email**, placeholder `you@company.com`
- **Send reset link**, then **Back to sign in** immediately after the action
- zod validation, so an empty or malformed address issues **no request** (measured 0)
- success is non-enumerating — "If an account exists for alex@example.com, you
  will receive a reset link shortly." It states neither that the account exists
  nor that a message was delivered
- 429 gets its own wait message instead of a generic failure; 500 stays retryable
- the brand panel now uses the approved line: "Your finances. Under control." /
  "One workspace. One clear workflow." and the three chips.

### `(auth)/login/page.tsx` — AUTH-02

- lede is **Sign in to your workspace**
- **New to InvoiAI? Create an account** now sits directly beneath the primary
  action instead of in the header
- **Forgot password?** stays aligned with the Password label above the input

### `(auth)/signup/page.tsx` — AUTH-01

- lede is **Start your InvoiAI workspace**
- **Already have an account? Sign in** moved directly beneath **Create account**,
  ahead of the terms line

### `(auth)/mfa/page.tsx`

Replaced "Enforced by institutional policy for finance roles · TLS 1.3 encrypted"
— an invented policy and transport claim — with a factual statement of the real
financial two-step requirement. No MFA enforcement code touched.

## 3. Gates

All executed in `/home/developer/invoiai-v3-freepi3/frontend` after the last change.

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors, 46 warnings — identical to the frozen baseline, none new |
| `npm test` | 284 / 284 pass, 0 fail |
| `npx next build` | exit 0, BUILD_ID `9iwlsP9HmQBrvraFVRmSG` |
| Playwright `b4-auth-recovery.spec.ts` | **15 / 15 passed** (EXIT=0, 2.6 m) |

The auth regression suite ran against the served production build on
`127.0.0.1:3178`.

## 4. Screenshots (this folder)

Captured from the served production build `9iwlsP9HmQBrvraFVRmSG`, Chromium
159.0.8154.6 (playwright chromium-headless-shell 1255), locale en-GB, timezone
UTC, `reducedMotion: reduce`.

15 PNGs: forgot-password, sign in and create-account at 1440×900 (DPR 2),
768×1024 (DPR 2), 390×844 (DPR 2) and 320×700 (DPR 2), plus the reset-request
empty-error, 429 and generic-success states.

**No horizontal overflow at any width.** Measured `scrollWidth` equals
`clientWidth` at 1440, 768, 390 and 320 for all three routes.

Measured behaviour of the reset request:
- empty submit → **0** requests to `/auth/forgot-password`
- 429 → "Too many reset requests. Please wait a few minutes before trying again."
- 200 → "If an account exists for alex@example.com, you will receive a reset link shortly."

## 5. Known, not fixed here

- In the canonical split layout the form column is 329 px wide at 1440 px, so
  **Reset your password** wraps to two lines. The approved board draws it on one.
  Fixing it means changing the shared 12-column split in `auth-stitch.css`, which
  moves sign in and sign up too — raised for FreePi 1 rather than changed
  unilaterally.
- AUTH-01 draws a **Terms agreement / I agree to the terms** checkbox that the
  sign-up page does not have. Adding it would change the signup contract, so it
  is not introduced without an owner decision.
- `sfa-recovery-*` rules in `globals.css` are now unused by the reset page. That
  file belongs to FreePi 1, so they were left in place.
- Onboarding is unchanged: no approved visual board exists for it.

## 6. Not claimed

No pixel-identity acceptance, no mounted authenticated acceptance, no financial
or production readiness. D1/D5/D7/D9 and every existing hold are untouched. No
deployment, migration, provider call, spend or subagent.
