# V3 Batch 1 — integrated closure handoff (FreePi 1, sole writer)

**Date:** 26 December 2026 · **branch** `rehearsal/v3-3-final`
**Integrated candidate SHA:** `16a43496b4c30ed2b4f8b2f4a4be2bb07a3f3a41` (implementation)
**Build:** `w7hGqZTdLLaV3YkjQr7U1` (production, served `http://localhost:3141` and
`http://127.0.0.1:3100` from the same build, backend `127.0.0.1:8897`, tenant A)

## 1. Writer ownership

The session that had been editing the shell committed its work as
`530235c` ("close the combined Batch 1 findings — receipts breadcrumb, mobile
chrome geometry, mobile clipping, AP date/currency filter, voided-receipt audit,
receipt-evidence reachability") and its verification run was stopped. Those
changes were preserved, not reverted. FreePi 1 is now the only writer on this
worktree; no competing worktree was created and no reset was performed.

Integrated successors preserved on the branch:

| Successor | SHA |
| --- | --- |
| FreePi 2 procurement Batch 1 | `e3b526b` |
| FreePi 2 procurement mobile closure | `515c484` / `0cd0985` |
| FreePi 3 authentication closure | `7b2dcf4` / `abcf38a` |

## 2. Receipt financial safeguard (PR-07D / PR-09)

Per `contracts/freepi2-batch1-mobile-closure-20261226/PROPOSED_RECEIPT_ACTION_BEHAVIOR_freePi2.md`:

* **Nested-button defect removed.** PR-09 no longer renders a `<button>` inside
  `BoardPrimaryAction`'s button. `BoardSecondaryAction` now passes a `form`
  association straight to the canonical `Button`, so the submit control is one
  real element: `button[form="grn-board-form"]`.
* **Held treatment.** PR-07D and PR-09 receipt actions are the board's quiet /
  held control (never a cobalt primary), keeping the `· HOLD` mark.
* **Mobile action bar.** `MobileActionBar` accepts `disabled` and `title`; the
  canonical shell rule `.v3m-action-primary:disabled` renders the held state
  (`--v3-bg-selected` / `--v3-fg-muted`, `cursor: not-allowed`). PR-07D passes
  `recordDisabled` through, so a held action cannot dispatch.
* **Regression** `frontend/tests/e2e/receipt-hold-action.spec.ts` (2 tests, both
  passing): a held action is one control, is disabled, contains no nested
  button, **dispatches zero POSTs**; an eligible PR-09 submit has exactly one
  `button[form="grn-board-form"]`, no nesting, and dispatches **exactly one**
  mutation.

## 3. Complete Batch 1 gallery (26 boards)

`/home/developer/invoiai-v3-handoff/exports/batch1-gallery-complete-freePi1-20261227/`
· Drive `flowdrive:InvoiAI-V3-Batch1-gallery-complete-freePi1-2026-12-27`

* FreePi 1: HOME-01, AP-01, AP-02, AP-03, SET-04, SET-05
* FreePi 2: PR-01, PR-02, PR-03, PR-04, PR-06, PR-07, PR-07D, PR-08, PR-09, PR-10
* FreePi 3: AUTH-01 … AUTH-10

All captured from **this** build (procurement 30 frames, auth 30/30 accepted with
0 rejections, FreePi 1 6 desktop + 6 mobile with 0 overflow at 320px). Each
board carries the approved reference panel, the desktop capture, side-by-side and
pixel-difference where produced, mobile 390 and narrow 320 captures, source SHA
and build identity, route, viewport and DPR.

## 4. Register

`visual-board-register-98.json` (in the gallery and in
`exports/batch1-freepi1-evidence/`): **26 implemented and evidenced**, 72 not
started (all Batch 2 or later), 0 needs correction, 0 blockers.

## 5. Verification reached

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors / 69 warnings |
| `npm test` | **598 / 598** |
| `npm run build` | exit 0 · `w7hGqZTdLLaV3YkjQr7U1` |
| Capture harnesses | FreePi 1 6+6 · procurement 30 · auth 30/30 |
| Combined cohort at `530235c` | **287 passed / 60 failed** of 347 |
| Focused receipt-hold regression | 2 / 2 |

### Remaining cohort failures (60, by group)

1. `po-receipt-replay` (16) — still asserts the pre-PR-09 dialog flow and old
   unresolved-attempt copy. `openForm` and the submit selector were moved to the
   PR-09 board page (`Record goods receipt`, `Record receipt · HOLD`); the copy
   assertions were moved from "We could not confirm whether this receipt was
   saved" to the page's own wording ("has no authoritative outcome yet"). The
   remaining assertions in that file still reference the dialog-only copy.
2. `supplier-credits-mobile` (10), `vendor-credits` (3), `po-hub-totals` (1),
   `supplier-modal-focus` (2), `workspace-isolation` (1) — procurement board text
   and composition changed by the approved V3 boards.
3. `work-queue-stitch` (5), `approvals-authority` (3), `url-state-races` (2),
   `settings-states` (2), `local-safety` (2), `hermes-capture` (1) — AP-02/AP-03
   and settings composition.
4. `cross-route-journey` (3), `mobile-shell` (1), `procurement-mobile-composition` (2)
   — shared shell expectations.
5. `upload-to-approval` (2), `po-hub-freshness` (4), `statement-reconciliation` (2)
   — flow and copy.

No assertion was deleted, skipped or weakened; nothing was classified as stale
without reading the code path it exercises.

## 6. Exact next step

```bash
cd /home/developer/invoiai-v3-freepi1/frontend && npx tsc --noEmit && npm run lint && npm test && npm run build
# cohort
cd /home/developer/invoiai-v3-freepi1/frontend && PW_BASE_URL=http://127.0.0.1:3100 npx playwright test --trace=off --workers=1 --reporter=line
```

Continue with group 1 (`po-receipt-replay` dialog-only copy assertions), then
group 2 (procurement board text), then groups 3–5.
