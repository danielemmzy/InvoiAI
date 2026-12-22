# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update at the end of every batch and before any long-running job.

**Last updated:** Batch 2 pass 3 — the Upload-to-Approval journey is now proven end to end (6 checks), the interaction surfaces are photographed (17 frames), and one more sparse-payload crash (approval history) is closed.

## Batch 2 — current work

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2` |
| Branch | `feat/batch2-supplier-procurement-docs` (base **`8a01b14`**, FreePi 1's latest `feat/design-batch-1-canonical-shell`) |
| Implementation SHA | **`cc0dc97`** (pass 3 evidence tip; source tip `b6070cf`, journey lane `7fdcfcf`). Previously `4854a96` (pass 2), `76067b5` (pass 1), `fb65171` (evidence) |
| Canonical shell | rail **230px**, header **65px**, `#0c1c36`-family rail — measured on all 15 desktop route frames and all 9 desktop interaction frames; legacy shell on **0** |
| Owned scope | 17 screens (15 distinct routes), **30 route frames** + **17 interaction frames**, 1 recorded composition gap (MD-07) |
| Evidence | both manifests record `implementation` + `worktree_dirty`; `batch2/BATCH2_EVIDENCE.md`, `batch2/after-canonical-shell/manifest-batch2.json`, `batch2/after-canonical-shell/dialogs/manifest-dialogs.json`, `batch2/robustness-receipt.json`, `batch2/mobile-overflow-receipt.json`, `batch2/capture-owned.mjs`, `batch2/capture-dialogs.mjs`, `batch2/robustness.mjs`, `batch2/mobile-overflow.mjs` |
| Gates at pass 3 | tsc 0 · lint 0 errors/41 warnings · `node --test` **123/123** · `next build` 0 · main Playwright **162/162** (one clean run) · robustness **55/55, 0 crashes** · mobile overflow **0px / 15 routes** · journey lane **6/6** · interaction frames **17/17** |

**Pass 3 (this commit).**
- New lane `frontend/tests/e2e/upload-to-approval.spec.ts` (6 checks) and a new **stateful** fixture
  `variant: "journey"` in `harness/fixtures.mjs`: the server moves the document and refuses a
  submission before coding (409). Previously every fixture was stateless, so no lane could prove a
  transition.
- Defect fixed: `ApprovalHistoryPanel` crashed the whole AP-processing route on an approval-history
  row without its `workflow` block. Entries are now validated individually and reported.
- `batch2/capture-dialogs.mjs`: 9 dialogs/drawers reached through the UI, **verified open by an
  explicit probe** (a hidden node is not an open dialog — this pass made that mistake and then
  fixed it), captured at 1440×900@2 and 390×844@2.
- Test-harness correction: the Work Queue `?q=` debounce assertion now allows 15 s (it lost once
  inside the 162-test single-worker run and passes 3/3 alone). Same assertion, realistic window.
- New register entry **MD-07**: the narrow supplier profile has no credit-creation action.

**Still open / next (ordered):**
1. Independent review by Kevin / the Lead Architect at this candidate.
2. Batch 2 structural references (B2-DESIGN-02/03) — still the only thing blocking a design
   conformance claim.
3. MD-07: an approved narrow composition for supplier credit creation (or a scope decision).
4. Receipt financial HOLD unchanged: `backend/app/routers/goods_receipts.py:33-56` still writes
   header and lines outside `record_goods_receipt`.
5. MV-01: no authenticated staging, so every check above stays fixture-backed.

**For FreePi 1 (shared boundaries this branch now reads through):** `apiShape.asPagedList`, the
`ap.listInvoices` guard, the `billing.normalizePlanCatalog` guard, pass 1's `integrationsApi.list` /
`workspacesApi.list` guards. All additive; none restyles the shell. Their `InsightsStitch.tsx:439`
sparse-summary crash is still theirs and still open.

### Exact next executable action

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build   # then kill the :3100 listener BY PID
for pid in $(ss -ltnp | grep ':3100' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
cd /tmp/freepi2/frontend && (setsid nohup npx next start -H 127.0.0.1 -p 3100 > /tmp/server3100.log 2>&1 </dev/null &)
cd /tmp/freepi2/frontend && PW_BASE_URL=http://127.0.0.1:3100 npx playwright test --trace=off --workers=1
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/robustness.mjs        # expect 0 crashes
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/mobile-overflow.mjs    # expect 0px
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-owned.mjs 3100 \
  visual-evidence/freepi2/batch2/after-canonical-shell batch2                 # 30 frames
```

**Trap paid for twice:** `next start` on a busy port exits silently (EADDRINUSE, only in the
log) and the *old* server keeps serving a `.next` that `rm -rf` deleted — every chunk answers
500 and routes look crashed. Always `ss -ltn | grep 3100` after starting, and kill by pid.

## Current state

- Identity: **FreePi 2** — worktree `/tmp/freepi2`, branch `feat/stitch-supplier-procurement-freepi2`, origin `https://github.com/danielemmzy/InvoiAI.git`.
- Candidate commits: `fc4df1b` (shell migration) → `ae4bd8e` (shell evidence) → `7189d33` (in-shell failure recovery) → `b90b838` (36-route mobile lane + 78-capture gallery) → `2311ab8` (lane determinism; evidence at the candidate). Batch T parent `6a98332`.
- Gates at `2311ab8`: `tsc` 0, `lint` 0 errors / 43 warnings, `node --test` **90/90**, `rm -rf .next && npm run build` exit 0 (44 routes).
- Browser lanes at `2311ab8`: main Playwright **119/119** and Hermes lane **32/32**, both on the production build (`PW_WEBSERVER="npx next start -H 127.0.0.1 -p 3100"`). Includes 19 `shell-consistency`, 3 `shell-resilience` and 36 `mobile-shell` checks.
- Fixture functional harness **14/14**; 39 Stitch frames + the 78-capture gallery (`batch-u/after-full/`: 41 desktop + 36 mobile + the reference mobile pair, `canonical_shell=true` and `legacy_shell=false` everywhere) at `2311ab8` with `dirty=false`.
- Every allocated Stitch object in the FreePi 2 scope is implemented and measured at one provenance per family.

## Batch 1 — purchase order detail + receipt evidence (`a4b1520`)

Assignment: Kevin's Batch 1 redesign of Purchase Order Detail, receipt evidence and the
directly associated receipt interactions. Branch
`feat/po-detail-receipt-evidence-batch1` off the ownership tip `6289f96`; the shell comes from
`6289f96` (pinned `7c10549`) and **this batch edits no shell, layout, token, provider, API-client
or permission file**.

Design authority is **BLOCKED — PIXEL REFERENCE AUTHORITY**: the ChatGPT space page is
unauthenticated from here (200 + empty client shell), no PDF or owner-approved native PNG exists on
this machine, and the brief forbids the superseded `s06-*` Stitch frames as a pixel target. The
eight exact unblocking inputs are listed in `batch1/REFERENCE_MANIFEST.md` §1. Dependency-ready
work continued instead of inventing a layout.

| Item | Value |
| --- | --- |
| Candidate | `a4b1520` (parent `6289f96`) |
| Gates | tsc 0 · lint 0 errors/43 warnings · `node --test` **99/99** (+9) · `next build` 0 (44 routes) · main Playwright **123/123** (+6, +2 later added = 123 total run) · Hermes 29/32 with 3 failures reproduced at `6289f96` |
| New unit module | `frontend/src/lib/goodsReceipts.ts` — voided-status filtering, per-line received totals, per-receipt value, collision-free attempt references, outcome classification, reference readback |
| New lane | `frontend/tests/e2e/po-receipt-integrity.spec.ts` — 6 cases |
| Evidence | `batch1/BATCH1_EVIDENCE.md`, `batch1/REFERENCE_MANIFEST.md`, `batch1/reference-manifest.json`, `batch1/captures/` (8 PNGs + `capture-receipt.json`), `batch1/capture-states.mjs` |

Defects fixed (all in owned scope): voided receipts counted as received quantity; hardcoded
`Verified` badge on every receipt row; duplicate order header (two render branches); success banner
missing in the zero-receipts layout; receipt reference colliding every 10 s
(`GRN-<year>-<last 4 of clock>`); closed-order receipt row showing the whole order's received
value; a raw `TypeError` escaping into the receipt-evidence card from an unexpected
`/documents/history` payload; a decorative ARIA tablist with three focusable dead buttons; an
unreachable audit dialog on closed orders; an unexplained disabled Record action.

Submission outcomes are now tri-state: an answer with a client-side refusal is a failure; no answer
(offline, timeout, or a 5xx that can follow a committed write) is **unresolved**, is never re-sent
automatically, and is reconciled through the existing receipts read before a retry is offered. The
retry reuses one reference and one `external_id`, which the workspace's
`(org_id, external_id)` uniqueness makes replay-safe.

Open, tracked in `MISSING_DESIGN_REGISTER.md`: DEP-08 (`POST /goods-receipts` bypasses
`record_goods_receipt`), DEP-09 (no per-attempt receipt status read), MD-05 (pixel authority),
MD-06 (`expiry_date` shown as expected delivery), MV-03 (pixel comparison).

Worktree trap paid for again: Turbopack cannot resolve a symlinked `frontend/node_modules` in a
second worktree (`Could not find the Next.js package`). Commit first, then run the gates in the
worktree that owns a real install at the candidate SHA.

---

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

## Batch V — AP hand-off persistence correction (handed to FreePi 1)

Reported defect: both batch surfaces dispatched `POST /ap/documents/{id}/prepare` **before** recording
the attempt, so a reload, navigation or workspace switch while the request was in flight lost the
identity of an operation that may already have reached the server.

| Item | Value |
| --- | --- |
| Correction branch | `fix/freepi2-handoff-persistence-work` (base: combined candidate `1550371`) |
| Commits | `4b23df5` (shared lifecycle in `src/lib/batchHandoff.ts`) then `e26aa22` (both surfaces wired + tests) |
| Hand-off package | handoff repo `freepi2-review/handoff-persistence-batch-v/` at commit `7e59bbb` |
| Gates at `e26aa22` | tsc 0 · lint 0 errors/43 warnings · `node --test` 127/127 · `next build` 0 · Playwright main lane **144/144** · Hermes lane **36/36** |
| Red evidence | `tests/e2e/handoff-persistence.spec.ts` A on the pre-fix code: `Received: []` — no pending record existed while the request was in flight |
| Green evidence | same spec 7/7 (both surfaces, reload, lost answer, unavailable read, workspace switch + late response + switch-back, partial success, no duplicate submission) |

Rules the lifecycle now enforces: record before dispatch; clear only on an authoritative answer;
non-admission inside the 30s settle window is inconclusive (the request may still commit); a lost answer
is never re-sent (reconciliation has no `prepare` dependency); the workspace id is captured once and
late results are dropped; storage refusal is reported as "not recorded", never as guaranteed recovery.

FreePi 1 owns the combined branch and cherry-picks the two commits; FreePi 2 does not maintain a
competing combined candidate.

## Remaining ordered work

1. Batch 1 is published and awaits FreePi 1 integration + Kevin's independent review.
2. Still awaiting external inputs:
   - MD-05: the Batch 1 reference inputs (PDF revision + owner-approved native PNGs) before any
     exact pixel comparison; MD-06 expected-delivery contract decision.
   - MD-01 mobile 03 reference, MD-02/MD-03 alternate generations + PO hub structure (product decision).
   - DEP-01 organisation-wide GRN listing, DEP-08 receipt write path, DEP-09 per-attempt receipt read.
   - MV-01/MV-03 authorized staging E2E (no nonproduction credentials in this session).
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
