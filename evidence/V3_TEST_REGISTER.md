# V3 test register — FreePi 2

Full inventory: `npm test` in `frontend/` — **375 tests, 375 pass, 0 fail**.

| Suite | Tests added this campaign |
| --- | --- |
| `lib/purchaseOrderCreateFlow.test.ts` | 9 (PO safety) + 16 (PO confirmation) |
| `lib/reconciliationRead.test.ts` | 13 (guards) + 4 (scoped totals) |
| `lib/apSelection.test.ts` | 17 (AP selection) |
| preserved baseline | 315 |

Regression proof:
- PO findings: 9 new tests fail against `dbcf037`; the returned-vs-submitted and
  ambiguity cases fail against `5d2dad1`'s logic (verified directly).
- AP selection: the previous gate dispatched on missing status, unrecognised
  status and unreadable memory (verified directly against `5d2dad1`); the new
  gate dispatches on none of them.
- Mutation counting: `lib/apSelection.test.ts` counts outgoing selections at the
  decision boundary; PO tests count `create`/`readback` calls, not messages.

Not covered by tests this campaign: browser journeys, visual captures,
accessibility sweep, authenticated API integration.
