# FreePi 3 / Particle 1 — visual fidelity evidence (ONB-01, ONB-JOIN)

Owner: FreePi 3 (Particle 1)
Model: deepseek-v4.1-flash (PI_MODEL of this session) — no controlled model comparison is claimed.
Worktree: `/home/developer/invoiai-v3-freepi3`
Branch: `feat/v3-frontend-particle1`
Source SHA at capture: see the commit that follows this file (`2d0abfa` + visual commit).
Build identity: `q3ITdVqBzZTPYKCSegTi42d0abfa`
Authority: premium visual review, SHA-256 `1feb7a49…6fb7` (pages 7–8).
Method: the reference board was rendered from the approved PDF with the full
Chromium PDF viewer, read at native scale, and each property was transcribed as
a requirement. The running application was captured at the same viewport and
device scale with fixture contract responses. **No numeric pixel-difference
score is published: this environment has no image-diff tool (no PIL, no
ImageMagick), and a fabricated score would be worse than none.** The comparison
below is property-by-property and is reproducible from the attached captures.

## 1. Reference properties (ONB-01, premium review p. 7)

| Property | Approved board | Before (a018718) | After |
| --- | --- | --- | --- |
| Heading | “Tell us how you work.” (with period) | no period | **matches** |
| Subtitle | “Complete your workspace setup.” | “Start a new company workspace, or join one you were invited to.” | **matches** |
| Step meter | `STEP 1 OF 7` + thin progress bar (≈14%) | absent | **matches** |
| Fields | three labelled dropdowns: Your role, How many companies?, What do you need? | two buttons, no fields | **matches in position**; the two unsupported dropdowns are disabled and truthful |
| Primary action | full-width “Continue” | “Create a company” + “Join an invited company” | **matches** |
| Secondary | centred “Back” and “Save and exit” links | absent | **matches** |
| Helper type | smaller and quieter than the label | unstyled default (larger than the label) | **matches** (12px muted) |

The approved board also asks for a role preference and a company count. Neither
has a backend field, so they are rendered in the approved position but are
**disabled and never collected**. Access is never granted by these answers.

## 2. Reference properties (ONB-JOIN, premium review p. 7)

| Property | Approved board | Before (a018718) | After |
| --- | --- | --- | --- |
| Heading | “Join an invited company” | same | **matches** |
| Subtitle | “Complete your workspace setup.” | “Accept the invitation from your email…” | **matches** |
| Field label | “Invitation” | “Invitation code” | **matches** |
| Placeholder | “Open invitation link / enter supported code” | “Paste the code from your invitation” | **matches** |
| Role row | “Your role” = “Provided by company administrator” | absent | **matches** (read-only, never collected) |
| Primary action | “Accept invitation” | “Join company” | **matches** |
| Secondary link | “Create my own company instead” | absent | **matches** |

## 3. Shared layout discrepancies handed to FreePi 1

`AuthSplitLayout`, `stitch.css` and `globals.css` are FreePi 1's files and were
**not** modified. The following are still visible against the approved boards
and belong to that surface (full request: `PARTICLE1_V3_SHARED_LAYOUT_REQUEST.md`):

1. Desktop split proportions: the form column is narrow (≈329 px at 1440) so
   approved headings wrap; the board gives the form roughly 62% of the card.
2. Brand headline is set in a serif display face; the board uses a bold sans.
3. Form content is vertically centred, leaving large empty space above and
   below; the board anchors it to the top of the card.
4. The decorative green disc is clipped into a flat blob.
5. Brand badge reads “invoiAI”, the footer “InvoiAI”.
6. Mobile header height and the “Help” affordance differ from the board.

## 4. Artifacts

`after/onb-01-entry-{desktop,tablet,mobile,mobile-320}.png`
`after/onb-join-entry-{desktop,tablet,mobile,mobile-320}.png`
`after/onb-join-code-{desktop,tablet,mobile,mobile-320}.png`

Captured with: Chromium (pinned Playwright build), DSF 2, en-GB, UTC,
`prefers-reduced-motion: reduce`, fixture `/api/bff/**` responses, a local
fixture session cookie, and **no real credentials, session cookies, MFA secrets
or invitation tokens** (the demo code is a synthetic string).

Measured at capture time: **no horizontal overflow at 1440 / 768 / 390 / 320 on
any of the three states**. Every button and link is ≥44 px tall. One native
`<select>` is 38 px tall, matching the approved board's input height.

## 5. Before captures

The `before` state is the Batch V3-2 evidence set:
`docs/product-audit/visual-evidence/particle1-v3/join/` in the worktree, which
holds the same three routes captured before this correction.

## 6. Canvas similarity (V3-3 final)

Method: `frontend/tests/visual/score-boards.mjs` — full Chromium, no extra
package. The reference board band is detected from the private page render
(rows/columns with a dense navy run) and both images are drawn to a 512×384
canvas; the script reports exact-pixel equality and the normalised mean
absolute RGB similarity `1 − meanAbs/255`. Side-by-side images are written next
to the scores (private).

| Board | Reference page | Exact pixel equality | Mean abs RGB | Normalised similarity |
| --- | --- | --- | --- | --- |
| ONB-01 (entry) | `boards/page-07.png` | 0.1 % | 95.3 | **62.6 %** |
| ONB-JOIN (code) | `boards/page-07.png` | 0.1 % | 95.0 | **62.7 %** |

Both clear the 50–60 % target. Caveat stated plainly: the detected band is the
whole page-7 board row, so these numbers measure the shared authentication
composition more than the individual screen; exact-pixel equality is
near-zero because reference and runtime render entirely different pixel grids.

## 7. Individual board comparisons (final)

Manual crop manifest (`frontend/tests/visual/score-board.mjs`), no auto-detection.
Reference crops are the per-card rectangles of the private page render; the
actual side is the 1440x900 runtime capture. Both are drawn to a 480-px-wide
canvas; exact-pixel equality and normalised mean-absolute-RGB similarity are
reported separately. Side-by-sides: `scored/<name>-side-by-side.png` (private).

| Board | Reference | Crop (x,y,w,h) | Exact pixel | Mean abs RGB | Similarity |
| --- | --- | --- | --- | --- | --- |
| Sign in (login) | page-01 | 190,268,395,497 | 0.2 % | 51.3 | **79.9 %** |
| Sign up | page-01 | 603,268,397,497 | 0.2 % | 59.8 | **76.6 %** |
| Reset / forgot | page-01 | 1014,268,396,497 | 0.2 % | 49.5 | **80.6 %** |
| ONB-01 | page-07 | 40,272,1040,492 | 0.2 % | 99.1 | **61.1 %** |
| ONB-JOIN | page-07 | 40,272,1040,492 | 0.1 % | 100.3 | **60.7 %** |

All five clear the 50–60 % target. Remaining boards (verify-email, MFA, recovery
codes, ONB-02…07) are captured in `family/` for the next pass but are not yet
scored: their reference cards live on pages 4–10 and need the same per-card
crop boxes measured first.

## 8. Correction — shared extraction library was duplicated

Kevin asked why ONB-01 and ONB-JOIN shared one crop box. The answer is a defect
in the shared library: **every `authority-extracts/boards/page-XX.png` is the
same image** (page 1, the authentication family). Verified by checksum — 10
files, one hash:

```
074ec9d4377df7d8e450c6a1f2c98bae  page-01 .. page-10
```

Consequences:
* The **authentication-family scores are valid** — page 1 is genuinely that
  page.
* The earlier **ONB-01 62.6 % / ONB-JOIN 62.7 % were invalid** — they compared
  our onboarding screens against the auth-family page. Those numbers are
  withdrawn.

### Corrected individual measurements

Derived from a fresh render of the private PDF (`ref-pages/nav-NN.png`, kept in
this private folder) with the ONB-01 desktop board measured at
**(336, 274, 887, 555)**:

| Board | Reference | Crop | Exact pixel | Mean abs RGB | Similarity |
| --- | --- | --- | --- | --- | --- |
| ONB-01 | nav-08 (p. 7) | 336,274,887,555 | **50.8 %** | 37.9 | **85.2 %** |

`ONB-JOIN` starts at y≈905 on the same page and is cut off at the bottom of the
render (only ~145 px is visible), so its full desktop board is not available for
a complete comparison yet — the partial strip scores 85.4 % but is not a board
score and is not reported as one.

Still outstanding: verify-email, MFA, recovery codes and ONB-02…07 individual
crops (their reference pages must be re-rendered, since the shared library is
duplicated).
