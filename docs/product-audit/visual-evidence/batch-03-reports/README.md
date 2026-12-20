# batch-03-reports — AP reports and insights visual evidence

Freebuff's `AgingStitch.tsx` and `InsightsStitch.tsx` (from `fffaaaa`, handoff `f9eceb9a`) are
recovered on this branch and captured against a production build of this candidate. Capture
contract and thresholds are the same as `../batch-03-payments/README.md`.

## Candidate metrics

| Frame | Reference screen id | Identical % | Mean abs Δ | Δ>8 | Δ>16 | Δ>32 | Unmatched px |
|---|---|---|---|---|---|---|---|
| reports-aging | `ac91982621e9406398fd80842be7feb3` | 53.781 | 13.837 | 2,579,185 | 877,628 | 773,720 | 0 |
| reports-insights | `8d1daa52c6d046a1b51e16851bbabab4` | 59.879 | 8.803 | 1,060,668 | 502,929 | 397,766 | 0 |

Reference and application heights match exactly on both frames; 0 unmatched pixels.

## Changes to the recovered screens (pixel-neutral)

- Both screens nested a second `<main>` inside the shell landmark. Replaced with a `div` carrying
  the same classes; `main_count` verified 2 → 1 with the identical percentages above.
- Contract-shaped fixtures added (`reports-fixtures.mjs`): aging buckets and supplier rows, top
  vendors, insights. Bucket totals are internally consistent so percentages and delinquency splits
  are derived rather than invented per element.

## Frames still to capture for this family

The remaining approved report frames each need a per-state fixture, so they are deliberately not
captured yet rather than captured against the wrong data:

| Frame | Screen id | Needs |
|---|---|---|
| AP Reports — Empty Filtered Zero-State & Recovery | `9d8fee2776414a6284472a22ded99c80` | an aging response with zero open balances |
| AP Reports — Export Aging Report & Audit Snapshot | `8e839bd93e744e3cb5eb1c87566defb9` | export dialog action anchor |
| AP Reports — Delinquency Risk & Overdue Stratification | `c65d9856db39405da64ea04e3846ac79` | delinquency view action anchor |
| AP Insights — Loading & Generating Insights | `8d1daa52c6d046a1b51e16851bbabab4` variants | deferred `/insights` response |
| AP Insights — Empty & Dismissed / Load Failure & Retry | `7ffb2d1f…`, `b558f0b0…` | empty and 5xx fixture variants |
| Mobile AP Aging / Mobile AP Insights | `8656b081…`, `3c074485…` | 390 px viewport entries |
