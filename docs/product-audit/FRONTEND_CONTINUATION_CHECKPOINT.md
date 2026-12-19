# FreePi 1 — customer frontend continuation checkpoint

Living file. Rewrite it at the end of every implementation batch so a fresh session
resumes from measured state instead of re-auditing. Keep it short; the registers
remain the long-form record.

## Identity

- Worktree: `/home/developer/invoiai-frontend-launch`
- Branch: `feat/stitch-frontend-phase-ii`
- Foundation commit: `95c470f` (frontend engineering skill foundation, unchanged)
- Design authority: Stitch project `2880789520122948086`; reference package
  `/home/developer/stitch-recovery/screens/` (280 screens)

## Last batches

### batch-02 · second batch — three desktop Work Queue frames captured (production build)

| Frame | Reference | Differing pixels | Mean channel diff |
| --- | --- | --- | --- |
| `wq-invoices-desktop` | `e3f66fbb…` | **16.51%** | 8.99 |
| `wq-exceptions-desktop` | `f2fe2a54…` | **37.28%** | 8.22 |
| `wq-approvals-desktop` | `2e7707f1…` | **28.63%** | 8.86 |

**Measurement correction carried forward:** the first batch's "10.46%" after-value was captured
from a `next dev` instance and is not comparable with the production-build numbers above. The
same tree serving a production build measures 16.51% on that frame. All frame numbers from here on
are taken from `next start` on a fresh `npm run build`, and the reference images and application
images are both 3200-wide native frames (no resizing).

Shared header corrections in this batch, agreed by **all three** frames: page-header actions are
44px tall (reference box `134x44` at `y=88`), the secondary action reads "Export CSV", and
`.sk-headline-lg` tracking is `-0.025em` (reference h1 is 169px wide, was 183px).

### Reference inconsistency found (do not chase it)

The three approved desktop frames draw the *tab strip* three different ways:

| Frame | Tab strip | First tab |
| --- | --- | --- |
| Invoices | bare row at `y=173`, no track | `287,173 162x32` |
| Exceptions | bare row at `y=156`, no track | `280,156 150x34` |
| Approvals | white track `280,152 976x52`, `p=6` | `286,158 198x40` |

One shared shell cannot satisfy all three. The canonical generation is the **Approvals** frame
(track + 40px tabs), which is what `StitchShell`/`.sk-tabs` already implement; the Invoices and
Exceptions frames are recorded as a documented deviation pending a product-owner ruling on which
generation wins.

### batch-02 · first batch — invoices frame corrections

| Field | Value |
| --- | --- |
| Evidence | `docs/product-audit/visual-evidence/batch-02/wq-invoices-desktop/` |
| Verification | type-check clean · 68 unit tests pass · lint 0 errors · production build OK |
| Committed | `3ac033f` |

### Corrections in this batch

1. Web fonts moved out of `@import` (dropped by the production CSS pipeline) into
   `app/layout.tsx` `<link>` — every build previously fell back to generic sans-serif.
2. Due-date column draws the approved tinted "date · Overdue" pill instead of a
   two-line stack; issue dates are single-line `.sk-date-cell`.
3. Status pill agrees with the due column: an unsettled invoice past its due date
   reads Overdue regardless of workflow stage.
4. Removed three KPI decorations the contract cannot support: the vendor count in a
   growth-trend slot, the live dot on "open vendors", and the page's overdue total
   labelled as an overdue invoice count. Deleted the extra `status=overdue` query it existed for.
5. `money()`/`compact()` return an em dash for a non-finite amount instead of `£NaN`.
6. Reporting amount line shows the reporting currency code; tab strip keeps `p-1.5` at
   every desktop width (the 9px override shifted the whole page 6px).

### Harness (new, committed)

`frontend/tests/visual/` — `frames.mjs` (six Work Queue frames, desktop + mobile),
`fixtures.mjs` (deterministic BFF fixtures), `frame-compare.mjs`
(reference HTML rendered at the frame's own CSS viewport and device scale factor,
then compared at native pixels; writes the six artefacts + `verification.json`).
Run: `node tests/visual/frame-compare.mjs <slug> --base=http://127.0.0.1:3121`.

## Outstanding, in priority order

1. **Work Queue exceptions + approvals internals**: both frames are structurally short of the
   reference, not cosmetically. Exceptions worst bands are the tab strip (`y 159–188`) and the
   filter toolbar columns (`x 502–576`, 14.3k score); approvals worst band is the whole right-hand
   detail column (`x 872–1232`, 52.4k score). **Measured:** the reference detail card is
   `859,436 397x729` `p:16` white `r:12`; the implementation already lays out
   `.sk-approval-split` `7fr 5fr` + 16px gap = a 400px right column at `x≈856`, i.e. the *columns*
   agree. The 52.4k column score therefore comes from the card's **internal content and its
   vertical start**, not its width — the reference stacks an action-required header, the amount,
   a 3-way-match block and a decision footer that the implementation does not draw in that order.
   Confirm the implementation's rendered detail box height/`y` before changing the grid.
2. **Three mobile frames not captured**: `wq-invoices-mobile`, `wq-exceptions-mobile`,
   `wq-approvals-mobile` are registered in `frames.mjs` with no evidence folder yet and no
   geometry pairs (shell anchors differ on mobile).
2. **Auth family structural correction (07/08)**: reference is a centred card with a
   24px heading; `(auth)/reset-password` and `(auth)/verify-email` are still split-hero
   with a 48px heading.
3. **10 Billing & Usage content** — ~30% of pixels differ; usage/subscription sections
   are laid out differently from the reference.
4. **09 General Settings sub-sections** — 7.07% residual after the shell fix.
5. Families 01–06 belong to the other frontend agent; Hermes and Freebuff families are
   untouched here.

## Boundaries

- No backend, migration, environment, Stitch-export or platform-console file is modified.
- Fixture-backed visual evidence only; no authenticated backend, provider or MFA
  acceptance is claimed by any screenshot in this worktree.
- Frozen acceptance candidates from Campaign III/IV are not touched (see the
  ownership register, change protocol rule 4).

## Next executable action

Rebuild the Work Queue **approvals detail card internals** to the `2e7707f1…` frame. The grid is
already correct (see above); the work is the card's content order and vertical rhythm against a
reference card of `397x729` starting at `y=436`. Measure with
`node tests/visual/frame-compare.mjs wq-approvals-desktop --base=<prod>`; the baseline to beat is
28.63%. Do not re-measure `wq-invoices-desktop` (16.51%) or re-open the tab-strip deviation.
