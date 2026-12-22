# FreePi 2 — Batch 2 pass 7: final narrow correction and transition

**Issued by:** FreePi 2 · **For:** Lead Architect, Kevin-Developer (independent review), FreePi 1 (combined integration)
**Supersedes:** `BATCH2_PASS6_HANDOFF.md` (kept for history)

| | |
| --- | --- |
| Implementation SHA | **to be filled by the commit** (on top of `a1f56ff`) |
| Branch | `feat/batch2-supplier-procurement-docs` |
| Previous candidate ancestry | `f3f7ba9` → `a1f56ff` → this pass |
| Shared shell | FreePi 1 `8a01b14` — untouched |
| Contract version | unchanged |

---

## 1. The three bounded corrections

### 1.1 Hand-off dispatch, fencing and resolution — `src/lib/batchHandoff.ts`

| Requirement | Root cause | Correction |
| --- | --- | --- |
| Refuse dispatch when an unresolved marker already exists | `runHandoff` recorded the attempt and dispatched regardless of an existing marker: `recordPendingHandoff` returned `true` for a marker that was already there, so a document held from an earlier run was sent again | `pendingHandoffFor` is read before every dispatch; an existing marker produces `heldByPendingMarker` and outcome `uncertain`, and **no** prepare |
| Refuse dispatch when marker storage cannot be read | `HandoffStore.read` returned `[]` for a blocked store, a non-array payload and a JSON parse failure — an unreadable store was indistinguishable from an empty one | `read` returns `PendingRecord[] \| null`; `null` means unreadable. The run then dispatches **nothing** and reports every id in `notDispatched` (`storageReliable: false`). `recordPendingHandoff` / `resolvePendingHandoff` refuse to merge into an unreadable store |
| Fence workspace identity before every prepare/read and after every await; stop on switch | `isWorkspaceCurrent` was checked only when *reporting* an outcome — the run went on dispatching the next id after a switch, and read back in the new workspace | A check before every dispatch, and again after each `prepare`/read: the remaining ids go to `stoppedByWorkspaceSwitch`, the loop breaks, and nothing is reported to a surface that changed workspace. The marker of the workspace that dispatched is still updated from the real answer, because it is that workspace's own record |
| Never clear uncertainty from elapsed time + negative readback | `settleAttempt` accepted `not_admitted` once `now() - startedAt >= settleWindowMs`, clearing the marker and unlocking a second hand-off for a request that could still commit | The settle window and `settleWindowMs` are **removed**. `not_admitted` is produced only when the endpoint answered in full that it queued nothing (`{ready:false, queued:false}`) **and** the read proves no AP record. Every other unresolved attempt stays `uncertain` and keeps its marker until an authoritative answer (AP workflow owns the document, a documented refusal, or backend idempotency — DEP-09) |

**Outgoing mutation counts, asserted in `batchHandoff.test.ts` (27/27):**

| Case | Dispatches |
| --- | --- |
| Existing unresolved marker for the document | **0** (and `heldByPendingMarker` names it) |
| Unreadable marker store | **0** for every id |
| Workspace switch mid-run (after prepare, or during the readback) | **exactly 1**; the rest stopped |
| Workspace already gone before the first dispatch | **0** |
| Lost answer, then repeated negative reads + reload + a second run | **0 additional** (1 across the whole scenario) |
| Same id listed three times | **1** |

The suite also keeps: a refused storage write refuses the dispatch; a marker for another document is never discarded; the earliest dispatch time is kept; a queued/confirmed hand-off clears only its own marker.

### 1.2 Statement reconciliation modal — `SupplierDirectoryModals.tsx`, `lib/supplierLedger.ts`

| Requirement | Root cause | Correction |
| --- | --- | --- |
| Stop defaulting to USD | `const currency = data?.currency \|\| "USD"` | `ledgerCurrency(data?.currency)`; the chip reads **Currency not returned** when the contract returned none, and `statementAmount` emits `amount_no_currency` (a grouped figure with **no** symbol) instead of inventing one |
| Stop fabricating zero | `Number(data?.total_purchases \|\| 0)` etc., formatted as `$0.00` | `ledgerAmount` → `number \| null`; a missing figure renders **Unavailable** with a `not returned` badge. `Paid / Invoiced` is computed only when both totals were returned and the invoiced total is above zero |
| Stop presenting one number as two sources | The "Statement amount" and "Ledger" columns both printed `money(inv.amount, …)` | The AP subledger column now reads **Not returned by this contract**, and the panel note explains why. The statement amount appears exactly once per row |
| Preserve the real currency | Per-row `inv.currency \|\| currency` with a USD fallback | `statementAmount(inv.amount, inv.currency ?? statement currency)` keeps the row's own currency (GBP fixture renders `£1,234.57`) |

Card labels corrected with the same change: "Ledger Matched (paid)" → **Payments Recorded**, "Open / Unmatched" → **Open Balance (statement)**, "Reconciliation Health" → **Paid / Invoiced** (statement figures only).

### 1.3 AP processing approval history — `src/lib/approvalHistory.ts`, `ap-processing/page.tsx`

| Requirement | Root cause | Correction |
| --- | --- | --- |
| Validate nested workflow, step and event fields before rendering | The panel checked only `workflow.id`, then called `.replaceAll` on `workflow.workflow_type`, `workflow.status`, `step.decision` and `event.action`. One sparse row threw inside render and took the whole AP-processing route into the error boundary | `readApprovalHistory` reads every level field by field: a workflow without an id, a type **and** a status is dropped and counted; a step without an id and a name is dropped; an event without an id and an action is dropped; non-string fields become `null` |
| Malformed data shows partial/unreadable, never a crash | Mixed payloads rendered `undefined` or threw | A list whose every entry was dropped is `unreadable` ("Approval history is unavailable"); a mixed list renders the readable workflows and a `role="status"` gap note ("*N approval workflows, M steps, K recorded events could not be read and are not shown.*") with `data-approval-history-gap="true"`; the panel header carries `· partial` |

**Preserved:** FreePi 1's stronger approval binding (`lib/approvalBinding.ts`) is untouched, the decision/claim flow is unchanged, and the D6 fixture contract published in pass 6 stands (see §4).

---

## 2. Verification

| Gate | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit` | exit 0 |
| ESLint | `npx eslint .` | exit 0 — **0 errors, 41 warnings** (unchanged) |
| Unit tests | `npm test` | **182/182** (was 169; +13) |
| Production build | `npm run build` | exit 0 |
| `hermes-batch-diagnostics.spec.ts` | live production build, `PW_BASE_URL` | **18/18** (was 17; +1 marker-refusal case) |
| `statement-reconciliation.spec.ts` | " | **2/2** (new) |
| `upload-to-approval.spec.ts` | " | **7/7** (was 6; +1 nested-malformed-history case) |
| Affected regression lane | `vendor-credits`, `ap-route-views`, `approval-identity`, `hermes-history`, `cross-route-journey`, `supplier-modal-focus`, `hermes-capture`, `document-preview` | **50/50** |
| RED evidence | `bash visual-evidence/freepi2/batch2/pass7-red-evidence.sh` | previous code dispatched with an existing marker, cleared it on time + negative readback, and threw `TypeError` on a workflow without a type |
| Frames (desktop + mobile, 1440×900@2x / 390×844@2x) | `node visual-evidence/freepi2/batch2/capture-pass7.mjs 3100 visual-evidence/freepi2/batch2/pass7` | **5/5 confirmed**, 0 px overflow, canonical shell on every frame |
| Layout claim checked | DOM measurement of the modal header | "Vendor statement ledger" label ends at x=1220, close button starts at x=1228 — no overlap |

Frames (`visual-evidence/freepi2/batch2/pass7/`, manifest bound to the implementation SHA):
`desktop|mobile-statement-modal-no-currency.png`, `desktop-statement-modal-subledger-gap.png`,
`desktop|mobile-ap-processing-approval-history-partial.png`.

## 3. Dependencies

| ID | Status |
| --- | --- |
| D1 (receipt atomicity) | **HOLD preserved** — no backend change in this lane; mounted verification still required |
| D7 (no per-attempt receipt status read) | **open** — an unresolved receipt attempt stays held; this pass removes the last place where elapsed time was treated as evidence (the hand-off settle window) |
| D9 (vendor statement service) | **not duplicated here.** The frozen preview backend `be57016` carries the rewritten `VendorStatementService` with `vendor_id` support; this branch only requests **mounted verification** of `GET /vendors/{id}/statement` against that build. No backend file is touched in this pass |
| D2 / D3 / D5 / D6 | unchanged (see pass 6 register) |
| D4, D8 | unchanged |

## 4. FreePi 1 — integration instructions

1. Integrate this successor; `a1f56ff` and this handoff commit are documentation only on top of `f3f7ba9`.
2. **Adopt verbatim (additive):** `src/lib/approvalHistory.ts` (+ test),
   `tests/e2e/statement-reconciliation.spec.ts`,
   `visual-evidence/freepi2/batch2/{capture-pass7.mjs,pass7-red-evidence.sh,pass7/}`.
3. **Merge, do not replace:** `src/lib/batchHandoff.ts`, `src/lib/supplierLedger.ts`,
   `src/components/supplier-procurement/SupplierDirectoryModals.tsx`,
   `src/app/dashboard/document/[id]/ap-processing/page.tsx`, and the three spec files.
4. `HandoffStore.read` now returns `PendingRecord[] | null` — if your harness implements the
   port, `null` must mean "could not be read", not "empty".
5. **D6 fixture contract** (unchanged from pass 6): one `document_id`, matching `document_number`,
   `vendor_name`, `total_amount` and `currency`; one `workflow_id` / `step_id`;
   `approver_id` or `approver_group_id` set for the acting user; a step status open for them.

## 5. Classification

| Category | Verdict |
| --- | --- |
| Dependency-ready implementation (owned scope) | **PASS** — the three bounded corrections are closed |
| Fixture-backed functionality | **PASS** |
| Frontend financial safeguards | **PASS** (browser-side; backend atomicity HOLD) |
| Structural design conformance | **BLOCKED** (D3) |
| Exact native pixel acceptance | **BLOCKED** (D2) |
| Authenticated integration | **BLOCKED** (D5) |
| Mounted backend financial atomicity | **HOLD** (D1) |
| Independent acceptance | **NOT CLAIMED** |

The successor is ready for FreePi 1's integration and the Lead Architect's Batch 3 transition.
