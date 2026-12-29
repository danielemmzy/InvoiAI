# Batch 3 — evidence index and package status

**Owner:** FreePi 2 · **Branch:** `feat/batch3-procurement-docs-freepi2` · **Worktree:** `/tmp/freepi2-batch3`
**Base (Batch 2 successor):** `7dab8bd` implementation / `5634128` published
**Batch 3 predecessor:** `ea20cf6` → `b73b59c` → `58bc6ab`
**Successor (this package):** `1524384` → `ef45d1d` → Final Closure Protocol `779b107` (residual currency / money-formatting / AP preview / subledger corrections) — manifest bound to `88cb6eb4e0dfbdc420373bece02b7ed9baf7c9c1`
**Production build identity:** `Svas7Bpl-PNw3tXnQDqi5`

This index is the entry point for independent review. Every claim below names the file
that supports it.

---

## 1. Where the evidence lives

| What | Path | Tracked |
| --- | --- | --- |
| Build-bound frame set (routes · states · interaction · rebound) | `visual-evidence/freepi2/batch3/evidence/frames/*.png` | yes |
| Frame manifest (SHA, BUILD_ID, fixture SHA, viewport/DPR, browser, OS, PNG hash) | `visual-evidence/freepi2/batch3/evidence/manifest.json` | yes |
| Capture runner / job list | `visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs`, `capture-batch3-jobs.mjs` | yes |
| Reconciled screen + interaction-state matrix | `visual-evidence/freepi2/batch3/screen-matrix.md` (built by `build-matrix.mjs`) | yes |
| RED evidence against the predecessor (`58bc6ab`) | `visual-evidence/freepi2/batch3/successor-red-evidence.sh` | yes |
| RED evidence for the Final Closure Protocol corrections (`71bd03a`) | `visual-evidence/freepi2/batch3/closure-red-evidence.sh` | yes |
| Successor handoff (integration contract) | `visual-evidence/freepi2/batch3/BATCH3_SUCCESSOR_HANDOFF.md` | yes |
| Batch 2 correction frames (B2-C04, bound to `ea20cf6`) | `visual-evidence/freepi2/batch2/evidence/frames/*.png` | yes |
| Batch 2 pass 7 handoff | `visual-evidence/freepi2/batch2/BATCH2_PASS7_HANDOFF.md` | yes |

## 2. Bounded Batch 2 corrections (closed in `ea20cf6`)

| ID | Correction | Green evidence | Red evidence |
| --- | --- | --- | --- |
| B2-C01 | Reconciliation authority fenced before and after every await; no stale result applied or reported; marker preserved | `src/lib/batchHandoff.test.ts` reconciliation block (5) | `batch2/batch3-red-evidence.sh` → `RED B2-C01` |
| B2-C02 | Malformed persisted markers: untrustworthy payload = unreadable; zero prepares while untrusted; payload untouched | `batchHandoff.test.ts` (12 shapes + run) | `RED B2-C02` |
| B2-C03 | Malformed nested approval history: non-list `steps`/`history` is a counted gap | `approvalHistory.test.ts` | `RED B2-C03` |
| B2-C04 | Evidence identity and accessibility (frames tracked, hashed, bound) | `batch2/evidence/batch2-rebound-manifest.json` | n/a |

## 3. Batch 3 implementation

| Package | Change | Evidence |
| --- | --- | --- |
| C — Supplier credits | Mobile supplier credit management (per-currency list, apply / cancel / record through canonical dialogs, permission gating, honest loading and failure states, no cross-currency total) | `tests/e2e/supplier-credits-mobile.spec.ts` 9/9; frames `mobile-credit-create-dialog` etc. |
| Successor — financial gate | Unknown currency never USD; missing/malformed amounts never zero; valid zero stays zero; incomplete totals marked; malformed decision never Pending; empty-string marker storage unreadable → zero prepares | see `BATCH3_SUCCESSOR_HANDOFF.md` §1.1 and `successor-red-evidence.sh` |
| Successor — evidence | Build-bound, tracked, hash-verifiable frame set + reconciled `screen-matrix.md` | `evidence/manifest.json`, `screen-matrix.md` |

## 4. Gate results at the successor

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | exit 0 — 0 errors, 41 warnings (unchanged) |
| `npm test` | **211/211** |
| `npm run build` | exit 0, BUILD_ID `Svas7Bpl-PNw3tXnQDqi5` |
| Playwright main lane (production build) | **219 cases** (214 prior + 5 AP-processing preview cases) |
| Evidence frames | **90/90 confirmed, 0 failed** (`evidence/manifest.json`) |
| Screen matrix | `screen-matrix.md` (regenerate with `build-matrix.mjs`) |

## 5. What is still open (external only)

See `registers/dependency-register.md` (D1…D9) and `registers/design-gaps.md` (G1…G5).
Nothing dependency-ready remains open in FreePi 2's owned scope.
