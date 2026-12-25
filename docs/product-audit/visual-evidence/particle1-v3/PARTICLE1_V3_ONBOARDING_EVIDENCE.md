# FreePi 3 / Particle 1 — V3 onboarding boards, implementation and evidence

Branch: `feat/v3-frontend-particle1`
Worktree: `/home/developer/invoiai-v3-freepi3`
Baseline (preserved): `95b308338cd16d3fb75e4079a9d5204fc20ebc5e`
Candidate: `d64e1d4141e9739564d244800a9692f051dd2f11`
Build identity: `0zTKAFXa55OCD0cXATCBa`

## 0. Correction of my earlier claim

I reported that the approved premium visual review contained no onboarding
board. **That was wrong.** Kevin's pointer is correct: the 51-page review
carries seven ONB boards on pages 7–10, plus an ONB-JOIN board on page 7.
My earlier search looked for the word "onboard" and the boards are labelled
`ONB-nn` — a plain search error, not a missing reference. Onboarding is no
longer left on its previous styling.

## 1. Board-to-implementation mapping

| Board | Page | Title | Implemented | Contract basis |
| --- | --- | --- | --- | --- |
| ONB-01 | 7 | Tell us how you work | **not collected** — blocked | role, "how many companies?" and create-or-join have no field in `OnboardingComplete`; a role answer must never become a permission |
| ONB-JOIN | 7 | Join an invited company | not implemented — blocked | no invitation-accept endpoint in this scope |
| ONB-02 | 8 | Your first company | **step 1** | `name`, `country`, `currency`, `business_type`, `industry` |
| ONB-03 | 8 | Business size and activity | **step 2** | `company_size`, `monthly_invoice_volume` |
| ONB-04 | 9 | Connect accounting software | **step 3** | `accounting_software` |
| ONB-05 | 9 | Who will work with you? | **step 4** | `invite_emails`, `approver_email`, Skip |
| ONB-06 | 10 | Secure your company | **step 5** | real state from `GET /auth/mfa/factors`; links to `/mfa?mode=enroll` |
| ONB-07 | 10 | Review and create company | **step 6** | `POST /onboarding/complete` |

### Why the sequence is 6 steps and not 7

`backend/app/schemas/onboarding.py` is authoritative:

- `OnboardingDraftUpdate.step: int = Field(ge=1, le=6)` — the resumable draft
  rejects step 7 with a 422.
- `OnboardingComplete` carries exactly ten fields:
  `name, country, currency, business_type, industry, company_size,
  monthly_invoice_volume, accounting_software, invite_emails, approver_email`.

So the boards' extra questions — role, company count, trading name, annual
revenue, purchase-order habit, provider company, per-invite role — have nowhere
to go. They were **not** invented. Recorded for the Product Owner as a possible
new contract, not silently dropped.

## 2. What the screens now look like

- Rendered inside the canonical `AuthSplitLayout` (FreePi 1's component), with
  the approved brand panel line "Your finances. Under control." / "One workspace.
  One clear workflow."
- Real step meter: `STEP n OF 6`, a percentage and a `role="progressbar"` with
  `aria-valuenow` bound to the actual step.
- Approved headings verbatim from the boards.
- Choice questions are a genuine `<fieldset>` + `<input type="radio">` group
  styled as chips — keyboard arrow navigation and screen-reader grouping work.
- ONB-06 reads the authenticator's real status from `/auth/mfa/factors`. It never
  claims enrolment that has not happened; a failed read shows "Checking…".
- Progress reflects real confirmed state — the draft write is debounced and the
  step only advances after the save resolves.
- `Create company` is disabled while submitting, so a double click posts once.

## 3. Gates at `d64e1d4`

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | 0 errors, 46 warnings — unchanged from baseline |
| `npm test` | 284 / 284 |
| `npx next build` | exit 0, `0zTKAFXa55OCD0cXATCBa` |
| Playwright — `particle1-onboarding.spec.ts` (new) | **7 / 7 passed** |
| Playwright — `b4-auth-recovery.spec.ts` | **15 / 15 passed** |

Combined run: **22 / 22 passed**.

The seven new onboarding tests cover: all six headings render and no step
overflows; an empty company name blocks the step and makes no extra draft write;
Continue advances and writes once; Create company posts exactly once under a
double click; ONB-06 reflects the real authenticator state both ways; the choice
chips are a keyboard-reachable radio group; 320px stays usable with no
horizontal scroll.

## 4. Screenshots

`onboarding/onb-step{1..6}-{desktop,tablet,mobile,mobile-320}.png` — 24 PNGs from
build `0zTKAFXa55OCD0cXATCBa`, Chromium 159.0.8154.6, DPR 2, en-GB, UTC,
`reducedMotion: reduce`.

**No horizontal overflow measured at 1440, 768, 390 or 320 on any step.**

## 5. Not claimed

No pixel identity, no mounted authenticated acceptance, no production readiness.
The onboarding screens were captured with fixture contract responses and a local
fixture session cookie — that is a contained render, not an authenticated
proof. All existing holds untouched.
