# V3 Batch 1 — authentication family (FreePi 3)

Recovery campaign: Product Owner override, 26 December 2026.
Worktree `/home/developer/invoiai-v3-freepi3`, branch `feat/v3-frontend-particle1`.
Base successor before this batch: `f0660cc` (visual tooling successor `2f5b5ae`,
authentication correction successor `f2daf2d`).

## 1. Visual authority used

| Authority | SHA-256 | Used for |
| --- | --- | --- |
| Premium V3 Screen Review (51 pages, 98 boards) | `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` | every crop |
| Corrected private panel library | `/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2/` | panel geometry |

`boards-v2/page-NN.png` panels only; the void `boards/` library (51 identical
page-1 renders) was not used. Each content page carries two desktop boards: the
top panel is the first board, the lower panel the second. Mobile panels exist on
pages 2–10 and 45.

## 2. Assigned boards (Batch 1) — 10 unique

| Board | Title | Page | Route | Desktop | Mobile |
| --- | --- | --- | --- | --- | --- |
| AUTH-01 | Create your account | 2 top | `/signup` | implemented, evidenced | implemented, evidenced |
| AUTH-02 | Sign in | 2 lower | `/login` | implemented, evidenced | implemented, evidenced |
| AUTH-03 | Verify your email | 3 top | `/verify-email` | implemented, evidenced | implemented, evidenced |
| AUTH-04 | Reset your password | 3 lower | `/forgot-password` | implemented, evidenced | implemented, evidenced |
| AUTH-05 | Set a new password | 4 top | `/reset-password` | implemented, evidenced | implemented, evidenced |
| AUTH-06 | Set up authenticator | 4 lower | `/mfa?mode=enroll` | implemented, evidenced | implemented, evidenced |
| AUTH-07 | Save recovery codes | 5 top | `/mfa` (acknowledgement) | implemented, evidenced | implemented, evidenced |
| AUTH-08 | Two-step verification | 5 lower | `/mfa` (challenge) | implemented, evidenced | implemented, evidenced |
| AUTH-09 | Recover access | 6 top | `/mfa` (recovery entry) | implemented, evidenced | implemented, evidenced |
| AUTH-10 | Session expired / access restricted | 6 lower | `/access-restricted` | implemented, evidenced | implemented, evidenced |

ONB-01 … ONB-07 and ONB-JOIN are **not** in Batch 1 (Batch 2).

## 3. What changed

New auth-only surface, no shared token or dashboard change:

- `src/components/auth/auth-board.css` — geometry transcribed from the boards.
  Page `#ecf1fa`; one white card inset `39px 62px 42px 56px`, radius 22px; brand
  panel 499px `#0e1c36` (logo 42px `#234ddb`, eyebrow `FINANCE, CONNECTED`,
  headline `Your finances. / Under control.`, subline, invoice mock with the
  verified badge, tagline `Evidence before decisions`); form column 620px,
  94px into the white area; inputs 48px, radius 10, `#dbe2ec` border; primary
  action 52px `#234ddb`; labels 14px/600; headings 46px/700; AUTH-10 title 36px.
  Mobile (≤900px): the brand collapses to an 80px `#0e1c36` header with the
  wordmark + Help link and the form card sits directly below, form-first.
- `src/components/auth/AuthBoardLayout.tsx` — the shared authentication layout
  for AUTH-01 … AUTH-10 plus the inline `Show/Hide` password control.
- Rewritten to the boards: `(auth)/signup`, `(auth)/login`, `(auth)/verify-email`,
  `(auth)/forgot-password`, `(auth)/reset-password`, `(auth)/mfa`,
  and the new `(auth)/access-restricted` (AUTH-10).
- Removed: the old Stitch split/brand surface on these routes (oversized serif
  headline, orb, capability list, avatar row), the Google divider on the password
  screens, and the Amber/blue invented security callouts.

Functional behaviour preserved: zod schemas, `useAuth` mutations, the 401
credential message, `?reason=session-expired` explanation, OTP distribution and
resend safeguards, the reset-password one-shot token custody (state only, never
storage), MFA challenge/enroll/verify/recovery/regenerate handlers, AAL2
enforcement, step-up window, and the recovery-code acknowledgement hold
(`Continue` stays disabled until the box is ticked). No new backend contract.

## 4. Measured geometry (production build `fz-K-gLCBxuOMXj_COKHT`)

Each board was captured at its reference viewport (1440×900 DPR 2 desktop,
390×844 DPR 2 mobile) and compared against its own corrected panel (never a
shared crop). `meanAbsRGB` is the discriminator per SHARE-NOTE; percentages are
reported for completeness only.

| Board | meanAbsRGB | exact pixel equality | Route heading verified | Overflow |
| --- | --- | --- | --- | --- |
| AUTH-01 | 5.0 | 66.6% | yes | none |
| AUTH-02 | 5.0 | 69.6% | yes | none |
| AUTH-03 | 6.1 | 65.7% | yes | none |
| AUTH-04 | 4.7 | 70.6% | yes | none |
| AUTH-05 | 4.6 | 69.5% | yes | none |
| AUTH-06 | 5.6 | 64.3% | yes | none |
| AUTH-07 | 6.7 | 59.6% | yes | none |
| AUTH-08 | 6.7 | 64.2% | yes | none |
| AUTH-09 | 5.7 | 66.1% | yes | none |
| AUTH-10 | 6.3 | 66.8% | yes | none |

Structural checks performed against the reference ink profile (panel → CSS at
1440×900): card box, brand panel box, form column x/width, every label/input/
button/link band. All ten boards land within 0–8px of the board on every band.

Mobile panels score 87.9–92.7% (meanAbsRGB 18.5–30.7); the residual is dominated
by the panel aspect difference (312×664 panel vs a 390×844 viewport, 1.7%
vertical stretch in the comparison) rather than layout.

## 5. Gates

- `npx tsc --noEmit` — exit 0
- `npx eslint .` — 0 errors, 46 warnings (identical to the frozen baseline)
- `npm test` — 328 / 328 pass
- `npx next build` — exit 0, BUILD_ID `fz-K-gLCBxuOMXj_COKHT`
- `tests/visual/capture-auth-boards-v3.mjs` — 30/30 frames accepted (10 boards ×
  desktop, mobile, 320), 0 rejections, no horizontal overflow at any width.

## 6. Fixtures and blockers

Documented external dependencies (unchanged, not re-investigated):

- AUTH-07 recovery codes are rendered from a deterministic labelled fixture in
  the capture harness (`AAAA-1111` … `FFFF-6666`); no real codes are exported.
- AUTH-08/09 TOTP challenge ids come from a stubbed `/auth/mfa/challenge`; the
  real AAL2 flow is untouched.
- AUTH-05 uses the documented `#access_token=` fragment fixture.
- AUTH-10 has no backend dependency.

Fixture rendering is not mounted functional acceptance. Kevin's functional
verification is independent.

## 7. Gallery

- Project gallery: `artifacts/v3-visual/batch1-auth-gallery.html`
  (index: `artifacts/index.html`)
- Agent Drive (owner-accessible PNGs + gallery):
  `/invoiai-v3-batch1-auth/AUTH-01..10-{desktop,mobile}.png` and
  `/invoiai-v3-batch1-auth/v3-batch1-auth-gallery.html`

## 8. Counts

| Item | Count |
| --- | --- |
| Unique assigned Batch 1 boards | 10 |
| Implemented and evidenced | 10 |
| Needs correction | 0 |
| Genuine blockers | 0 |
| Remaining | 0 |
