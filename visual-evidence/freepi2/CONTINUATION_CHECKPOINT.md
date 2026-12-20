# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update this file at the end of every working batch, before any long-running job.

**Last updated:** batch `34479c1` — Gate 5 closed: the three residual owned state frames were re-captured *and* corrected, and all 34 families-02/03 frames now carry one clean provenance. Gate 5 package published to the handoff repo at `5f9975e`.

## Current HEAD: `34479c1` (evidence) / implementation `8abcce3`, harness `a081645`

- Gates at `8abcce3`: `tsc` 0, `lint` 0 errors / 40 warnings, `node --test` 68/68, Hermes Playwright lane **27/27**, `next build` exit 0 (44 routes).
- **Closed in this batch:**
  - `c406c655` Validation Errors After Correction — was a no-op capture (editor is gated on `capture_status === "complete"`). Now: new validation rules in `DocumentWorkbench` (total must equal subtotal + tax; due date must not precede issue date) plus the approved summary banner with jump links. Owned-content MAD 17.646 on a genuinely reachable state.
  - `2b7d8325` Document Preview Link Expired — was captured on a failed-capture document; now on a capture-complete fixture (`INV-2025-1048`, 98.4%, 8/8 fields) with a real expiry. MAD 12.125 → 10.708.
  - `6886c039` Filtered Empty State — route now carries the frame's own `status=rejected&currency=JPY`; `InvoiceHistory` renders the approved active-filter chip row (`hh-active-filters` / `hh-chip`, per-chip removal + Reset all filters).
  - Harness provenance fix: `dirty` now ignores `visual-evidence/` harness output (`dirty_check_scope` recorded per frame); previously every frame after the first was flagged dirty.
- **Coverage:** `02_Invoice_History` 14/14 and `03_Document_Intelligence_Correction` 17/17 approved frames measured, plus Gate 1 (2) and mobile intake (1) re-captured = 34 frames at `a0816455`, all `dirty=false`, 0 console/page errors on content frames.
- Pushed: source branch `feat/stitch-supplier-procurement-freepi2` → `34479c1`; handoff repo `handoff/stitch-reference-package` → `5f9975e` (`hermes-gate5/`).

## Identity and workspace

- Agent: FreePi 2. Branch: `feat/stitch-supplier-procurement-freepi2`, worktree `/tmp/freepi2`.
- Ownership: supplier management, purchase orders, goods receipts, matching, **and the inherited Hermes families** (invoice intake, document intelligence/capture, invoice history, mobile intake).
- Shared components, the `DashboardLayout` shell and the Stitch shell pilot belong to FreePi 1. Do not restyle or fork them; report shell-level deltas instead.
- FreePi 1's canonical engineering foundation was adopted at `124283b`. Adoption is **complete**; do not repeat it.

## Workstream state

| Workstream | State | Evidence |
| --- | --- | --- |
| Supplier / procurement / GRN / matching (73 objects, 38 titles) | Complete and published at `299a83e0` | `COMPLETION_REGISTER.md`, `verification/measurements.{md,json}` |
| Hermes families 02 + 03 (31 approved frames) | **Complete**: implemented + measured at one provenance | `HERMES_REGISTER.md`, `verification/hermes-gate{1,2,3,5}.json` |
| Hermes `Invoice Intake` operational family (16 frames) | Complete at `17cc8ed` | `verification/hermes-gate4.json` |
| Remaining independent findings | See `COMPLETION_REGISTER.md` disposition before reopening | §Next |

## Next unfinished task (start here)

Batch S — reconcile the outstanding independent review findings that touch owned surfaces, in this order:

1. Read `COMPLETION_REGISTER.md` dispositions and any Kevin review file; list which findings are genuinely open (evidence-missing vs product defect).
2. Supplier drawer overlay + focus management.
3. Ten-recent purchase-order boundary.
4. Credit dialogs; PO hub totals.
5. Processing congestion / batch ingestion exceptions — verify still correct after this batch (no code path was touched).
6. Merge-conflict + shared-component handoff for FreePi 1 (integration note).

## Reproduce (in this order)

```bash
cd frontend && npx tsc --noEmit && npm run lint && npm test
cd frontend && npx playwright test -c playwright.hermes.config.ts      # spawns its own dev server on 3234
cd frontend && rm -rf .next && npm run build
# kill the listening pid on 3100 first (ss -lptn 'sport = :3100'), then:
cd frontend && npx next start -H 127.0.0.1 -p 3100 &
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/hermes-gate1.mjs
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/hermes-gate2.mjs
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/hermes-gate3.mjs
cd /tmp/freepi2 && ONLY=hermes-history-filtered-empty,hermes-cap-preview-expired,hermes-cap-validation-errors AGGREGATE=hermes-gate5.json node visual-evidence/freepi2/harness/hermes-gate4.mjs
```

Traps already paid for: `next start` cannot serve a stale `.next` (restart after every build); kill the *listening* pid, not the npm wrapper; `rm -rf .next` before a capture build; never `pkill -f "next start"`; capture with a clean tree so `dirty=false`.

## Publish

Clone: `/tmp/invoiai-frontend-handoff` (branch `handoff/stitch-reference-package`). Packages: `freepi2-review/`, `hermes-takeover-gate1/`, `hermes-gate2/`, `hermes-gate4/`, `hermes-gate5/`. Images are gitignored in the source repo — the handoff repo is the only place the PNG evidence is published.

## Do not repeat

- Do not re-adopt the engineering foundation, re-run the 39-frame supplier batch for regression, or re-measure frames whose JSON already records the current commit.
- Do not add page-level overrides for the shared shell.
- Do not create a second implementation of any Hermes screen; extend these components.
