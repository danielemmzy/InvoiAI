# batch-03-reports — AP reports and insights visual evidence

Freebuff's `AgingStitch.tsx` and `InsightsStitch.tsx` (from `fffaaaa`, handoff `f9eceb9a`) are
recovered on this branch and captured against a production build of this candidate. Capture
contract and thresholds are the same as `../batch-03-payments/README.md`: the approved reference
HTML is rendered at the frame's own CSS viewport and device scale factor, the application is
captured on the same native pixel grid, and nothing is resized, stretched, masked or blurred.

## Candidate metrics (10 frames)

| Frame | Reference screen id | Identical % | Mean abs Δ | Δ>8 | Δ>16 | Δ>32 | Unmatched px |
|---|---|---|---|---|---|---|---|
| reports-aging | `ac91982621e9406398fd80842be7feb3` | 53.781 | 13.837 | 2,579,185 | 877,628 | 773,720 | 0 |
| reports-insights | `8d1daa52c6d046a1b51e16851bbabab4` | 59.879 | 8.803 | 1,060,668 | 502,929 | 397,766 | 0 |
| reports-aging-zero | `9d8fee2776414a6284472a22ded99c80` | 42.142 | 18.317 | 1,382,024 | 799,947 | 734,350 | 0 |
| reports-aging-export | `8e839bd93e744e3cb5eb1c87566defb9` | 12.703 | 73.147 | 4,218,122 | 3,708,420 | 2,990,469 | 0 |
| reports-aging-delinquency | `c65d9856db39405da64ea04e3846ac79` | 32.419 | 14.379 | 2,049,517 | 1,254,456 | 932,044 | 0 |
| reports-insights-loading | `8d1daa52c6d046a1b51e16851bbabab4` | 54.003 | 6.023 | 1,162,929 | 315,382 | 219,101 | 0 |
| reports-insights-empty | `7ffb2d1ff3f243c784d40eac22f7abeb` | 78.278 | 7.051 | 577,314 | 348,792 | 279,580 | 0 |
| reports-insights-error | `b558f0b05c23425888fdcca279f3ede2` | 77.262 | 7.971 | 810,978 | 370,707 | 290,114 | 0 |
| reports-aging-mobile | `8656b081ff15425a825bf9401fcaa4da` | 62.696 | 12.711 | 404,707 | 273,941 | 223,490 | 0 |
| reports-insights-mobile | `3c074485257340e9a7a8730ac2f9e921` | 49.828 | 13.088 | 624,954 | 362,137 | 292,585 | 0 |

Reference and application dimensions match exactly on every frame (0 unmatched pixels) and no frame
has horizontal overflow at its width. Percentages are raw Stitch comparisons, never acceptance.

**One correction to the previous checkpoint:** `8d1daa52…` is titled *AP Insights — Loading &
Generating Insights*, so it is the reference for the **loading** state. The earlier
`reports-insights` capture compared the ready state against it. That pairing now lives in
`reports-insights-loading`; `reports-insights` is kept as the ready-state capture against the same
reference and is read as a state mismatch, not a layout result.

## Per-state fixtures (no fabricated metrics)

`tests/visual/reports-fixtures.mjs` gained `agingResponse({ zero: true })` — five buckets at zero
with an empty supplier list, which is what the aging contract returns for a filtered result set with
no open balances. `tests/visual/fixtures.mjs` gained `reportsState`:

| reportsState | Behaviour | Frame |
|---|---|---|
| `frame` (default) | contract-shaped buckets, vendors and insights | reports-aging, reports-insights |
| `zero` | zero buckets, no supplier rows, no insights | reports-aging-zero, reports-insights-empty |
| `aging-error` | `503` from the aging read model only | (available, not yet captured) |
| `insights-error` | `500` from `/insights` only; summary/vendor data stays available | reports-insights-error |
| `insights-deferred` | the `/insights` response is never sent, so the loading state is real | reports-insights-loading |

The zero-state frame types one constraint into the search field
(`[data-anchor='aging-search']`) before capture, because the approved reference draws the recovery
UI with filters applied — the constraint chips only exist when a filter is active.

## Changes to the recovered screens

- Both screens nested a second `<main>` inside the shell landmark. Replaced with a `div` carrying
  the same classes; `main_count` verified 2 → 1, percentages unchanged.
- The aging export dialog was a hand-rolled overlay with no focus management. It now renders inside
  the verified shared `ModalShell` (focus moves in, is trapped, `Escape` closes, focus returns to
  the trigger, background scroll locked). Visual output is unchanged apart from the overlay token
  (`bg-inverse-surface/50` → `bg-surface-dim/40`).
- Frame-driving anchors added: `aging-export-open`, `aging-search`, `aging-delinquency`,
  `aging-main`, `aging-export-dialog`. No copy, data or gating behaviour changed.
- Contract-shaped fixtures added (`reports-fixtures.mjs`): aging buckets and supplier rows, top
  vendors, insights. Bucket totals are internally consistent so percentages and delinquency splits
  are derived rather than invented per element.

## Remaining gaps in this family

- `reports-aging-export` is 12.703 %: the reference draws a full audit-snapshot panel with a
  generated hash and controller sign-off. No immutable-snapshot contract exists, so the dialog is
  rendered as a gated state and the missing panels are stated rather than invented.
- The zero-state reference draws Operating Legal Entity / Aging Horizon / Liability Threshold
  selectors. Only the deadline, currency and keyword filters have a contract, so those three
  controls are absent rather than decorative.
- `reports-aging-delinquency` (32.419 %) draws vendor intervention and dossier-export controls that
  are gated in this release.

## Reproduce

```bash
cd frontend
npm run build && npx next start -p 3156
for f in reports-aging reports-insights reports-aging-zero reports-aging-export \
         reports-aging-delinquency reports-insights-loading reports-insights-empty \
         reports-insights-error reports-aging-mobile reports-insights-mobile; do
  node tests/visual/frame-compare.mjs "$f" --base=http://127.0.0.1:3156 --batch=batch-03-reports
done
```

Everything here is fixture-backed visual evidence, not authenticated backend acceptance.
