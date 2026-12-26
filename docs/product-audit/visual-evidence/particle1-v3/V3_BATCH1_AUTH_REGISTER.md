# V3 Batch 1 — authentication family (FreePi 3)

Recovery campaign: Product Owner override, 26 December 2026.
Worktree `/home/developer/invoiai-v3-freepi3`, branch `feat/v3-frontend-particle1`.
Base successor before this batch: `f0660cc`. Final corrected source successor: `5cb7bdd`
(build `Nzh-ej_Ws4wLHRxsbsa28`). Onboarding / Batch 2 not started.

## 1. Visual authority used

| Authority | SHA-256 | Used for |
| --- | --- | --- |
| Premium V3 Screen Review (51 pages, 98 boards) | `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7` | every crop |
| Corrected private panel library | `/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2/` | panel geometry |

`boards-v2/page-NN.png` panels only; the void `boards/` library was not used.
Each content page carries two desktop boards (top panel = first board, lower
panel = second) and, on pages 2–10, two mobile boards.

## 2. Canonical foundation adopted (FreePi 1, contract v3)

Source: the final FreePi 1 Batch 1 canonical bundle
`/home/developer/invoiai-v3-handoff/contracts/batch1-canonical-bundle/`
(source SHA `451dc4ea3d89205fb2f16d823b117229e0b3e4d9`), superseding the earlier
`5d97cb4` adoption. `frontend/src/components/v3/**` and
`frontend/src/styles/v3-{tokens,components,shell}.css` are byte-identical to that
bundle and are not edited here. The canonical Material Symbols icon registry
(`.sk-i` in `app/stitch.css`) is loaded by `AuthBoardLayout` because auth routes
render outside `StitchShell`.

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

## 5. Measured result (final corrected build `Nzh-ej_Ws4wLHRxsbsa28`)

Implementation SHA `5cb7bddc3aab12b5c30a1ce5f21b80302dd01cd9`. Recaptured from the
settled production build (fonts and images complete), 30 frames accepted with
0 rejections. Desktop 1440×900 DPR 2; mobile 390×844 DPR 2; 320×700 DPR 2 also
captured and verified (no horizontal overflow at any width). `meanAbsRGB` is the
discriminator; percentages are reported for completeness only.

| Board | Desktop exact | Desktop meanAbsRGB | Mobile exact | Mobile meanAbsRGB | Route heading | Overflow |
| --- | --- | --- | --- | --- | --- | --- |
| AUTH-01 | 83.3% | 5.4 | 79.2% | 7.3 | verified | none |
| AUTH-02 | 85.8% | 4.7 | 85.8% | 5.3 | verified | none |
| AUTH-03 | 82.0% | 6.4 | 78.1% | 8.7 | verified | none |
| AUTH-04 | 86.0% | 5.0 | 86.9% | 4.8 | verified | none |
| AUTH-05 | 85.1% | 4.7 | 84.7% | 6.1 | verified | none |
| AUTH-06 | 78.0% | 6.8 | 68.9% | 8.8 | verified | none |
| AUTH-07 | 76.1% | 7.3 | 67.3% | 10.9 | verified | none |
| AUTH-08 | 82.8% | 6.5 | 78.5% | 9.2 | verified | none |
| AUTH-09 | 84.1% | 5.7 | 83.5% | 7.8 | verified | none |
| AUTH-10 | 84.1% | 5.8 | 82.1% | 6.9 | verified | none |

Compared with the earlier batch (`720bdef`): every desktop and mobile score is
higher; mobile exact-pixel equality rose from the withdrawn stretched figures to
67.3–86.9% and meanAbsRGB is 4.8–10.9. The final comparison uses the corrected
reference panels: desktop crop 1204×753 scaled uniformly to 1440×900; mobile
content crop 309×670 scaled uniformly to 390×844 (never stretched into a different
aspect and never cropped to hide a discrepancy). The three remaining lower scores
(AUTH-06/07) are the documented functional-authority differences below.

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

### 6.1 Final correction pass (26 December 2026)

Every board was recaptured from settled frames (`document.fonts.ready`, all images
complete) after the final canonical sync. The remaining visual corrections were:

1. **Canonical foundation synced.** `components/v3/**`, `v3-tokens.css`,
   `v3-components.css` and `v3-shell.css` now match FreePi 1's final Batch 1 bundle
   byte-for-byte (`451dc4e`). The canonical Material Symbols registry (`.sk-i`) is
   loaded on auth routes; the AUTH-10 callout icons no longer render as the raw
   words "description"/"lock".
2. **Mobile card and page colour.** The white form card now fills the remaining
   viewport height; the mobile page uses the canonical `--v3-bg-page` (`#f2f6fb`)
   while desktop keeps the measured auth alias (`#edf2fb`); the mobile card
   gutter is 12 px (content width 334 px at 390).
3. **Mobile header.** Header 78 px, logo mark 36 px, wordmark 28 px with a 13 px
   gap and measured baseline offset, matching the reference header pixel-for-pixel
   on the mark and wordmark bounds.
4. **Desktop brand panel.** Logo mark/wordmark, eyebrow, headline, subline,
   mock-invoice card and tagline now align to the measured reference bands
   (wordmark 32 px, top padding 22 px, eyebrow/headline/subline gaps corrected).
5. **Typography.** Mobile title 33 px with −0.022 em tracking (320 px: 28 px),
   lede 14.8 px, AUTH-10 mobile title 19.5 px on one line with the measured larger
   title-to-lede gap; desktop title restored to 46 px and AUTH-10 to 37 px.
6. **Form rhythm and controls.** Mobile field pitch 13 px, inputs 43 px,
   terms/acknowledgement row 43 px, primary 48 px with the measured shadow,
   secondary gap 12 px, link/stack spacing corrected; desktop actions spacing
   refined. AUTH-06 link spacing and AUTH-10 callout spacing corrected.
7. **OTP cells.** 44×40 px desktop and 44×35 px mobile with 3 px gaps (43 px group
   height on mobile); 320 px fallback 39×34 px with no overflow.
8. **MFA/recovery banners.** AUTH-06 info banner and AUTH-07 warning banner have
   the approved icon tiles (48×48 and 28×28), borderless tinted surfaces, exact
   title/subtitle sizes and 99 px / 88 px heights; AUTH-07 recovery codes are
   compacted into a 3×2 grid inside the measured 42 px box and no longer wrap.
9. **Capture harness.** `tests/visual/capture-auth-boards-v3.mjs` now records
   board, title, route/pathname, state, build, git SHA, viewport, DPR and SHA-256,
   waits for fonts/images, and rejects wrong-route, wrong-heading, overflow,
   duplicate and unsettled frames.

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
- **Remaining mobile residual (meanAbsRGB 4.8–10.9)** is now mainly the
  functional-authority differences below (disabled primary actions, sample
  data, real recovery codes) plus font rasterisation; the mobile comparison now
  uses the settled build and an aspect-preserving 309×670 → 390×844 fit.

## 8. Gates (final corrected source)

- `npx tsc --noEmit` — exit 0
- `npm run lint` — 0 errors, 46 warnings (unchanged baseline)
- `npm test` — 328 / 328 pass
- `npm run build` — exit 0, BUILD_ID **`Nzh-ej_Ws4wLHRxsbsa28`**
- `tests/visual/capture-auth-boards-v3.mjs` — **30 / 30 accepted**, 0 rejections
  (`/home/developer/invoiai-v3-freepi3/.scratch/v3vis/final/manifest.json`),
  settled frames, unique SHA-256 per frame, all routes/headings correct, no
  horizontal overflow at 1440, 390 or 320.
- Focused Playwright regression (`particle1-auth`, `b4-auth-recovery`,
  `particle1-invitation`, `particle1-onboarding`, `PW_BASE_URL` production build):
  **53 passed, 3 failed**. The three failures are pre-existing stale copy
  assertions in `b4-auth-recovery.spec.ts` (it expects the pre-V3 heading "Set new
  password" and a "Verify authenticator" button; the approved boards and the base
  commit `b1b6a3d` already use "Set a new password" and "Verify"). They are not
  regressions from this pass; no reset/MFA functional behaviour was changed.

Functional behaviour preserved: zod schemas, `useAuth` mutations, the 401
credential message, `?reason=session-expired`, OTP distribution and resend
safeguards, one-shot reset-token custody, MFA challenge/enroll/verify/recovery
handlers, AAL2 enforcement, step-up window, and the recovery-code acknowledgement
hold. No new backend contract, no production change, no public push.

## 9. Gallery and private delivery

- Final private export:
  `/home/developer/invoiai-v3-handoff/exports/batch1-auth-gallery-freePi3-20261226-corrected/`
  — `screens/` (30 actual DPR 2 PNGs), `comparisons/` (10 desktop + 10 mobile
  side-by-sides and difference maps), `scores.json`, `capture-manifest.json`,
  `index.html`, this register and the handoff.
- Project gallery: `artifacts/v3-visual/batch1-auth-gallery.html`
- Google Drive (private, owner only):
  `flowdrive:InvoiAI-V3-Batch1-auth-gallery-freePi3-2026-12-26-corrected`
  — file IDs in `DRIVE_LINKS_AUTH_BATCH1.md` beside this register.
