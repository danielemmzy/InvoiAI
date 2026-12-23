# Batch 3 — correction checkpoint and candidate handoff

> **Superseded by `BATCH3_SUCCESSOR_HANDOFF.md`.** This document describes `58bc6ab`, the intermediate
> candidate. The corrected successor (financial-correctness gate + build-bound evidence) is
> `1524384` + `56f05b7`; integrate that one. This file is kept for history.

**Issued by:** FreePi 2 · **For:** Lead Architect, Kevin-Developer (independent review), FreePi 1 (final integration)

| | |
| --- | --- |
| Branch | `feat/batch3-procurement-docs-freepi2` (new, isolated) |
| Worktree | `/tmp/freepi2-batch3` |
| Base (Batch 2 successor) | implementation `7dab8bd`, published `5634128` |
| Implementation SHAs | `ea20cf6` (B2-C01…C04) · `b73b59c` (Package C mobile credits) |
| Published remote SHA | recorded in the final report after push |
| Shared shell | FreePi 1 `8a01b14` — untouched; no shell, layout, token, provider, permission or API-client file changed |
| Backend | no backend file changed (D1/D7/D9 untouched) |

---

## 1. The four bounded Batch 2 requirements

### B2-C01 — workspace authority during reconciliation (`batchHandoff.ts`)

`reconcilePendingHandoffs` and `runHandoff`'s readback now fence the workspace **before**
each reconciliation read and **again after every await**. Concretely:

- a switch before the read: no read is initiated at all (`reads === 0`), `stoppedByWorkspaceSwitch` names the documents, nothing is reported;
- a switch during the read: the answer is discarded — not applied to `outcomes`, not sent to `onOutcome`, and the originating workspace's marker is **not** cleared;
- a switch after a *failing* read: the failure is discarded too (`storageReliable` unchanged);
- multiple documents: the third is never read once a switch happened during the second (`reads === 2`);
- reload after an unresolved reconciliation keeps the marker and dispatches nothing; returning to the workspace with an authoritative answer resolves it.

Outgoing mutation counts and persisted marker contents are asserted directly, not through
notification text.

### B2-C02 — malformed persistent hand-off storage (`batchHandoff.ts`)

`parseRecords` returns `null` for any payload that cannot be trusted in full: invalid JSON,
a non-array payload, any non-object member (including the legacy id string), a member
without a non-empty `documentId`, a `startedAt` that is not a finite non-negative number.
A payload holding one good marker and one corrupt entry is **unreadable**, not a shorter
healthy list. `recordPendingHandoff` / `resolvePendingHandoff` refuse to merge or delete
into an unreadable store, and the stored payload is left byte-identical. `runHandoff`
dispatches **zero** prepares while the store is untrusted.

Duplicate-ID prevention, workspace fencing and the uncertainty rules from pass 6/7 are
preserved unchanged.

### B2-C03 — malformed nested approval history (`approvalHistory.ts`)

`steps` and `history` that are not lists are now a counted gap (`malformedCollections`)
instead of an empty list, so a workflow whose steps could not be read can no longer appear
complete. Workflow, step and event containers are classified independently; mixed
valid/malformed collections render the readable records and name the gaps
("*N approval workflows, M steps, K recorded events, U unreadable history sections could
not be read and are not shown.*"). Entirely unusable input still shows the unavailable
state. FreePi 1's approval binding and decision flow are untouched; the D6 fixture
contract stands.

### B2-C04 — evidence identity and accessibility

`capture-batch2-rebind.mjs` re-captures the five affected Batch 2 frames into a **tracked**
folder and binds each frame to: clean implementation SHA, production `BUILD_ID`, route,
fixture identity (`fixtures.mjs` SHA-256), viewport, device pixel ratio, locale,
timezone, reduced-motion setting, browser version, OS, Node version, capture-script
SHA-256 and the PNG SHA-256.

| Frame | Viewport | SHA-256 (first 12) | Bytes |
| --- | --- | --- | --- |
| desktop-statement-modal-no-currency | 1440×900 @2× | `707762bc20bf` | 596,104 |
| mobile-statement-modal-no-currency | 390×844 @2× | `6af96643e35b` | 132,505 |
| desktop-statement-modal-subledger-gap | 1440×900 @2× | `ede625e76861` | 574,660 |
| desktop-ap-processing-approval-history-partial | 1440×900 @2× | `4f67491f03e0` | 223,597 |
| mobile-ap-processing-approval-history-partial | 390×844 @2× | `52c437e5773d` | 74,768 |

Manifest: `visual-evidence/freepi2/batch2/evidence/batch2-rebound-manifest.json`
(`implementation_sha ea20cf6…`, `worktree_dirty_at_capture false`,
`production_build_id 4mXTy9NgjX7l5RCERnrN2`, fixture `03b49c3fa87f…`, script `c1702bbdb577…`).
Frames: `visual-evidence/freepi2/batch2/evidence/frames/`. All five hashes re-verified after
commit.

---

## 2. Batch 3 implementation delivered in this session

**Package C — mobile supplier credit management** (`SupplierProfileMobile.tsx`).

The desktop profile has carried credits since Batch 2; the mobile profile had no credit
surface at all. The narrow composition now shows:

- the credit list (reference, reason, issued date, original amount, available balance, status), each in **its own currency**;
- open balances totalled **per currency only**, with the desktop's wording that currencies are never added together;
- honest states: loading, readable-but-empty, and an explicit `role="alert"` when the credits read fails ("not a confirmation that the supplier has no credits");
- apply / cancel / history / record actions reusing the canonical dialogs and the existing `canManage` gate; cancel remains offered only for an untouched credit; over-application is refused by the dialog before any request leaves;
- 44 px touch targets and truncation so long references and reasons do not overflow.

Evidence: `tests/e2e/supplier-credits-mobile.spec.ts` — 9 cases (currency preservation,
single apply with call count, cancel requires a reason, partly-applied credit, record
dialog, permission-denied, read failure, empty, long values at 390 px with 0 px overflow).

---

## 3. Gates

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | exit 0 — 0 errors, 41 warnings (unchanged) |
| `npm test` | **192/192** (Batch 2: 182; +10: handoff 27→35, approval history 5→7) |
| `npm run build` | exit 0 |
| `hermes-batch-diagnostics` + `upload-to-approval` + `statement-reconciliation` | 27/27 |
| `supplier-credits-mobile` | 9/9 |
| Batch 2 correction frames | 5/5 confirmed, 0 px overflow, manifest hashes match |
| RED evidence | `visual-evidence/freepi2/batch2/batch3-red-evidence.sh` — 3/3 previous-implementation defects reproduced |

---

## 4. Classification

| Category | Verdict |
| --- | --- |
| Dependency-ready implementation (assigned scope) | **PASS** for the four bounded corrections and Package C mobile credits; the remainder of the Batch 3 package inventory is reconciled in `screen-matrix.md` |
| Fixture-backed functionality | **PASS** |
| Authenticated functionality | **BLOCKED** (D5) |
| Structural conformance | **PENDING independent verification** (D3) |
| Exact native pixel conformance | **BLOCKED** (D2) |
| Responsive conformance | **PASS** at the measured viewports (0 px overflow on every captured frame and on the new mobile credits spec) |
| Financial safety | **PASS** for frontend guards; **HOLD** for mounted backend atomicity (D1) |
| Integration readiness | ready for FreePi 1 to integrate `ea20cf6` + `b73b59c` |
| Independent acceptance / production readiness | **NOT CLAIMED** |

## 5. FreePi 1 — integration notes

1. Branch `feat/batch3-procurement-docs-freepi2` is based on `5634128` (your Batch 2 successor).
2. **Adopt verbatim:** `src/lib/approvalHistory.ts` (`malformedCollections`), `tests/e2e/supplier-credits-mobile.spec.ts`, `visual-evidence/freepi2/batch2/{capture-batch2-rebind.mjs,batch3-red-evidence.sh,evidence/}`.
3. **Merge:** `src/lib/batchHandoff.ts`, `src/components/supplier-procurement/SupplierProfileMobile.tsx`, and the two unit-test files.
4. `HandoffStore.read` still returns `PendingRecord[] | null`; a payload with a malformed member now yields `null` — your harness must treat `null` as "untrusted", never as empty.
5. No shared component, shell, token, permission or API-client change is included; no known merge conflict outside the two merged files.
6. D6 fixture contract is unchanged (see `BATCH2_PASS6_HANDOFF.md` §7).

## 6. Remaining dependency and design registers

- `visual-evidence/freepi2/batch3/registers/dependency-register.md` — D1…D9 with the smallest unblocking action.
- `visual-evidence/freepi2/batch3/registers/design-gaps.md` — G1…G5 (no approved design) plus D2/D4 notes.
- `visual-evidence/freepi2/batch3/screen-matrix.md` — 96 approved reference titles in FreePi 2 ownership or shared boundary, with route, status and reference id.
- `visual-evidence/freepi2/batch3/README.md` — evidence index.
