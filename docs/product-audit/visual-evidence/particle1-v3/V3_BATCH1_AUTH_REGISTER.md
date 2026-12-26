# V3 Batch 1 — authentication family (FreePi 3)

Recovery campaign: Product Owner override, 26 December 2026.
Worktree `/home/developer/invoiai-v3-freepi3`, branch `feat/v3-frontend-particle1`.
Base successor before this batch: `f0660cc`. Batch 1 completion successor: on top of `720bdef`.

## 1. Visual authority used

| Authority | SHA-256 | Used for |
| --- | --- | --- |
| Premium V3 Screen Review (51 pages, 98 boards) | `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` | every crop |
| Corrected private panel library | `/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2/` | panel geometry |

`boards-v2/page-NN.png` panels only; the void `boards/` library was not used.
Each content page carries two desktop boards (top panel = first board, lower
panel = second) and, on pages 2–10, two mobile boards.

## 2. Canonical foundation adopted (FreePi 1, contract v3)

Source: `/home/developer/invoiai-v3-handoff/contracts/canonical-component-contract-v3.md`,
SHA `5d97cb4fa3e97bf71b436e6a0b539a163934b9f4` (`frontend/src/components/v3/**`,
`frontend/src/styles/v3-{tokens,components,shell}.css`). The files were taken
verbatim from that commit and are not edited here.

| Imported | Use on the auth surface |
| --- | --- |
| `v3-tokens.css` | one token source: `--v3-navy`, `--v3-primary`, `--v3-border`, `--v3-*-bg/fg` state colours, radius, focus ring, type scale |
| `v3-components.css` | `.v3-field` / `.v3-label` / `.v3-input` / `.v3-validation` / `.v3-hint` / `.v3-btn` |
| `@/components/v3` → `TextField` | every text, email, tel, password and recovery-code field on AUTH-01…AUTH-09 |
| `@/components/v3` → `Button`, `ButtonLink` | every primary and secondary action |
| `@/components/v3` → `ErrorState`-family semantics | inline notices reuse the canonical `--v3-*-bg/fg` state colours |

The auth routes do not render inside `StitchShell`, so the token and component
stylesheets are imported by `components/auth/AuthBoardLayout.tsx` directly. No
dashboard navigation, rail, header, footer or mobile chrome is mounted on an
authentication screen.

### Removed competing implementations

| Removed from | Replaced by |
| --- | --- |
| `auth-board.css` `.au-input` (+ focus, invalid, disabled, placeholder) | canonical `.v3-input` + auth-surface geometry (48 px, white, 15 px) |
| `auth-board.css` `.au-label` | canonical `.v3-label` + auth-surface weight/ink |
| `auth-board.css` `.au-error` / `.au-hint` | canonical `.v3-validation` / `.v3-hint` |
| `auth-board.css` `.au-submit` / `.au-secondary` | canonical `.v3-btn` / `.v3-btn--primary` / `--secondary` + `.au-btn--*` geometry |
| `AuthBoardLayout` hand-rolled label + error + `aria-describedby` wiring | canonical `TextField` (label, hint, error, `aria-invalid`, `aria-describedby`) |
| raw `<input>` / `<button>` in signup, login, verify-email, forgot-password, reset-password, mfa, access-restricted | `TextField`, `Button`, `ButtonLink` |

What stays auth-specific (and is *not* a second primitive system): the split
card composition, brand panel, page gutter, the password Show/Hide affordance,
the six-cell OTP group, the terms row, the callouts and the approved 52/38 px
action heights — none of these are provided by the canonical contract.

Three colour values measured from the auth boards differ from the token file
and are declared once as documented auth surface aliases (`--au-page #edf2fb`,
`--au-ink-soft #5a6b83`, plus the mobile page colour `#f2f6fb`); recorded here
as a token request to FreePi 1 rather than a second token system.

## 3. Assigned boards (Batch 1) — 10 unique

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

ONB-01 … ONB-07 and ONB-JOIN are **not** in Batch 1 (Batch 2, not started).

## 4. Comparison method (corrected)

The previous run normalised both images to a fixed 480×300 box, which stretched
the 312×664 mobile panel into the 390×844 viewport aspect. That is withdrawn.

`tests/visual/score-board-aspect.mjs` now **cover-fits**: the reference panel is
scaled uniformly and the few surviving pixels on one axis are centre-cropped, so
nothing is ever stretched. The report prints `refAspect` and `captureAspect`
next to the score; they differ by ≤1.6 % on every board.

Mobile *responsiveness* is verified separately, not inferred from the panel
comparison: DOM geometry at 390 and 320, zero horizontal overflow (below).

## 5. Measured result (production build `2NjCK-y28ZGSnrvxSD3zh`)

Desktop 1440×900 DPR 2, mobile 390×844 DPR 2. `meanAbsRGB` is the discriminator;
percentages are reported for completeness only.

| Board | Desktop exact | Desktop meanAbsRGB | Mobile exact | Mobile meanAbsRGB | Route heading | Overflow |
| --- | --- | --- | --- | --- | --- | --- |
| AUTH-01 | 78.8% | 5.8 | 63.8% | 12.9 | verified | none |
| AUTH-02 | 83.3% | 4.8 | 44.4% | 11.3 | verified | none |
| AUTH-03 | 78.5% | 6.6 | 39.7% | 15.4 | verified | none |
| AUTH-04 | 83.9% | 5.0 | 37.5% | 11.8 | verified | none |
| AUTH-05 | 82.5% | 4.7 | 43.5% | 12.7 | verified | none |
| AUTH-06 | 76.0% | 7.0 | 38.8% | 15.4 | verified | none |
| AUTH-07 | 73.1% | 7.3 | 41.1% | 20.7 | verified | none |
| AUTH-08 | 79.6% | 6.7 | 40.6% | 15.8 | verified | none |
| AUTH-09 | 81.4% | 5.6 | 33.5% | 14.2 | verified | none |
| AUTH-10 | 80.7% | 7.1 | 40.0% | 25.2 | verified | none |

Against the same comparison before this batch: exact-pixel equality rose on
**all ten** boards (59.6–70.7 % → 73.1–83.9 %). Mean absolute error is lower on
three, equal on one, and 0.1–1.6 higher on six — the canonical token swap moved
a few large flat areas (page background, notice fills, field borders) by a few
levels each, which raises the mean while leaving far more pixels byte-identical.
The previous mobile figures were produced by the stretched comparison and are
withdrawn; there is no valid mobile baseline to compare against.

## 6. Discrepancies found by individual inspection and resolved

Each board was inspected side by side against its own panel (not an RGB
threshold). The following discrepancies were found and fixed:

1. **Brand panel hairline rules never rendered.** `.au-brand-deco::before/::after`
   had `right: 0` and no width, so the box computed to 0 px and the two diagonal
   rules above the tagline were invisible on all ten boards. Rebuilt to the
   measured geometry (left 20, right 1, bottom 19 / 0, −12.6° / −9.5°, gradient).
2. **Brand wordmark undersized.** Measured panel 99 px wide at cap height 22 →
   wordmark 30 px with a 15 px gap (was 22 px / 24 px).
3. **Brand headline 45 px.** Measured ink 31 px per line, 53 px baseline pitch →
   43 px.
4. **Eyebrow tracking** 0.15em → 0.07em (measured 146 px; was 161 px).
5. **Brand subline** 18 → 18.7 px; **tagline** 14 → 15.6 px, padding-bottom
   40 → 35 px.
6. **Invoice mock** 333 → 336 px, offset 53/53 → 52/55, verified badge 45 → 49 px
   and flush with the card's right edge (top −12, right 0) instead of protruding
   20 px.
7. **Link row colour.** AUTH-01/02 draw the whole line in the accent colour;
   the prefix was in the heading ink.
8. **AUTH-10 callouts.** The icon tile is 32 px with the document glyph (was a
   28 px "!" tile), the title sits on the icon row, the body starts at the card's
   own padding instead of indenting under the title, and the card box measures
   226–306 as drawn (was 224–311).
9. **OTP slots.** AUTH-03/06/08 draw an en dash in each empty cell; added
   `placeholder="–"`. The OTP group also carried a second 4 px margin on top of
   the canonical field gap, pushing the whole form 4 px low.
10. **AUTH-06 was captured pre-enrolment.** The board is the post-issue state
    ("Verify and enable"); the capture now issues the enrolment first.
11. **AUTH-08 carried a recovery-code replacement button** the board does not
    draw; the fixture had `step_up_fresh: true`. The challenge is captured with
    no fresh step-up.
12. **AUTH-08 trust-device control.** It stays disabled (functional authority)
    but the approved board draws it as a white bordered field in the heading
    ink, not a greyed field.
13. **AUTH-09 recovery entry** carried a five-minute hint and an "Add replacement
    authenticator" action the board does not draw. They are now rendered only
    once recovery access is actually active.
14. **Mobile footer gutter.** The mobile page had a 6 px top/side pad, pushing
    the 80 px brand bar 6 px down; the board draws it flush at 0. Card gutter
    7 px, mobile field pitch 10 px, mobile lede 14.2 px, actions margin 20 px.

## 7. Deliberate differences (not waived, recorded)

These are functional-authority differences, not styling errors. They were
checked against the board and kept truthful:

- **Disabled primary actions.** AUTH-03 "Verify email", AUTH-07 "Continue" and
  AUTH-08 "Verify" render disabled (canonical 55 % opacity) because the field is
  empty and the acknowledgement box is unticked. The board draws the enabled
  state. Making a disabled control look enabled would be a lie to the user and
  would fail the accessibility check.
- **Recovery codes are real** on AUTH-07 (deterministic labelled fixture), where
  the board masks them. The screen exists so a user can save real codes.
- **Sample data.** Placeholders vs the board's filled-in sample values
  ("Daniel", "daniel@company.com", …) differ by nature.
- **Mobile residual (meanAbsRGB 11.3–25.2)** is the reference panel's different
  device aspect and its own tab-bar crop; the aspect-preserving fit removes the
  stretch but not the 14 px height difference between the 312×664 panel and the
  390×844 viewport.

## 8. Gates

- `npx tsc --noEmit` — exit 0
- `npx eslint .` — 0 errors, 46 warnings (identical to the frozen baseline)
- `npm test` — 328 / 328 pass
- `npx next build` — exit 0, BUILD_ID `2NjCK-y28ZGSnrvxSD3zh`
- `tests/visual/capture-auth-boards-v3.mjs` — 30 / 30 frames accepted
  (10 boards × desktop / mobile / 320), 0 rejections, no horizontal overflow at
  any width.

Functional behaviour preserved: zod schemas, `useAuth` mutations, the 401
credential message, `?reason=session-expired`, OTP distribution and resend
safeguards, one-shot reset-token custody, MFA challenge/enroll/verify/recovery
handlers, AAL2 enforcement, step-up window, and the recovery-code
acknowledgement hold. No new backend contract, no production change.

## 9. Gallery

- Project gallery: `artifacts/v3-visual/batch1-auth-gallery.html`
- Agent Drive: `/invoiai-v3-batch1-auth/…`
- Google Drive (private, owner only):
  `flowdrive:InvoiAI-V3-Batch1-auth-gallery-freePi3-2026-12-26` — links in
  `DRIVE_LINKS.md` beside this register.
