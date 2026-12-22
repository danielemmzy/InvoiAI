# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption without re-reading the whole repository. Update at the end of every batch and before any long-running job.

**Last updated:** Batch 1 second pass — approved structural redesign, receipt-attempt persistence and mobile parity at `ef77f5d` (docs `af1b1dc`) on `feat/po-detail-receipt-evidence-batch1`. Earlier: `a4b1520` (first pass), Batch U at `2311ab8`.

## Current state

- Identity: **FreePi 2** — worktree `/tmp/freepi2`, branch `feat/stitch-supplier-procurement-freepi2`, origin `https://github.com/danielemmzy/InvoiAI.git`.
- Candidate commits: `fc4df1b` (shell migration) → `ae4bd8e` (shell evidence) → `7189d33` (in-shell failure recovery) → `b90b838` (36-route mobile lane + 78-capture gallery) → `2311ab8` (lane determinism; evidence at the candidate). Batch T parent `6a98332`.
- Gates at `2311ab8`: `tsc` 0, `lint` 0 errors / 43 warnings, `node --test` **90/90**, `rm -rf .next && npm run build` exit 0 (44 routes).
- Browser lanes at `2311ab8`: main Playwright **119/119** and Hermes lane **32/32**, both on the production build (`PW_WEBSERVER="npx next start -H 127.0.0.1 -p 3100"`). Includes 19 `shell-consistency`, 3 `shell-resilience` and 36 `mobile-shell` checks.
- Fixture functional harness **14/14**; 39 Stitch frames + the 78-capture gallery (`batch-u/after-full/`: 41 desktop + 36 mobile + the reference mobile pair, `canonical_shell=true` and `legacy_shell=false` everywhere) at `2311ab8` with `dirty=false`.
- Every allocated Stitch object in the FreePi 2 scope is implemented and measured at one provenance per family.

## Batch 1 — purchase order detail + receipt evidence (`ef77f5d`, docs `af1b1dc`)

Assignment: Kevin's Batch 1 redesign. Branch `feat/po-detail-receipt-evidence-batch1` off the
ownership tip `6289f96`. Chain: `6289f96` → `a4b1520` (first pass) → `b41c587` (approved
redesign + attempt persistence) → `ef77f5d` (mobile parity) → `af1b1dc` (docs). **This batch edits
no shell, layout, token, provider, API-client or permission file.**

### Design authority — RECOVERED, and it is structural, not pixel

`docs/product-audit/design-authority/batch-1/rendered/` holds pages 036 / 038 / 039 / 042 at
3046 × 1900, committed with hashes in `batch1/REFERENCE_MANIFEST.md` §1. Mapping verified: 36 =
PO detail, 38 = receipt evidence, 39 = record goods receipt, 42 = no receipts. **The pages are
copy-less wireframes** — they define shell, card count/order, metric pair, activity rows, modal
anatomy and palette, and contain no copy, type scale or native pixels. So structure fidelity is
implemented; pixel acceptance stays `BLOCKED — OWNER-APPROVED NATIVE PNG` (MD-06). MD-05 is now
resolved. Known deviation: frame 39 puts the primary action bottom-left; the form keeps secondary
left / primary right. Shell sidebar is navy in the wireframes and white in the app — that is
FreePi 1's shell, a coordination note, not a Batch 1 deviation.

| Item | Value |
| --- | --- |
| Candidate | `ef77f5d` (docs `af1b1dc`), base `6289f96` |
| Gates | tsc 0 · lint 0 errors/43 warnings · `node --test` **107/107** · `next build` 0 (44 routes) · main Playwright **128/128** · Hermes 29/32 with the 3 failures reproduced at `6289f96` |
| New modules | `src/lib/receiptAttemptStore.ts` (+7 tests), `src/hooks/useReceiptAttempt.ts`, `src/components/supplier-procurement/PoApprovedViews.tsx` |
| New lane cases | `po-receipt-integrity.spec.ts` — 9 (reload identity reuse, refused-storage hold, mobile audit + hold, plus the 6 originals) |
| Evidence | `batch1/BATCH1_EVIDENCE.md`, `REFERENCE_MANIFEST.md`, `corrected capture-receipt.json` (candidate + shared-shell SHA), `captures/` (8 PNGs at `ef77f5d`) |

### Receipt-attempt persistence (the financial correction)

A receipt attempt is recorded **before** dispatch — id, workspace, purchase order, `external_id`,
reference and the exact request body — and a browser that cannot write **refuses to send**
(`recordReceiptAttempt` → `unavailable` → submit blocked). The attempt survives closing the form,
reload, navigation and workspace switch; `PurchaseOrderDetailPage` reads it through
`useReceiptAttempt` and holds the record action until the workspace has been asked. A replay reuses
the stored reference **and** payload, so it is byte-identical under `(org_id, external_id)`. A
missing receipt on readback never authorises an automatic replay.

Two real defects were found *by the new tests* and fixed: the store could answer `reused` for a
write that never happened, and a failed write left a phantom attempt in memory.

The mobile branch had no unresolved/confirmed banners, an inert audit row and a record button that
bypassed the hold; `ef77f5d` routes both viewports through one `requestRecord` gate.

### Backend contract — reported, not modified

`backend/app/routers/goods_receipts.py:33-56` inserts the receipt header and lines as two separate
statements with no transaction and no idempotency handling; `public.record_goods_receipt(...)`
(`migrations/20261110_...atomic_receipts.sql:99`, security definer, idempotent on
`(org_id, external_id)`) is never called by the mounted route. Consequences: orphaned header on
line failure; a replay after a lost answer raises `uq_goods_receipts_org_external` as a 500 instead
of returning the stored receipt. **FreePi 2 claims no replay safety and no financial acceptance**
until this is fixed and independently verified. Integration acceptance stays HOLD.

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

1. Batch 1 is published at `ef77f5d` and awaits FreePi 1 integration + Kevin's independent review.
2. **Backend, owner = Lead Architect / backend lane (blocks financial acceptance, not visual work):**
   mount `record_goods_receipt` for `POST /goods-receipts`, or reproduce its guarantees — atomic
   header+lines, full rollback, no orphaned headers, identical-payload idempotency, conflicting
   payload rejection under the same identity. FreePi 2 must not claim replay safety until this lands.
3. Still awaiting external inputs: owner-approved native PNGs for pixel acceptance (MD-06) and the
   mobile equivalents; the `expiry_date` → expected-delivery contract decision; DEP-01 org-wide GRN
   listing; DEP-09 per-attempt receipt read; MV-01/MV-03 authorized staging E2E.
4. When any land: recapture with
   `CANDIDATE_SHA=$(git rev-parse --short HEAD) SHARED_SHELL_SHA=7c105495... node visual-evidence/freepi2/batch1/capture-states.mjs http://127.0.0.1:3100`.
5. Kevin / Lead Architect feedback: apply to `COMPLETION_REGISTER.md`, cite the lane that proves it,
   never reopen a closed finding without regression evidence.

## Exact next executable action

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build          # then kill the :3100 listener
cd /tmp/freepi2/frontend && npx playwright test -c playwright.config.ts tests/e2e/po-receipt-integrity.spec.ts
# recapture (the receipt must name the candidate that rendered it):
cd /tmp/freepi2 && CANDIDATE_SHA=$(git rev-parse --short HEAD) SHARED_SHELL_SHA=7c105495a5d0f9416a65a476a1dfbf47824ae12b \
  node visual-evidence/freepi2/batch1/capture-states.mjs http://127.0.0.1:3100
```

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
