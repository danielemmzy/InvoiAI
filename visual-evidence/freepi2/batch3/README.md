# Batch 3 — evidence index and package status

**Owner:** FreePi 2 · **Branch:** `feat/batch3-procurement-docs-freepi2` · **Worktree:** `/tmp/freepi2-batch3`
**Base (Batch 2 successor):** `7dab8bd` implementation / `5634128` published
**Batch 3 implementation:** `ea20cf6` (B2-C01…C04) → `b73b59c` (Package C mobile credits)

This index is the entry point for independent review. Every claim below names the file
that supports it.

---

## 1. Where the evidence lives

| What | Path | Tracked |
| --- | --- | --- |
| Batch 2 correction frames (B2-C04) | `visual-evidence/freepi2/batch2/evidence/frames/*.png` | yes (1.6 MB total) |
| Frame manifest (hashes, build id, fixture identity, viewport, DPR, browser, OS) | `visual-evidence/freepi2/batch2/evidence/batch2-rebound-manifest.json` | yes |
| Rebind capture script | `visual-evidence/freepi2/batch2/capture-batch2-rebind.mjs` | yes |
| RED evidence for B2-C01…C03 | `visual-evidence/freepi2/batch2/batch3-red-evidence.sh` | yes |
| Batch 2 pass 7 handoff | `visual-evidence/freepi2/batch2/BATCH2_PASS7_HANDOFF.md` | yes |
| Batch 3 verification + registers | `visual-evidence/freepi2/batch3/` | yes |

Hash check at the time of writing: 5/5 committed PNGs match the manifest SHA-256.

## 2. Bounded Batch 2 corrections (closed in `ea20cf6`)

| ID | Correction | Green evidence | Red evidence |
| --- | --- | --- | --- |
| B2-C01 | Reconciliation authority: fence before each read, recheck after every await, no stale result applied or reported, marker preserved, remaining reconciliations stopped | `src/lib/batchHandoff.test.ts` — "reconciliation authority" block (5 cases): switch before / during / after a failing read, multi-document switch, reload + return | `batch3-red-evidence.sh` → `RED B2-C01` |
| B2-C02 | Malformed persisted markers: any untrustworthy payload (invalid JSON, non-array, primitive/null member, missing id, invalid `startedAt`) is unreadable; mixed payloads are not "shorter healthy" lists; zero prepares while untrusted; stored payload untouched | `batchHandoff.test.ts` — 12 payload shapes + valid payload + zero-prepare case | `RED B2-C02` |
| B2-C03 | Malformed nested approval history: a non-list `steps` / `history` counts as a gap (`malformedCollections`) instead of an empty list; independent classification per container; mixed valid/malformed renders the valid part and states the gap | `src/lib/approvalHistory.test.ts` (7 cases) | `RED B2-C03` |
| B2-C04 | Evidence identity and accessibility: frames re-captured into a tracked folder and bound to clean SHA, BUILD_ID, route, fixture SHA-256, viewport/DPR, locale/timezone, browser, OS, script SHA-256 and PNG SHA-256 | `evidence/batch2-rebound-manifest.json` | n/a (evidence, not source) |

## 3. Batch 3 implementation so far

| Package | Change | Evidence |
| --- | --- | --- |
| C — Supplier credits | **Mobile supplier credit management** on the narrow profile: per-currency credit list, apply / cancel / record through the canonical dialogs, permission gating, honest loading and failure states, no cross-currency total, long-value robustness | `tests/e2e/supplier-credits-mobile.spec.ts` 9/9 |

## 4. Gate results at `b73b59c`

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | exit 0 — 0 errors, 41 warnings (unchanged from Batch 2) |
| `npm test` | **192/192** (Batch 2: 182; +10) |
| `npm run build` | exit 0, BUILD_ID `4mXTy9NgjX7l5RCERnrN2` (at `ea20cf6`) |
| `hermes-batch-diagnostics` + `upload-to-approval` + `statement-reconciliation` | **27/27** |
| `supplier-credits-mobile` (new) | **9/9** |
| Batch 2 correction frames | 5/5 confirmed, 0 px overflow, canonical shell present |

## 5. What is still open

See `registers/dependency-register.md` (D1…D9) and `registers/design-gaps.md`.
The four remaining bounded requirements are closed; the wider Batch 3 package inventory is
reconciled in `screen-matrix.md`, where each approved reference title records whether it is
implemented, captured, blocked by a missing native export, blocked by a missing approved
design, or blocked by an unsupported backend contract.
