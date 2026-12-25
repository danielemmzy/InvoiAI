# V3 visual fidelity — FreePi 1 (Batch V3-3, Product Owner amendment)

Source: `a08309a` (on `feat/v3-frontend-core`).
Build identity at that source: `265c1Q3B5vt2Bgbvu-o79`.
Authority: private V3 pack, both PDFs verified against `SHA256SUMS`
(`3ee63f47…` functional, `1feb7a49…` visual).

## 1. Canonical visual contract (from the approved foundation board)

| Token | Approved value | Applied to |
| --- | --- | --- |
| Page background | `#F5F8FD` | `--surface-page` |
| Navy | `#0E1C36` | `--ink-primary`, `--surface-inverse` |
| Action blue | `#234EDC` | `--accent-primary` |
| Teal (verified / confirmed) | `#087C6A` | `--success`, `--accent-confirmed` |
| Amber (needs attention) | `#915608` | `--warning` |
| Rose (blocking) | `#B4233D` | `--danger` |
| Violet (processing / intelligence) | `#6F49C8` | `--status-processing` (new) |
| Border | `#D9E2F0` | `--border-subtle` |

Geometry constants added: 44px minimum targets, 56px desktop rows / 84px mobile
rows, 38px table header, 10px card radius. Icon contract (2px stroke at 24px,
tinted 40px square) is recorded for component work; not yet re-audited everywhere.

## 2. Shared authentication layout — corrected

Board AUTH-02 (desktop 1440×900): brand panel left, white form surface taking
the larger share, 600px form column, 48px primary action.

| Measurement | Board | Before | After (`a08309a`) |
| --- | --- | --- | --- |
| Form column width (desktop) | 600px | ~448px (8/4 split) | **600px** |
| Primary action height | 48px | 44px | **48px** |
| Brand / form split at ≥1280 | ≈42 / 58 | 58 / 42 | **42 / 58 (5/12, 7/12)** |
| Page background | `#F5F8FD` | `#F7F9FF` | **`#F5F8FD`** |
| Mobile form start (390×844) | first screen | y=888 (below fold) | **y=585** |
| Mobile form start (320×700) | first screen | y=1477 | **y=749** |
| Horizontal overflow 390 / 320 | none | none | **none** |

Mobile: the desktop brand narrative (feature list, workflow card, status card)
is hidden by the shared layout so the form is the first task.

Measurement file and captures (private):
`/home/developer/invoiai-v3-handoff/evidence/visual-fidelity/freepi1/`
— `auth-board-measurements.json`, `auth-02-login-{desktop-1440,mobile-390,mobile-320}.png`.

## 3. Honest limits of this pass

- **No pixel similarity score is reported.** The approved boards are inside the
  private PDFs and this environment has no PDF rasteriser (`pdftoppm`, PyMuPDF
  and pypdf are all absent) and no network budget to install one. A similarity
  percentage I did not measure would not be evidence. The comparison here is
  geometric (board coordinates from the approved foundation page vs. rendered
  DOM boxes), which is directly measurable and is what the numbers above are.
- **Not yet compared board-by-board:** Overview, Work Queue, Payments, Settings,
  Team, Billing, Integrations, Reports, reconciliation and the app shell. The
  token layer is now shared, so those surfaces inherit the corrected palette, but
  their layout has not been re-measured against their boards in this pass.
- **FreePi 3's pages** consume the shared `auth-stitch.css`; the corrected split
  and mobile rules apply to them automatically. Their page-specific markup was
  not edited here.
- The shell (sidebar 248px, topbar 64px, content 1128px) is recorded in the
  contract but the shell geometry was not changed in this pass.

## 4. Next dependency-ready steps

1. Rasterise the private boards locally (needs a PDF renderer) and run the
   documented RGB-difference similarity method per board.
2. Apply the same geometry checks to the shell, Overview and Work Queue.
3. Re-run the union regression and one fresh build after each correction.


## 5. Shared auth-layout request closed (25 Dec 2026)

Source `eaa173d`, build `YsqyIytRwLYnWGN3S0f1a`. All six items of
`contracts/particle1-v3-shared-layout-request.md`:

| # | Discrepancy | Resolution |
| --- | --- | --- |
| S1 | 2:1 split, 329px form column | brand 5/12, form 7/12 from 1280px; form column 600px |
| S2 | serif brand headline | `var(--font-ui)` bold, letter-spacing -0.02em (measured: "DM Sans") |
| S3 | form vertically centred | top-anchored (`justify-content: flex-start`) |
| S4 | disc clipped flat | removed (`display: none`) |
| S5 | "invoiAI" vs "InvoiAI" | markup and status both read InvoiAI |
| S6 | mobile header height / Help | compact 68px navy header; form first |

Legacy treatment removed: serif display headings on both variants, the login
teal orb, the sign-up gold mark and green suffix, the `#0e1424` panel and the
36px card radius. Both variants now use navy `#0E1C36`, cobalt `#234EDC`
(measured `rgb(35, 78, 220)`) and a 12px card radius.

### Mobile composition (measured, build `YsqyIytRwLYnWGN3S0f1a`)

| Viewport | Brand header | Form card top | Primary action | Overflow |
| --- | --- | --- | --- | --- |
| 390×844 | y=132 h=68 | **y=212** (was y=585) | y=606, 358×48 | none |
| 320×700 | y=60 h=68 | **y=140** (was y=749) | y=534, 288×48 | none |

Both widths now show the whole sign-in form and its primary action inside the
initial viewport. Captures: `auth-02-after-{desktop-1440,mobile-390,mobile-320}.png`
and `auth-board-measurements-after.json` in the private evidence folder.

### Still not done in this pass

- Native board images still cannot be rasterised here (no PDF renderer), so no
  pixel-similarity percentage is claimed.
- The signed-in customer screens (Overview, Work Queue, Payments, Settings,
  Team, Billing, Integrations, Reports, shell) were not re-compared board by
  board in this pass.

## Individual comparisons — not claimed (25 Dec 2026)

The 66–70 % figures are from the canvas scorer, which detects the same band on
every board page (`x=20, y=272, w=1580, h=492`). They measure shared composition,
**not** per-screen fidelity, and are not individual visual acceptance.

Established instead: 18 private captures (1440×900 / 390×844), all 200, 0 px
overflow, 0 page errors, correct headings, none redirected to MFA. Three
byte-identical captures were traced to the `/mfa` step-up page, discarded and
re-taken. Eight private side-by-sides exist.

Still owed: hand-authored per-board crops so route, state, viewport and scale
match, then a comparable similarity per board.
