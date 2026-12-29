# FreePi 1 — V3 Batch 3 final closure checkpoint

Worktree `/home/developer/invoiai-v3-freepi1`, branch `rehearsal/v3-3-final`.
Everything below was measured in this worktree; nothing is carried over from the
interrupted session without re-verification.

## Order of work, and what each step produced

1. **Recovery.** `git status` showed one modified file
   (`frontend/tests/e2e/batch3-auth-workspace-journey.spec.ts`); the other twelve
   edited files of the interrupted session were already committed at `9552374`
   and `3cfa92e`. Nothing was reset or redone.
2. **Five browser-spec failure groups — closed.** The step-up return journey was the
   last one; committed as `c3ec130`. The full cohort then ran 362/362.
3. **Successors confirmed** (all ancestors of HEAD, no later revert):
   FreePi 2 `9e66ed1` / `5634128` / `58bc6ab` / `779b107` / `88cb6eb` / `f4b646f` /
   `b2ce29b`; FreePi 3 `73cfc56` / `bec4fe8`.
4. **One combined build frozen** — `BUILD_ID WIfsoOCn1rx8YFfLf6Hx0`, after
   `rm -rf .next && npm run build`, served by exactly one `next start` per port.
   Gates: `tsc` clean · `eslint` 0 errors / 58 pre-existing warnings ·
   `npm test` **652/652** · Playwright **362/362** (one cohort, this build).
5. **Mounted authenticated journeys run** against `127.0.0.1:8897` through this
   worktree's protected BFF, synthetic tenant A, real password + real TOTP:
   42 journeys, 40 parameterless board routes, all painted their approved heading
   and the canonical shell; 2 routes raise one React hydration error each
   (recorded as a genuine open defect, see `MOUNTED_JOURNEYS.md`).
   The retained cancelled receipt was not voided again; nothing was written.
6. **98-board register reconciled** — 89 customer boards (77 implemented and
   evidenced, 12 implemented on the approved panel with a not-mounted contract)
   plus 9 separately owned admin boards = 98. Private gallery:
   `gallery/index.html`.

## Files this pass wrote

- `PLAYWRIGHT_COHORT_RECEIPT.md` + `playwright-cohort-triage.log`
- `MOUNTED_JOURNEYS.md` + `mounted-journeys.json`
- `gallery/index.html`
- `CLOSURE_CHECKPOINT.md` (this file)
- `frontend/scripts/mounted-journeys.mjs`

## Open

- React error #418 on `/dashboard/vendors/new` and `/dashboard/purchase-orders/new`.
- 403 reads on the retained staging tenant for `/billing/subscription` and the
  `/finance/*` reads (permission, not a UI fault).
- 500 on `/finance/goals` and on two of six `/ap/matching/receipts/{id}` ids.
- Admin boards ADM-01…ADM-09 remain not started and separately owned.

---

## Correction successor (after the frozen build)

Frozen acceptance build `WIfsoOCn1rx8YFfLf6Hx0` at source `c8a858f` is unchanged and
remains the acceptance evidence. A minimal correction successor follows it:

| | |
| --- | --- |
| Source | `79c58c5` (fix) · `1bae728` (documents) |
| Build | `garrrleWEvzVuWDCR9jgl` |
| Defect | React #418 on `/dashboard/vendors/new` and `/dashboard/purchase-orders/new` |
| Cause | `BoardPrimaryAction` renders a `<button>`; the three boards pushed their own `<button type="submit" form="…">` through it. `<button><span><button>` is invalid HTML, the browser closes the outer button, and React reports the repaired tree as a hydration mismatch |
| Correction | `BoardPrimaryAction` takes the `form` passthrough `BoardSecondaryAction` already had; the boards state their own submit type and form. Nothing suppressed, no gate weakened, no label or payload changed |
| Gates at the successor | tsc clean · lint 0 errors / 58 warnings · unit **652/652** · Playwright **362/362** · mounted 40/40, **0 page errors** |

Package: `.scratch/v3-batch3-final-closure.zip`, SHA-256
`1c149ca8fb42cdab6ffea47f3dd4233aa729a884b8be7a43d4012f1dd1e5241d`,
saved to Agent Drive at `/invoiai-v3-freepi1/v3-batch3-final-closure.zip`.
Delta for review: `c8a858f..1bae728`, bundle
`/invoiai-v3-freepi1/v3-batch3-correction-delta.bundle` (SHA-256
`c0dad8a5157894af53ff1c1a8bcac71fab84bd455561cebc0645e832c6da1568`), patch
`/invoiai-v3-freepi1/v3-batch3-correction-delta.patch`.
