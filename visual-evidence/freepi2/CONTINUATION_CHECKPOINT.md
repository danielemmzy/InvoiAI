# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update this file at the end of every working batch, before any long-running job.

**Last updated:** batch `4d40a8e` — the parser-exception placeholder was replaced by the approved diagnostic surface; `intake-batch-exceptions` re-measured at a clean tree from a build of the same source.

## Current HEAD: `4d40a8e` (implementation) / evidence commit follows it

- Gates at `4d40a8e`/`17cc8ed`: `tsc` 0, `lint` 0 errors / 40 warnings, `node --test` 68/68, Hermes Playwright lane 27/27, `next build` exit 0 (44 routes).
- **Closed in this batch:** the parser-exception placeholder modal is gone. `/dashboard/upload/batch/diagnostics?ids=…&name=…&doc=…` is the approved 47ead7e4 surface, linked from the exceptions drawer. Frame re-measured at a clean `4d40a8e`: MAD **16.104** (was 63.408), ≤8 67.05% (was 25.83%), ≤16 85.64% (was 32.44%), ≤32 90.34%, 0 console/page errors, 0 failed responses.
- Corrections made on top of the interrupted code: the failure banner and the "execution halted" badge no longer render for a healthy batch (they were unconditional); a "reading capture status" live region covers the pending read; the batch stream badge distinguishes halted / still-processing / healthy instead of always "healthy"; `ocr.confidence_score` is accepted next to `ocr.confidence`; footer count grammar fixed.
- Residual on that frame: shared FreePi 1 shell (header band MAD 134.07) and the reference's engine telemetry (DPI / skew / token loss / pod identity / CloudWatch feed), which the published API does not expose. Cells state the gap; nothing is invented.

## Identity and workspace

- Agent: FreePi 2. Branch: `feat/stitch-supplier-procurement-freepi2`, worktree `/tmp/freepi2`.
- Ownership: supplier management, purchase orders, goods receipts, matching, **and the inherited Hermes families** (invoice intake, document intelligence/capture, invoice history, mobile intake).
- Shared components, the `DashboardLayout` shell and the Stitch shell pilot belong to FreePi 1 (`/tmp/freepi2-shell-pilot`, `feat/stitch-shell-pilot-po-detail`). Do not restyle or fork them; report shell-level deltas instead.
- FreePi 1's canonical engineering foundation was adopted at `124283b` (from his `95c470f`): `.agents/skills/`, `docs/engineering/FRONTEND_ENGINEERING_STANDARD.md`, `docs/engineering/FRONTEND_SKILLS_REGISTER.md`. Adoption is **complete**; do not repeat it.

## Commit line on this branch (newest first)

| Commit | Content |
| --- | --- |
| `17cc8ed` | Gate 4 evidence: all 16 frames re-captured at one provenance (`dirty=false`, 0 console/page errors) |
| `7fe5b5a` | Harness fix: no storage seeding inside opaque-origin preview frames |
| `4d40a8e` | Approved parser-exception diagnostic surface replaces the placeholder; 7 batch-diagnostics checks; frame re-measured at a clean tree |
| `f405a61` | Gate 4 evidence checkpoint (intake family aligned) |
| `2298ed7` | Intake batch surfaces aligned + duplicate conflict drawer |
| `2d84cac`, `c77815a`, `0c3b7bf` | Gate 4 measurements, rotate confirmation dialog, intake operational family |
| `1c8c499` | Gate 2 provenance refreshed at a clean worktree |
| `2ad0c6c`, `ec078eb` | Gate 1 / Gate 2 re-measured at the current commit |
| `ab15ae5` | Hermes frame register + on-disk continuation checkpoint |
| `842a7e4` | Approved mobile intake composition, responsive guard for the desktop channel grid, Gate 2 harness + 10 measured frames |
| `adbe485` | Hermes regression lane restored (`playwright.hermes.config.ts`, port 3234) + 5 invoice-history contract checks |
| `17eb505` | Gate 1 evidence refreshed at a clean commit |
| `4925320` | Hermes intake hub, document intelligence workbench, invoice history families |
| `124283b` | FreePi 1 canonical skill foundation adoption |
| `dee801b`, `299a83e`, `8ab5270`, `3ee1436` | Supplier/procurement/GRN/matching surfaces + corrected measurements (73 objects / 38 titles) |

## State of each workstream

| Workstream | State | Evidence |
| --- | --- | --- |
| Supplier / procurement / GRN / matching (73 objects, 38 titles) | Complete and published | `visual-evidence/freepi2/COMPLETION_REGISTER.md`, `verification/measurements.{md,json}` |
| Hermes Gate 1 (2 approved frames) | Implemented, measured, published for review | `visual-evidence/freepi2/HERMES_REGISTER.md`, `verification/hermes-gate1.json` |
| Hermes Gate 2 (10 further frames) | Implemented and measured, pending review | `verification/hermes-gate2.json` |
| Hermes `Invoice Intake` operational family (16 frames) | Implemented and measured (Gate 4); `intake-batch-exceptions` re-measured at clean `4d40a8e` | `verification/hermes-gate4.json`, `HERMES_REGISTER.md` §Gate 4 |
| Remaining `02_Invoice_History` / `03_Document_Intelligence` state variants | Partial: core states implemented, filter-state frames unmeasured | `HERMES_REGISTER.md` §5 |

## Reproduce (in this order)

```bash
# 1. quality gates
cd frontend && npx tsc --noEmit && npm run lint && npm test

# 2. functional regression (spawns its own dev server on 3234)
cd frontend && npx playwright test -c playwright.hermes.config.ts

# 3. visual evidence (needs a production build server on 3100)
cd frontend && npm run build
npx next start -H 127.0.0.1 -p 3100     # keep in background
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/hermes-gate1.mjs
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/hermes-gate2.mjs
# full supplier/procurement batch (39 captures):
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/run.mjs
```

Traps already paid for:

- `next start` does **not** support this repo's `output: "standalone"` config. It serves correctly only if the process was started after the current `npm run build`. If a build runs while a `next start` process lives, chunk hashes change and every frame renders unstyled (CSS 404). Restart the server after every build and check `expected_failed_responses` per frame.
- Killing `next start` by the npm/sh wrapper pid leaves the `next-server` child holding port 3100. The next server then fails with `EADDRINUSE` **silently** (the log shows the old server's output), and frames capture against the stale build: one chunk 500s, `ChunkLoadError` appears in 2-3 frames nondeterministically, and MAD jumps around. Always kill the listening pid from `ss -lptn 'sport = :3100'` and re-check that the port is free before starting, then confirm the log has no `EADDRINUSE`.
- `next build` (Turbopack) emits HTML that references chunks it does not always write when a previous `.next` is reused, so a suspect frame can 500 on one chunk. `rm -rf .next` before a capture build.
- `pkill -f "next start"` also kills the invoking shell. Kill by pid instead.
- Harness provenance records `git status --porcelain`, so capture after committing implementation to get `dirty=false`.

## Next unfinished task (start here)

Batch H4 — residual state variants, in this order:

1. `02_Invoice_History` filter-state frames (advanced filters open, AP-stage filter applied, pagination at the last page) — extend `InvoiceHistory`, do not rebuild it.
2. `03_Document_Intelligence_Correction` mobile state variants (processing on 390px, retrieval failure on 390px) — extend `DocumentWorkbench`.
3. Outstanding independent findings still needing reconciliation (check `COMPLETION_REGISTER.md` disposition before reopening): desktop/mobile shell fidelity (FreePi 1), supplier drawer overlay + focus, ten-recent-purchase-order boundary, credit dialogs, PO hub totals.

Order of work, per the standing rules:

1. Read the recovered reference HTML **and** image for each object; record any image/HTML conflict instead of silently choosing.
2. Implement only what the approved contracts support. Where an endpoint does not exist, the surface must say so — never simulate state.
3. Reuse existing hooks and the `hi-*` / `hc-*` / `ix-*` styles; no new design tokens.
4. Add the frames to a `hermes-gate4.mjs`-style harness (`ONLY=<slug>` re-captures one frame without rewriting the aggregate register; merge the per-frame JSON into `verification/hermes-gate4.json` afterwards).
5. Gates before committing: `tsc`, `lint` (0 errors), `npm test`, the Hermes Playwright lane, `npm run build`.
6. Commit the implementation first, then re-capture at a clean tree (`git stash -u` the docs/evidence edits, capture, unstash) so `candidate_worktree_dirty_at_capture=false`, then commit the evidence.

## Publish (handoff repository)

Clone available at `/tmp/invoiai-frontend-handoff` (branch `handoff/stitch-reference-package`, last push `b2c6689`). Gate 4 published at `hermes-gate4/`; the source branch is pushed at `3f70834`. FreePi 2's folders: `freepi2-review/` (supplier package), `hermes-takeover-gate1/` (approved Gate 1), `hermes-gate2/` (published at `bf0efdf`, 13 frames). Publish future batches under a new folder with the same layout (README, measurements table, comparisons, application captures, harness) and keep the GitHub links in the registers pointing at the same paths.

## Do not repeat

- Do not re-adopt the engineering foundation, re-run the 39-frame supplier batch for regression, or re-measure frames whose JSON already records the current commit.
- Do not add page-level overrides for the shared shell; the shell parity delta is owned by FreePi 1.
- Do not create a second implementation of any Hermes screen; extend these components.
