# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update at the end of every batch and before any long-running job.

**Last updated:** Batch U (one canonical application shell + in-shell failure recovery) complete, verified and pushed. Candidate `2311ab8`; local == origin.

## Current state

- Identity: **FreePi 2** — worktree `/tmp/freepi2`, branch `feat/stitch-supplier-procurement-freepi2`, origin `https://github.com/danielemmzy/InvoiAI.git`.
- Candidate commits: `fc4df1b` (shell migration) → `ae4bd8e` (shell evidence) → `7189d33` (in-shell failure recovery) → `b90b838` (36-route mobile lane + 78-capture gallery) → `2311ab8` (lane determinism; evidence at the candidate). Batch T parent `6a98332`.
- Gates at `2311ab8`: `tsc` 0, `lint` 0 errors / 43 warnings, `node --test` **90/90**, `rm -rf .next && npm run build` exit 0 (44 routes).
- Browser lanes at `2311ab8`: main Playwright **119/119** and Hermes lane **32/32**, both on the production build (`PW_WEBSERVER="npx next start -H 127.0.0.1 -p 3100"`). Includes 19 `shell-consistency`, 3 `shell-resilience` and 36 `mobile-shell` checks.
- Fixture functional harness **14/14**; 39 Stitch frames + the 78-capture gallery (`batch-u/after-full/`: 41 desktop + 36 mobile + the reference mobile pair, `canonical_shell=true` and `legacy_shell=false` everywhere) at `2311ab8` with `dirty=false`.
- Every allocated Stitch object in the FreePi 2 scope is implemented and measured at one provenance per family.

## Batch U — one canonical application shell

| Item | Value |
| --- | --- |
| Problem | 36 authenticated routes rendered the legacy `components/layout/DashboardLayout`; Work Queue alone rendered FreePi 1's approved `StitchShell`; `document/[id]` nested the legacy shell twice. |
| Fix | `app/dashboard/layout.tsx` + `app/integrations/layout.tsx` mount `components/stitch/DashboardShell` once; no page imports a shell. |
| New files | `components/stitch/DashboardShell.tsx`, `components/stitch/ShellWorkspacePicker.tsx`, `app/dashboard/layout.tsx`, `app/integrations/layout.tsx`, `app/stitch.css`, `tests/e2e/shell-consistency.spec.ts` |
| Register | `docs/engineering/BATCH_U_SHELL_MIGRATION_REGISTER.md` (canonical source pinned `7c10549`, additive extensions listed for FreePi 1) |
| Evidence | `visual-evidence/freepi2/batch-u/{before,after}/{desktop,mobile,routes}` (19-screen comparison) and `batch-u/after-full/` (78 captures: 41 desktop + 36 mobile + reference pair) + `batch-u/capture-routes.mjs` |

Batch U resilience (after the shell move): a page error no longer needs to lose the chrome.

- `app/dashboard/error.tsx` + `app/integrations/error.tsx` = boundary at the segment that owns the shell; `components/stitch/ShellErrorFallback.tsx` = the surface. Its Try again must `queryClient.clear()` before `reset()`, otherwise the segment re-renders the same cached bad answer and throws again.
- Rule kept: an unexpected payload shape is reported as unreadable, never as an empty/successful financial state (reconciliation lanes, document workbench).

Traps paid for:

- The shell must never assume an API envelope shape — it renders on every route (`exceptions.data?.page?.total`).
- One dev worker compiling 36 authenticated routes exhausts memory and surfaces as `ERR_EMPTY_RESPONSE` / `ERR_CONNECTION_REFUSED`; run lanes against `next start` via `PW_WEBSERVER`.
- `next start` cannot serve a stale `.next`; kill the LISTENING pid on 3100 (`ss -lptn 'sport = :3100'`), never `pkill -f "next start"`.

## Remaining ordered work

1. Await external inputs only — nothing in owned scope is dependency-ready:
   - MD-01 mobile 03 reference, MD-02/MD-03 alternate generations + PO hub structure (product decision).
   - DEP-01 organisation-wide GRN listing (backend contract gap, already disclosed in UI).
   - MV-01/MV-02 authorized staging E2E (no nonproduction credentials in this session).
2. When any of those land: `ONLY=<slug,...> node visual-evidence/freepi2/harness/run.mjs`, then publish as below.
3. Kevin / Lead Architect feedback: apply to `COMPLETION_REGISTER.md` §Batch U (or the relevant batch), fix genuine defects, cite the lane that proves it. Never reopen a closed finding without regression evidence.

## Ownership

- Agent: FreePi 2 — supplier directory/profile, purchase orders, goods receipts, matching/variance, plus the inherited Hermes families (invoice intake, document intelligence/capture, invoice history, mobile intake).
- Shared shell, `StitchShell`, `stitch.css`, design foundation: **FreePi 1**. Adopt verbatim, extensions additive only, never restyle.
- Foundation adopted at `124283b` — do not re-adopt.

## Registers

- `COMPLETION_REGISTER.md` — 73 objects / 38 titles, alternate generations, Batch S/T/U dispositions.
- `HERMES_REGISTER.md` — gates 1–5, 34 frames, contract gaps.
- `MISSING_DESIGN_REGISTER.md` — MD-01..04, DEP-01..07, MV-01..02.

## Reproduce (order matters)

```bash
cd frontend && npx tsc --noEmit && npm run lint && npm test
cd frontend && rm -rf .next && npm run build
cd /tmp/freepi2/frontend && (npx next start -H 127.0.0.1 -p 3100 &)
cd /tmp/freepi2/frontend && PW_WEBSERVER="npx next start -H 127.0.0.1 -p 3100" npx playwright test -c playwright.config.ts
cd /tmp/freepi2/frontend && npx playwright test -c playwright.hermes.config.ts   # own dev server on 3234
cd /tmp/freepi2 && node visual-evidence/freepi2/harness/functional.mjs
cd /tmp/freepi2 && ONLY=<slugs> node visual-evidence/freepi2/harness/run.mjs     # omit ONLY for all 39 frames
cd /tmp/freepi2 && node visual-evidence/freepi2/batch-u/capture-routes.mjs 3100 visual-evidence/freepi2/batch-u/after-full after-full   # 41-route shell gallery
```

## Publish

```bash
cd /tmp/freepi2 && git push origin feat/stitch-supplier-procurement-freepi2
# copy changed desktop PNGs, comparisons, verification/*, registers into
/tmp/invoiai-frontend-handoff/freepi2-review/ then
cd /tmp/invoiai-frontend-handoff && git commit -am "evidence: ..." && git push origin handoff/stitch-reference-package
```

Images are gitignored in the source repo; the handoff repo is the only published copy of the PNGs.

## Do not repeat

- Do not re-adopt the foundation, re-run the full 39-frame batch without a change that affects it, or re-measure frames whose JSON already records `ae4bd8e`.
- Do not add page-level overrides for the shared shell, or a second shell, or a second implementation of a Hermes screen.
- Do not declare independent acceptance on Kevin's behalf, and do not treat fixture-backed passes as authenticated backend execution.
