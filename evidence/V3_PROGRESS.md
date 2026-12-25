# V3 progress — FreePi 2 (procurement, AP, reconciliation)

Worktree `/home/developer/invoiai-v3-freepi2`, branch `feat/v3-frontend-workflows`.

| Checkpoint | Content | Tests |
| --- | --- | --- |
| `dbcf037` | campaign start (purchase-order creation safety) | 315 |
| `6a86114` | PO safety: corrupt attempt storage, exact decimals, workspace epoch | 325 |
| `95cfb18` | canonical reconciliation read contract + screens | 338 |
| `6a83225` | AP document selection fence | 345 |
| `bbd3e1b` | supplier reconciliation entry point | 345 |
| `ad303d1` | batch V3-2 completion register | 345 |
| `5d2dad1` | statements/close navigation | 345 |
| `fc8f97a` | PO confirmation + AP selection + scoped-total findings | 375 |

Batch V3-3 support checkpoint: `34bf98a` (three-way matching pack + AP selection
browser proof + orphan cleanup). Tests 385.

Final implementation SHA: `fc8f97a3a4b374deb2e88daf2d799aee4c2a41a4`
(remote `origin/feat/v3-frontend-workflows`).

Gates at the final checkpoint: `tsc --noEmit` clean, `npm run lint` 0 errors
(46 pre-existing warnings), `npm test` 385/385, `npm run build` compiles.
Browser lane executed this session: `tests/e2e/ap-selection-gate.spec.ts`
(2 passed) and `tests/e2e/intake-review.spec.ts` (2 passed) against a local dev
server on 127.0.0.1:3210 with deterministic BFF mocks.

Open at the end of this campaign: no browser journey or visual capture was
executed; backend-dependent states remain truthful `unavailable`.

## 25 Dec resume checkpoint

Interrupted-session recovery, live runtime acceptance and the first genuine
board comparison are recorded in:

- `evidence/V3_RUNTIME_ACCEPTANCE.md` — auth verification, reconciliation
  blocker dependency map, five-scenario mounted attempts, supplier→PO result.
- `evidence/V3_VISUAL_ACCEPTANCE.md` — per-board reference crop + live
  screenshot metrics (exact-pixel equality and normalized RGB similarity).

Gates re-checked at `3e7f8e0`: HEAD clean, tenant A authenticated as owner with
`finance:manage`, 3142 serving production build.
