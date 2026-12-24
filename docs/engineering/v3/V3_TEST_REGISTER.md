# V3 test register — FreePi 1

Run with `cd frontend && npm test` (node 22.23.5, `node --test`).

## Inventory

Baseline preserved: the 298-test inventory is unchanged and still runs.

New suites added in Batch V3-2:

| File | Tests | Covers |
| --- | --- | --- |
| `src/lib/v3Overview.test.ts` | 15 | HOME-01 card count and order, authoritative counts, unavailable receipts card, currency grouping, loading/error/unknown states, real zero stays zero, exact navigation, workspace fence, per-workspace query key |
| `src/lib/paymentLifecycle.test.ts` | 11 | seven payment stages, approval is not settlement, instruction outranks approval, paid instruction never claims settlement, recordable handoff states, submission gates, idempotency key, voucher identity |
| `src/lib/reconciliationOverview.test.ts` | 11 | seven buckets in contract order, unavailable is not zero, exact decimal strings, no combined total, per-currency listing, malformed amount dropped, read-only authority, fail-closed payload |
| `src/lib/settingsForm.test.ts` | 9 | field validation, server record read without invention, unsaved-change noise tolerance, readback-confirmed save, unconfirmed and unreadable outcomes |
| `src/lib/teamAccess.test.ts` | 11 | invitation stages, delivery never claimed, unknown not pending, owner not assignable, no self-role change or self-removal, last owner protected, cross-workspace refusal, invitation wording |
| `src/lib/integrationsView.test.ts` | 6 | per-provider reading, connected/disconnected from the active flag, no live provider read, unsupported states named |
| `src/lib/reportsView.test.ts` | 9 | trend needs two points, unreadable series unavailable, per-currency totals, overlapping exposure refused, deterministic ranges, exportable formats |

Total: **370/370 passing** at `abae516`.

## Additional verification

- `reconciliationOverview` was run against the published fixture
  `backend-reconciliation-read-v1/fixtures/overview.response.json`: all seven
  buckets parse; unavailable buckets render `Unavailable`; amounts stay exact.

## Not yet run in this session

- full `npm run build` and served build identity
- Playwright browser journeys
- desktop/mobile capture windows
- accessibility and responsive measurements
