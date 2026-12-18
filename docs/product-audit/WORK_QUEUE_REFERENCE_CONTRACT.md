# Shared frontend design system — contract for parallel agents

Status: **candidate**, pending independent visual approval of the Work Queue
reference implementation (commit `22151ad`). Published so FreePi 2, Hermes and
Freebuff can read the contract before adopting it, and so no one rebuilds a
second shell.

Visual authority: the approved Stitch project `2880789520122948086`. This
document describes the implementation of that design, not a new design.

## 1. What exists today

| File | Owns |
| --- | --- |
| `frontend/src/app/stitch.css` | Tokens + every shared primitive. Scoped to `.sk-app`; no global element selectors. |
| `frontend/src/components/stitch/StitchShell.tsx` | Rail, top bar, page canvas, mobile bar and bottom navigation. |
| `frontend/src/components/stitch/WorkQueueStitch.tsx` | The reference screen. Feature modules should copy its patterns, not import it. |

`frontend/src/app/stitch.css` is imported by `StitchShell.tsx`, so any route that
mounts the shell gets the design system with no extra setup.

## 2. Tokens (do not invent values)

Transcribed from the Stitch project metadata. Use the CSS variables, never raw
hex values.

```
surfaces   --sk-surface-white #FFFFFF   --sk-page-bg #F7F9FF
           --sk-surface-container-low #F3F2FF   --sk-surface-container #ECECFF
ink        --sk-on-surface #151A32   --sk-text-secondary #5D6886
brand      --sk-primary #0040DB   --sk-primary-container #315CF6   --sk-secondary #294BDC
borders    --sk-border-subtle #DCE3F7   --sk-border-strong #BFCBFF   --sk-outline-variant #C4C5D8
semantic   --sk-success-text #0F6B4A / --sk-success-bg #EFFAF4
           --sk-warning-text #8A5A00 / --sk-warning-bg #FFF8E8
           --sk-error-text #B4232F  / --sk-error-bg #FDF1F2
radius     --sk-r 4px   --sk-r-lg 8px   --sk-r-xl 12px   --sk-r-full 9999px
spacing    --sk-xs 4   --sk-sm 8   --sk-md 16   --sk-lg 24   --sk-xl 32   --sk-2xl 48
elevation  --sk-shadow-sm   0 1px 2px rgba(0,0,0,.05)
           --sk-shadow-rail 0 1px 8px rgba(16,21,45,.06)
           --sk-shadow-head 0 1px 8px rgba(16,21,45,.04)
```

Type scale is DM Sans only: `sk-headline-lg` 32/40 -0.02em 600, `sk-headline-md`
24/32 600, `sk-headline-sm` 20/28 600, `sk-title-md` 16/24 600, `sk-title-sm`
14/20 600, `sk-body-lg` 16/24 400, `sk-body-md` 14/20 400, `sk-body-sm` 12/16
400, `sk-label-md` 13/16 500, `sk-label-sm` 11/14 +.04em 600, `sk-amount-lg`
24/32 600, `sk-amount-md` 14/20 600.

Icons are Material Symbols Outlined ligatures via `.sk-i` (sizes: default 20,
`.sk-i-18`, `.sk-i-16`, `.sk-i-14`). Both fonts load from Google Fonts in
`globals.css`; do not add a second icon set.

## 3. Shell contract

```tsx
import StitchShell from "@/components/stitch/StitchShell";

<StitchShell
  counts={{ invoices, exceptions, approvals }}   // rail badges; omit for none
  workspace={{ name: "Northwind Trading Ltd", entity: "AP entity" }}
  user={{ name: "Sarah Jenkins", role: "AP Specialist" }}
  reportingCurrency="GBP"
  erpLabel="quickbooks synced"                   // optional; shows the mobile status pill
>
  {/* page content */}
</StitchShell>
```

Geometry the shell guarantees (measured against the reference, within 1 px):

- rail: fixed, 256 px, white, `--sk-shadow-rail`; nav rows 36 px, 8 px radius,
  active row `--sk-surface-container` with `--sk-primary` text
- top bar: fixed, top 0, left 256, height 64, `rgba(255,255,255,.95)` + blur
- canvas: `.sk-canvas` — `max-width: 1720px`, `padding: 24px`, `gap: 16px`
- below 1024 px: 60 px compact bar + 64 px fixed bottom navigation, content
  padding `16px 16px 112px`

Page content must start with `.sk-canvas` (or the shell's children directly for
mobile-only screens) and must not set its own page background.

## 4. Shared primitives

Already implemented in `stitch.css`; reuse them instead of styling from scratch:

`.sk-page-head` + `.sk-headline-lg` + `.sk-page-sub` + `.sk-page-actions`
`.sk-btn --primary | --secondary | --ghost` · `.sk-tabs` `.sk-tab`
`.sk-card` `.sk-kpis` `.sk-kpi-*` `.sk-trend`
`.sk-panel` `.sk-filters` `.sk-field` (`--search`/`--select`/`--pair`) `.sk-chips`
`.sk-chip` `.sk-reset` `.sk-result-count`
`.sk-table-card` `.sk-table` `.sk-table-foot` `.sk-pager`
`.sk-badge --ok | --warn | --error | --neutral | --primary`
`.sk-stage` `.sk-stage-dot` `.sk-prio --urgent|--high|--medium|--low`
`.sk-state` `.sk-skeleton` `.sk-bulk` `.sk-scrim` `.sk-drawer`
mobile: `.sk-mobile-head` `.sk-segment` `.sk-mobile-search` `.sk-mobile-card`
`.sk-mobile-card-top` `.sk-mobile-card-meta` `.sk-mobile-card-foot`

## 5. Rules for adopting it

1. Mount `StitchShell` for the route; do not build a second rail, top bar or
   bottom navigation.
2. Style with the tokens and primitives above. A value that is not in this
   document must come from the screen's own Stitch reference — measure it, do
   not approximate it.
3. Do not edit `stitch.css` or `StitchShell.tsx` for a single screen's needs.
   Send the change to the design-system owner (see the ownership register) with
   the reference screen id and the measured value.
4. Keep the previous design untouched on routes you have not yet brought onto
   the Stitch shell. Do not mix the two systems inside one screen.
5. Twice-measured numbers only: any claim that a screen matches its reference
   must cite an anchor table or a difference image, not an impression.
6. Data comes from the existing hooks. Fixtures are for verification captures,
   never for the shipped component.

## 6. Verification harness (reusable)

In `/home/developer/stitch-recovery/`:

- `wq-fixtures.mjs` — reference-dataset fixtures through the real API contracts
- `capture-wq.mjs` — Playwright capture at the exported viewport/DPR,
  per-shot `fullPage`, hardened against cold-compile races
- `measure-pair.mjs` — anchor-by-anchor geometry diff (reference vs app)
- `compare-frames.mjs` — undistorted side-by-side, 50 % overlay, amplified
  pixel difference, and the metric block quoted in review packages

Copy the pattern for another screen family: point `REF_HTML` at that screen's
artifact, map the anchors, capture at `declared px / dpr`.

## 7. Known constraints

- The shipped desktop JPEG artifacts contain the app chrome only (0.0-0.1 % ink
  in the content area). Always compare against a 1:1 render of the HTML
  artifact at the exported viewport and device scale.
- Mobile artifacts are viewport captures (780 px wide); compare mobile with
  `fullPage: false` and a matching viewport, never by scaling a full-page shot.
- DM Sans and Material Symbols load from Google Fonts; offline builds must not
  be used to judge fidelity.
