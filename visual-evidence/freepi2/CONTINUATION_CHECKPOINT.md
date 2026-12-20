# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update this file at the end of every working batch, before any long-running job.

**Last updated:** batch `2298ed7` — intake batch surfaces aligned, duplicate conflict drawer added, all 16 Gate 4 frames re-measured at a clean build.

## Current HEAD: `2298ed7`

- Gates at `2298ed7`: `tsc` clean, `lint` 0 errors / 40 warnings, `node --test` 68/68 pass, `next build` clean.
- Gate 4 register: `visual-evidence/freepi2/verification/hermes-gate4.json` (16 frames, `PENDING_INDEPENDENT_REVIEW`, 0 console errors, 0 failed responses per frame).
- **Known real gap found at `2298ed7`:** the approved reference for `intake-batch-exceptions` (`47ead7e4`) is **not** a modal over the batch console. It is a full parser-exception *diagnostic page* in the content area: KPI strip (Ready for Review / Parser Exception / Awaiting Worker / Worker Isolated), "UNRESOLVED INTAKE FAILURE" header with event id, red failure banner with confidence-vs-required and error code, ingested-artifact preview with skew badge, "Failure Diagnostic Breakdown" metric cards (DPI / skew / bounding token loss), "CRITICAL FINANCIAL FIELDS UNEXTRACTED" list, a truncated parser dump, and a footer with Download Diagnostic (.JSON) / CloudWatch feed state / Retry Failed Document / Send Ready Invoices to Work Queue. The current modal is a placeholder that must be replaced by that surface. Next task starts here.

## Identity and workspace

- Agent: FreePi 2. Branch: `feat/stitch-supplier-procurement-freepi2`, worktree `/tmp/freepi2`.
- Ownership: supplier management, purchase orders, goods receipts, matching, **and the inherited Hermes families** (invoice intake, document intelligence/capture, invoice history, mobile intake).
- Shared components, the `DashboardLayout` shell and the Stitch shell pilot belong to FreePi 1 (`/tmp/freepi2-shell-pilot`, `feat/stitch-shell-pilot-po-detail`). Do not restyle or fork them; report shell-level deltas instead.
- FreePi 1's canonical engineering foundation was adopted at `124283b` (from his `95c470f`): `.agents/skills/`, `docs/engineering/FRONTEND_ENGINEERING_STANDARD.md`, `docs/engineering/FRONTEND_SKILLS_REGISTER.md`. Adoption is **complete**; do not repeat it.

## Commit line on this branch (newest first)

| Commit | Content |
| --- | --- |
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
| Hermes `Invoice Intake` operational family (16 frames) | **Not started** — next batch | none yet |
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

Batch H3 — the `Invoice Intake` operational family: email forwarding and security settings (`13530be0`, `7a5a84fc`, `c320d80f`, `a00e4a85`), batch upload / OCR ingestion drawers (`0cf8a52d`, `a9034ad7`, `77bfaadd`, `b0a65cb1`, `b98a1caf`, `47ead7e4`, `08927eeb`), quarantine/DLQ (`53ce7253`, `61d73617`), and manual key-from-image workbench (`9820ddc5`, `e4bf45b7`).

Order of work inside the batch, per the standing rules:

1. Read the recovered reference HTML **and** image for each object; record any image/HTML conflict instead of silently choosing.
2. Implement only what the approved contracts support. Where an endpoint does not exist (SPF/allowlist, DLQ replay, worker pause, attachment preview), the surface must say so — never simulate state.
3. Reuse existing hooks (`useUpload`, `useBatchUpload`, `useDocuments`, `useDocumentIntelligence`, `useAPInvoices`) and the existing `hi-*` / `hc-*` styles; no new design tokens.
4. Extend `harness/hermes-gate2.mjs` (or add `hermes-gate3.mjs`) with the new frames; keep the metric implementation shared from `run.mjs`.
5. Gates before committing: `tsc`, `lint` (0 errors), `npm test`, the Hermes Playwright lane, `npm run build`.
6. Commit as one coherent candidate, publish to the handoff repo, then update this checkpoint.

## Publish (handoff repository)

Clone available at `/tmp/invoiai-frontend-handoff` (branch `handoff/stitch-reference-package`). FreePi 2's folders: `freepi2-review/` (supplier package), `hermes-takeover-gate1/` (approved Gate 1), `hermes-gate2/` (published at `bf0efdf`, 13 frames). Publish future batches under a new folder with the same layout (README, measurements table, comparisons, application captures, harness) and keep the GitHub links in the registers pointing at the same paths.

## Do not repeat

- Do not re-adopt the engineering foundation, re-run the 39-frame supplier batch for regression, or re-measure frames whose JSON already records the current commit.
- Do not add page-level overrides for the shared shell; the shell parity delta is owned by FreePi 1.
- Do not create a second implementation of any Hermes screen; extend these components.
