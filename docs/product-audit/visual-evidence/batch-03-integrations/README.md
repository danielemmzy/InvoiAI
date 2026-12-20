# batch-03-integrations — ERP integrations visual evidence

The recovered Freebuff integrations screen (`feat/stitch-payments-reporting-freebuff`,
implementation `fffaaaa`, handoff `f9eceb9a`) is preserved and verified on this branch. Capture
contract, comparison method and thresholds are identical to `../batch-03-payments/README.md`:
reference HTML rendered at the frame's own CSS viewport, production build of this candidate,
device scale factor 2, deterministic `/api/bff/**` fixtures, native pixels, nothing resized.

## Candidate metrics

| Frame | Reference screen id | Identical % | Mean abs Δ | Δ>8 | Δ>16 | Δ>32 | Unmatched px |
|---|---|---|---|---|---|---|---|
| erp-integrations-hub | `cc8883981d734063982fe84f414ac16e` | 57.249 | 11.783 | 2,767,310 | 1,496,812 | 1,039,803 | 0 |
| erp-connect-modal | `7ee2ae4f0c0541d99b657b651406e698` | 57.101 | 14.260 | 1,231,499 | 736,168 | 581,748 | 0 |
| erp-sync-error | `ed59b842d273440581a073f76daba3ec` | 32.097 | 51.314 | 6,178,837 | 5,554,644 | 5,320,604 | 0 |
| erp-sync-progress | `f751d97c776241e2b76b916134090026` | 30.600 | 38.338 | 3,649,207 | 2,453,809 | 2,372,495 | 0 |

Reference and application heights match exactly on all four frames (0 unmatched pixels), so the
remaining distance is content and tone, not layout scaffolding.

## Why the two sync frames are further away

The approved frames draw an enterprise SAP S/4HANA estate: mTLS connectors, per-entity sync
counters ("412 / 412 records"), `#SYNC-9481` identifiers, sync intervals and vendor attachment
telemetry. The backend contract exposes `GET /integrations`, `GET /ap/erp-sync` (attempt state,
correlation id, error code, retryability) and `GET /ap/accounting-tax-mappings`, and nothing else.
The screen renders what the contract returns — attempt states, error codes, retry eligibility —
and states the boundary instead of inventing SAP telemetry.

## Changes made to the recovered screen (pixel-neutral)

- Markup fix: the screen wrapped its content in a second `<main>`, nesting page landmarks. It now
  uses a `div` with the same classes; verified `main_count` 2 → 1 with identical percentages
  unchanged (57.249 / 57.101 / 32.097 / 30.600).
- Keyboard parity: Escape closes both provider dialogs and focus moves into the dialog on open.
- Permission gate: the two OAuth buttons are disabled without `finance:manage` (server still
  enforces the grant); verified enabled/disabled in both permission states.
- One shared shell-identity helper now provides the shell user/workspace labels.
- Duplicate `onClick`/`onClickCapture` pair on the live-logs button replaced by one handler.
- `data-anchor` hooks added for the four frames (`connect-open`, `sync-error-open`,
  `sync-logs-open`, `disconnect`).

## Functional verification (fixture-backed, not acceptance)

Connect dialog and recovery dialog open, trap focus and close on Escape; retry button is enabled
for a retryable attempt; tax mappings render; no console errors; no horizontal overflow at 390 px;
`Trigger Sync Cycle` disabled without the management grant.
