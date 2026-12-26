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

## 25 Dec visual-correction round (after `6406976`)

Two owned boards were rebuilt against their approved crops and re-measured with the
private harness (frontend 3142 production build, backend 8897, tenant A):

- Supplier directory `/dashboard/vendors`: exact 0.2445 → **0.3586**, content exact
  0.3221 → **0.5453**, normalized RGB 0.9207. Four labelled controls, two summary
  cards, 4-column table + `Open ›`, pagination strip, `Export CSV` bar; master-detail
  panel removed (functionality stays on the supplier profile and deep links).
- Purchase order hub `/dashboard/purchase-orders`: exact 0.2824 → **0.3353**, content
  exact 0.4025 → **0.4852**, normalized RGB 0.9136. Two summary cards, 3 labelled
  controls, `ORDER | SUPPLIER | TOTAL | RECEIVED` + `Open ›`, pagination + export bar.
  Fixed: `New purchase order` modal was only mounted in the receipts sub-view.

Gates after the change: `tsc --noEmit` clean, `eslint` on the changed files clean,
`npm test` 399/399, `npm run build` exit 0.

Backend: 8897 runs the unkeyed pid 2697716 — correction A rolled back, correction B not
applied (precondition failed in the owner-authorised run). `GET /ap/reconciliation/*`,
`GET /goods-receipts/po/{id}`, `GET /ap/matching/receipts/{po}`, `GET /ap/rules` still
403; `POST /goods-receipts` still 503. Sections 8–10 journeys remain blocked.

## 25 Dec second round (`05d684f`)

Three source findings corrected with focused tests (421/421):
`lib/purchaseOrderReceived`, `lib/supplierDirectoryStatus`, `lib/csv`. The supplier
directory was re-scored against the corrected `boards-v2` library (PR-01 page-23 panel):
exact 33.96 %, meanAbsRGB 12.25, normalised 95.2 %; side-by-side read.

Gates: `tsc --noEmit` clean, `eslint` on changed files clean, `npm test` 421/421,
`npm run build` exit 0, 3142 restarted on the new build, both routes HTTP 200.

Backend still unkeyed (pid 2697716); receipt evidence, reconciliation and PO detail
reads still fail, so the RECEIVED column truthfully shows Unavailable on the live hub.
Remaining visual work not yet done: goods-receipt register, supplier profile, PO detail
and creation, document workbench, invoice review/coding, matching, exceptions, approvals,
the four reconciliation families.

## 25 Dec third round (`0a05e5a`)

Goods receipt register rebuilt to board PR-08 (heading + subtitle, three labelled
controls, two summary cards from receipt lines only, four-column table with Open,
pagination strip, bottom bar). Captured at 1440x900, heading read back, scored against
boards-v2 page-28 panel: exact 28.59 %, meanAbsRGB 12.92, normalised 94.9 %.

Gates: `tsc --noEmit` clean, `eslint` clean on the touched files, `npm test` 421/421,
`npm run build` exit 0, 3142 restarted, route HTTP 200.

## 26 Dec — Batch 1 canonical adoption and fixture gallery (`1434ac0`)

Adopted FreePi 1's canonical contract (`5d97cb4`) into the worktree and rebuilt
the ten procurement boards on it: PR-01, PR-03, PR-06 and PR-08 migrated onto
the shared composition (`PageHeader`, `DataTable`, `SummaryCard`, `Button`,
`StatusBadge`, canonical states); `BoardKit` is now a thin adapter, not a design
system.

Deterministic FIXTURE capture lane built at
`visual-evidence/freepi2/batch1-procurement/` (10 boards at 1440x900, BFF
answers mocked in the browser only). Exact-pixel vs the approved panels:
PR-01 72.2 %, PR-03 85.5 %, PR-07 75.5 %, PR-08 71.3 %, PR-10 86.1 %.
PR-02/04/06/07D/09 have no approved panel in the PDF.

Gates: tsc 0, lint 0 errors, npm test 421/421, build `hlP9mAjba0rvV0bdzId1R`.
Private runtime auth capture still blocked (login 503); fixture work continued
as ordered.
