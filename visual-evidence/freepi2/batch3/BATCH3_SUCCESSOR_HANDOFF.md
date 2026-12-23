# FreePi 2 — Batch 3 successor: financial-correctness closure and build-bound evidence

**Issued by:** FreePi 2 · **For:** Lead Architect, Kevin-Developer (independent review), FreePi 1 (Batch 4 integration)
**Supersedes:** `BATCH3_HANDOFF.md` (`58bc6ab`) as the integration candidate — it is **not** the successor FreePi 1 should integrate.

| | |
| --- | --- |
| Branch | `feat/batch3-procurement-docs-freepi2` |
| Worktree | `/tmp/freepi2-batch3` |
| **Published remote SHA** | **`f4b646fad9d57aa468cd961b10e556e52e7b5bd3`** on `origin/feat/batch3-procurement-docs-freepi2` (Final Closure Protocol: evidence + matrix + handoff bound to `88cb6eb4` / build `Svas7Bpl-PNw3tXnQDqi5`) |
| Base (Batch 2 successor) | implementation `7dab8bd`, published `5634128` |
| Batch 3 predecessor | `58bc6ab` (already merged into FreePi 1's Batch 4 closure as an intermediate candidate — superseded by this one) |
| **Implementation SHA (application source)** | **`779b107f804ebee1ac5c9e6e3654101a4dda85b0`** (Final Closure Protocol corrections; `tsc`/`lint`/`unit`/`build`/Playwright measured here) |
| **Implementation SHA (evidence-bound)** | **`88cb6eb4e0dfbdc420373bece02b7ed9baf7c9c1`** (adds evidence-runner fixes only — no app or test source; the manifest names this SHA with `worktree_dirty_at_capture: false`) |
| **Production build identity** | **`Svas7Bpl-PNw3tXnQDqi5`** (on-disk `.next/BUILD_ID`, proven served: `/_next/static/<id>/_buildManifest.js` → 200 and the rendered HTML carries the id) |
| Shared shell | FreePi 1 `8a01b14` — untouched; no shell, layout, token, provider, permission or API-client file changed |
| Backend | no backend file changed (D1/D7/D9 untouched) |
| Contract version | unchanged |


---

## 0. Final Closure Protocol — residual corrections (this candidate)

Kevin's latest residual findings are closed in `779b107`; RED evidence at `71bd03a` is
`visual-evidence/freepi2/batch3/closure-red-evidence.sh`.

| # | Finding | Defect at `71bd03a` | Correction | GREEN evidence |
| --- | --- | --- | --- | --- |
| C1 | Manual keying: two currency authorities | The line-item header printed `documentCurrency \|\| merged.currency \|\| "—"` (raw values) while the payload sent `currencyForPayload(...)` — a USD document with a keyed `gbp` showed "USD" and sent GBP | One `keyingCurrency(typed, documentCurrency)` authority ({payload, display}); both the header and the payload read it. USD → GBP shows and sends GBP; nothing keyed + nothing returned shows "—" and sends `null` | `financialValues.test.ts` "the keyed currency shown on screen and the currency sent share one authority" |
| C2 | Supplier profile / shared money formatting / ledger | `ui.money` used `Number(value)` (whitespace → 0.00) and defaulted `currency = "USD"`; `formatAmountSummary` formatted an all-unpriced currency bucket as `GBP 0.00 (partial)`; mobile credits took `Number(remaining_amount)` | `money`/`moneyIn`/`moneyCompact` use `numberOrNull` + `currencyOrNull` (no USD default, whitespace/malformed → "—"); an all-unpriced bucket renders "Amount not returned (partial)"; a valid zero stays 0.00; unreadable balance or missing currency offers no apply/cancel action (mobile + desktop) | `financialValues.test.ts`, `supplierLedger.test.ts` (2 new), `supplier-credits-mobile.spec.ts` 9/9 |
| C3 | AP-processing source preview | A raw `<iframe src={source.url}>` / `<img>` received the signed link directly — no byte check, no expired/invalid/unavailable state | The page uses the existing secure `useDocumentPreview` hook (bytes-tested, blob-owned, workspace/document-bound) with expired / invalid / unavailable states and a retry; the blob now carries the real MIME type (`image/svg+xml`, `image/png`, …) so image documents actually load | `document-preview.spec.ts` +5 AP-processing cases: actual PDF bytes, image document with real invoice content, expired→retry, failure→retry, workspace-bound read (`X-Org-Id` changes with the shell switch) |
| C4 | Subledger evidence mismatch | The frame claimed a GBP one-invoice fixture but captured the default USD five-invoice statement | `STATEMENT_GBP_ONE` (GBP, one invoice `INV-2025-8841`, £1,234.57) is the job's explicit `/statement` override; assertion scoped to the dialog, rejects `USD`/`$`; frame hash changes from the route frame; capture bound to the final build and fixture module SHA | frame `desktop-statement-modal-subledger-gap@e5892692215d`, manifest `fixture_module_sha256` / `jobs_module_sha256` |

Evidence set: **90/90 frames confirmed, 0 failed** (was 88; +2 AP-processing image-preview frames),
bound to `88cb6eb4e0df` / build `Svas7Bpl-PNw3tXnQDqi5`, `worktree_dirty_at_capture: false`.
Gates: `tsc` 0 · `eslint` 0 errors / 41 warnings · `node --test` **211/211** · `next build` exit 0 ·
Playwright main lane **219/219 passed** at `779b107` / build `Svas7Bpl-PNw3tXnQDqi5` (10.7 min,
single clean run; an earlier pass under load reported 218/219 with `hermes-batch-diagnostics:330`,
which passed 18/18 in isolation before this clean re-run).

---

## 1. What this successor corrects

### 1.1 Financial correctness gate — actual defects, RED at `58bc6ab`, GREEN at `1524384`

Every item below was a live defect in the predecessor, reproduced by
`visual-evidence/freepi2/batch3/successor-red-evidence.sh`, and is now asserted by a unit
case. The table names the module and the test.

| Gate requirement | Defect at `58bc6ab` | Correction | GREEN evidence |
| --- | --- | --- | --- |
| **Unknown currency never becomes USD** | `purchaseOrderTotals`: `(order.currency \|\| "USD")` labelled a currency-less PO as USD; supplier directory / profile / blocked drawer / document history row / credit dialogs all defaulted `\|\| "USD"`; the capture editor was handed `String(currency \|\| "USD")` | shared `currencyOrNull` + `moneyIn` (`src/lib/financialValues.ts`, re-exported from `supplier-procurement/ui`): an unknown currency renders the grouped amount with **"(currency not returned)"** and no symbol; a credit with no currency cannot be created or applied | `financialValues.test.ts` (6), `purchaseOrderTotals.test.ts` "no currency never becomes USD", `supplierLedger.test.ts` |
| **Missing / malformed amounts never become zero** | `purchaseOrderTotals`: `Number(order.amount \|\| 0)` counted a missing amount as 0 and a malformed one turned the total into NaN; `computePoMetrics`, overdue / at-risk / voucher totals, and the **outgoing** `lines` payloads in `ManualKeyingWorkbench` and `DocumentCaptureEditor` coerced `\|\| 0` | totals count `unpricedRows`, exclude them and report `incomplete`; PO metrics return `null`; outgoing line values are `numberOrNull(...)` → `null` (never 0); aggregates name the rows they left out | `purchaseOrderTotals.test.ts` (5 new), `financialValues.test.ts` |
| **A valid zero remains a valid zero** | — (regression guard) | `numberOrNull(0) === 0`, `numberOrNull("0") === 0`; a 0-amount PO is priced, not unpriced | `financialValues.test.ts`, `purchaseOrderTotals.test.ts` "genuine zero" |
| **Different currencies remain separated** | — (preserved) | per-currency buckets unchanged; PO magnitudes never summed across currencies | `purchaseOrderTotals.test.ts` |
| **Incomplete totals are identified as incomplete** | no completeness signal existed on the PO hub | `poCompletenessLabel` names `N PO(s) with no readable amount excluded`, `N PO(s) with no currency`, `matched totals partial`; the hub prints it beside the PIs and marks a matched % `(partial)` | `purchaseOrderTotals.test.ts`, frame `desktop-po-hub-incomplete-totals` |
| **Malformed approval decisions never become confirmed Pending decisions** | `text(step.decision)` turned a number / object into `null`, and the AP-processing panel rendered every `null` decision as **"Pending"** | `SafeApprovalStep.decision_unreadable` + `malformedDecisions` count; the panel renders **"Decision not readable"** and the gap note names the recorded decisions that could not be read; a genuinely open step may still say Pending | `approvalHistory.test.ts` (3 new), `upload-to-approval.spec.ts` (asserts `data-approval-step-decision="unreadable"` ≠ Pending and `"open"` = Pending) |
| **Corrupted empty-string storage causes zero outgoing prepares** | `parseRecords`: `if (!raw) return []` — a stored `""` (or whitespace) read as an empty healthy store, so the document could be handed off again | `raw === null` is the only "nothing pending"; `""`/whitespace is unreadable (`null`): zero prepares, `storageReliable: false`, payload untouched | `batchHandoff.test.ts` (2 new: payload shapes + run) |
| **Corrupted persistent storage remains unchanged** | preserved | `recordPendingHandoff` / `resolvePendingHandoff` refuse to write into an unreadable store; asserted identical string | `batchHandoff.test.ts` "malformed member" + "empty-string" |
| **Workspace switching cannot clear unresolved markers** | preserved from B2-C01 | reconciliation fenced before and after every await; stale answer discarded, marker kept | `batchHandoff.test.ts` reconciliation-authority block (5) |
| **Uncertain financial mutations cannot be automatically redispatched** | preserved from pass 6/7 | receipt replay gate (`evaluateReceiptReplay({attempt})`) + handoff settle window removed; elapsed time is never evidence | `batchHandoff.test.ts` (37), `receiptAttemptStore.test.ts`, `po-receipt-replay.spec.ts`, `po-receipt-integrity.spec.ts` |
| **Receipt and supplier credit safeguards remain intact** | preserved | fail-closed receipt gate, immutable attempt body, credit apply/cancel validation, over-application refused before any request | `po-receipt-*` specs, `vendor-credits.spec.ts`, `supplier-credits-mobile.spec.ts`, `VendorCreditActionDialog` (remaining balance / currency unreadable → no apply, no cancel) |

**Outgoing mutation counts** (actual, asserted in unit cases, not wording):

| Scenario | Outgoing `prepare` / `POST` |
| --- | --- |
| Existing unresolved marker for the document | **0** |
| Unreadable marker store (malformed member, `""`, whitespace, blocked storage) | **0** for every id |
| Workspace switch before / mid-run / during readback | **0** before the switch point, **exactly 1** already dispatched, rest stopped |
| Lost answer + repeated negative reads + reload + second run | **0 additional** (1 across the scenario) |
| Duplicate id listed twice | **1** |
| Receipt attempt with a non-authoritative readback, reload, reopen | **0 additional** |
| Apply a credit twice from the same dialog | **1** |

The full `batchHandoff.test.ts` (37), `receiptAttemptStore.test.ts` (10), `goodsReceipts.test.ts`
(24), `supplierLedger.test.ts` (10) and `financialValues.test.ts` (6) suites run green.

### 1.2 Evidence defects corrected

| Defect | Correction |
| --- | --- |
| Frames captured into Git-ignored paths; a committed manifest pointed at files nobody could fetch | `capture-batch3-evidence.mjs` captures into the **tracked** folder `visual-evidence/freepi2/batch3/evidence/frames/` |
| No build binding: a manifest could point at a screenshot from another build | the runner reads the on-disk `BUILD_ID`, proves the server serves it (`/_next/static/<id>/_buildManifest.js` → 200 **and** the rendered HTML carries the id), and aborts otherwise; the manifest records `production_build_id` and the probe it ran |
| Manifest lacked fixture / environment binding | every frame records: implementation SHA, tracked-worktree clean state, `BUILD_ID`, route, fixture identity, fixture-module SHA-256, viewport, DPR, locale, timezone, reduced motion, browser, OS, Node, capture-script SHA-256, jobs-module SHA-256, PNG SHA-256 and bytes |
| **Fixture defects**: 3 PO-detail state jobs asserted copy the fixture could never produce (closed PO id without a detail fixture; "no receipts" wording; a "validation" frame that actually submitted a receipt because the form pre-fills remaining quantities) | closed uses `po-99301` (`is_open=false`), no-receipts asserts `0 recorded receipts`, validation over-receives a line and asserts the server-side rule copy |
| **A 5xx state frame photographed the loading transient** (identical hash to the loading frame) | the runner polls the claimed state for up to 15 s after the route/interaction settles |
| **Statement-modal frame flagged a false leak** | the assertion is scoped to `[role="dialog"]` (the directory behind the modal names USD in its own fixtures) |
| **Document-preview frames** relied on a placeholder expectation | they assert the app's own authorised-file fallback ("Open invoice PDF" / the real invoice id) — the existing viewer path, no decorative substitute, no bypass of signed-document authorization |
| **Mobile history** and every other route: no build-bound mobile capture | the 16 routes are captured at 390×844@2× again in the bound set (including `mobile-documents-history`) |

`visual-evidence/freepi2/batch2/evidence/` (5 frames bound to `ea20cf6`) is preserved; those five
states are re-bound to this build in the Batch 3 set as well.

---

## 2. Verification receipts (final build)

| Gate | Command | Result |
| --- | --- | --- |
| TypeScript | `cd frontend && npx tsc --noEmit` | exit 0 |
| ESLint | `cd frontend && npx eslint .` | exit 0 — **0 errors, 41 warnings** (unchanged) |
| Unit tests | `cd frontend && npm test` | **208/208** (`58bc6ab`: 192; +16) |
| Production build | `cd frontend && rm -rf .next && npm run build` | exit 0 · `BUILD_ID JAQ7AFR93fBEnOh93tqj8` |
| Playwright main lane (production build) | `PW_BASE_URL=http://127.0.0.1:3131 npx playwright test --trace=off --workers=1` | **214/214** |
| RED evidence | `bash visual-evidence/freepi2/batch3/successor-red-evidence.sh` | 11 RED lines — reproduces every predecessor defect |
| Evidence frames | `node visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs 3131` | **88/88 confirmed, 0 failed** — 32 route · 38 state · 18 dialogs; 52 desktop / 36 mobile; `worktree_dirty_at_capture: false` |
| Screen matrix | `node visual-evidence/freepi2/batch3/build-matrix.mjs` | 96 rows: **91 implemented and verified (fixture-backed)**, 5 shared boundary (FreePi 1 queue); 0 rows with an evidence gap |

The Playwright lane was run against the production build of `ef45d1d4` (BUILD_ID
`JAQ7AFR93fBEnOh93tqj8`). The frame manifest is bound to the same commit.

---

## 3. Accessible visual evidence

Root: **`visual-evidence/freepi2/batch3/evidence/`**

- `manifest.json` — the full binding for every frame (schema `freepi2-batch3-evidence/1`):
  `implementation_sha ef45d1d4…`, `worktree_dirty_at_capture false`, `production_build_id
  JAQ7AFR93fBEnOh93tqj8`, `served_build_id_verified true`, fixture SHA-256, jobs-module SHA-256,
  capture-script SHA-256, node/OS/Chromium, locale/timezone/reduced-motion, `frame_count 88`,
  `failed_count 0`; each frame carries route, fixture, reference ids, viewport, DPR, `state_confirmed`,
  `normal_state_leaked`, canonical-shell/rail/header, `overflow_px` (0 on every frame), `sha256`,
  `bytes` and, for the preview frames, what the preview area actually holds.
- `frames/<group>-<slug>.png` — **tracked** PNGs (`git ls-files` lists them), 1440×900 @2× desktop
  and 390×844 @2× mobile. 52 desktop + 36 mobile.

**Four frame pairs legitimately share a hash** and are not defects: the statement modal opens on
`?state=statement` (route frame = modal frame); the record-receipt modal is the `?state=form` route
expression (URL-state frame = action frame); and at 1440 px the document workbench / manual-keying
preview is already on the route (the desktop preview frame = route frame — the mobile sheet frames
differ). The loading and failure PO-detail frames now have distinct hashes (`e810b5538602` vs
`ac463bd89e81`).

**Document preview:** the frames show the app's existing viewer path — the authorised source is read
through the signed document-file route and handed to the viewer as a blob the app owns
(`url_scheme: blob`, `is_data_uri_placeholder: false`). Headless Chromium has no inline PDF viewer, so
the app offers its supported fallback ("Open invoice PDF") rather than a blank frame. No decorative
placeholder is substituted and no signed-document authorisation is bypassed (`document-preview.spec.ts`
asserts the request path and the per-document bytes).

Because the frames are tracked, each one is independently fetchable from the published branch, e.g.

```
https://raw.githubusercontent.com/danielemmzy/InvoiAI/feat/batch3-procurement-docs-freepi2/visual-evidence/freepi2/batch3/evidence/frames/desktop-po-hub-incomplete-totals.png
https://raw.githubusercontent.com/danielemmzy/InvoiAI/feat/batch3-procurement-docs-freepi2/visual-evidence/freepi2/batch3/evidence/manifest.json
```

Verified at publication: the PNG URL answered `HTTP 200`, `image/png`, 430,895 bytes; the manifest
answered `HTTP 200`. Pinning to the evidence commit instead of the branch name works the same way:
`…/InvoiAI/1ae654380ae79c51ab88aef3a2e7a2669a3c44f9/visual-evidence/…`.

The reconciliation of every approved reference row to its frame(s) and spec(s) is
`visual-evidence/freepi2/batch3/screen-matrix.md`.

---

## 4. FreePi 1 — integration contract

1. **Integrate this successor, not `58bc6ab`.** `58bc6ab` is the intermediate candidate already in
   your Batch 4 closure merge; `1524384` + `56f05b7` are additive successors on top of it.
2. **Adopt verbatim (new files):** `src/lib/financialValues.ts`, `src/lib/financialValues.test.ts`,
   `visual-evidence/freepi2/batch3/**` (evidence set, `capture-batch3-*.mjs`, `build-matrix.mjs`,
   `successor-red-evidence.sh`, `BATCH3_SUCCESSOR_HANDOFF.md`, `screen-matrix.md`, registers).
3. **Merge, do not replace** (both engineers touched the same surfaces): `src/lib/approvalHistory.ts`,
   `src/lib/batchHandoff.ts`, `src/lib/purchaseOrderTotals.ts`, `src/app/dashboard/document/[id]/ap-processing/page.tsx`,
   `src/app/dashboard/document/[id]/page.tsx`, `src/components/supplier-procurement/*`,
   `src/components/documents/{DocumentCaptureEditor,DocumentHistoryRow,DocumentWorkbench,ManualKeyingWorkbench}.tsx`,
   `src/components/vendors/VendorCreditActionDialog.tsx`, `tests/e2e/upload-to-approval.spec.ts`,
   `frontend/package.json` (test list gained `src/lib/financialValues.test.ts`).
4. **Interface changes to preserve:**
   - `HandoffStore.read` still returns `PendingRecord[] | null`; an **empty-string** payload is now
     `null` too (untrusted), never `[]`.
   - `SafeApprovalStep` gained `decision_unreadable: boolean`; `SafeApprovalHistory` gained
     `malformedDecisions: number`. Renderers must not call a null decision "Pending" without it.
   - `summarizePurchaseOrderTotals` now returns `currency: string | null`, `unpricedRows`,
     `unknownCurrencyRows`, `matchedIncomplete`, `incomplete`; `currency` can be `null`.
   - `computePoMetrics` returns `amount: number | null`, `billed: number | null`,
     `remaining: number | null`, `receivedPct: number | null`, `receivedPriced: boolean`.
   - `SupplierProfileModel.currency` is `string | null`; new `canCreateCredit` + `manageBlockedReason`.
   - `supplier-procurement/ui.tsx` exports `moneyIn`, `currencyOrNull`, `readableAmount`.
5. **Financial safeguards requiring preservation** (do not "simplify" during the merge): every rule
   in §1.1, plus the pass 6/7 receipt replay gate, immutable persisted attempt body, quantity
   readback, tenant fencing after every await, and the credit over-application refusal.
6. **Exact regression commands:**
   ```bash
   cd /tmp/freepi2-batch3/frontend
   npx tsc --noEmit && npx eslint . && npm test
   rm -rf .next && npm run build
   for pid in $(ss -ltnp | grep ':3131' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
   (setsid nohup npx next start -H 127.0.0.1 -p 3131 > /tmp/server3131.log 2>&1 </dev/null &)
   PW_BASE_URL=http://127.0.0.1:3131 npx playwright test --trace=off --workers=1
   cd /tmp/freepi2-batch3
   bash visual-evidence/freepi2/batch3/successor-red-evidence.sh
   node visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs 3131
   node visual-evidence/freepi2/batch3/build-matrix.mjs
   ```
7. **`next start` traps** (unchanged): on a busy port it exits silently — check `ss -ltn`; a spec
   that statically imports a harness module breaks the lanes that dynamically import it (use
   `pathToFileURL`); headless Chromium has no PDF viewer, so the app's authorised-file fallback is
   what the preview frame shows.

---

## 4.1 Changed-file register (`58bc6ab..1524384`, application source + tests)

| Status | File |
| --- | --- |
| A | `frontend/src/lib/financialValues.ts` (new: `numberOrNull`, `currencyOrNull`) |
| A | `frontend/src/lib/financialValues.test.ts` (new, 5 cases) |
| M | `frontend/src/lib/approvalHistory.ts` (+ `decision_unreadable`, `malformedDecisions`) |
| M | `frontend/src/lib/approvalHistory.test.ts` (+3 cases) |
| M | `frontend/src/lib/batchHandoff.ts` (empty-string payload is corrupt) |
| M | `frontend/src/lib/batchHandoff.test.ts` (+2 cases) |
| M | `frontend/src/lib/purchaseOrderTotals.ts` (`currency: null`, `unpricedRows`, `unknownCurrencyRows`, `matchedIncomplete`, `incomplete`, `poCompletenessLabel`) |
| M | `frontend/src/lib/purchaseOrderTotals.test.ts` (+5 cases) |
| M | `frontend/src/app/dashboard/document/[id]/ap-processing/page.tsx` ("Decision not readable") |
| M | `frontend/src/app/dashboard/document/[id]/page.tsx` (currency prop no longer defaults to USD) |
| M | `frontend/src/components/documents/DocumentCaptureEditor.tsx` (outgoing line values `null`, never 0) |
| M | `frontend/src/components/documents/ManualKeyingWorkbench.tsx` (outgoing line values `null`; currency via `currencyForPayload`, never USD; currency required before commit) |
| M | `frontend/src/components/documents/DocumentHistoryRow.tsx` (unknown currency not USD) |
| M | `frontend/src/components/documents/DocumentWorkbench.tsx` (display fallback without `undefined`) |
| M | `frontend/src/components/supplier-procurement/ui.tsx` (`moneyIn`, `currencyOrNull`, `readableAmount`) |
| M | `frontend/src/components/supplier-procurement/PurchaseOrderHubPage.tsx` |
| M | `frontend/src/components/supplier-procurement/PurchaseOrderDetailPage.tsx` |
| M | `frontend/src/components/supplier-procurement/PurchaseOrderDetailViews.tsx` |
| M | `frontend/src/components/supplier-procurement/PurchaseOrderMobile.tsx` |
| M | `frontend/src/components/supplier-procurement/GoodsReceiptForm.tsx` |
| M | `frontend/src/components/supplier-procurement/GoodsReceiptsRegisterView.tsx` |
| M | `frontend/src/components/supplier-procurement/LinkedInvoicesCard.tsx` |
| M | `frontend/src/components/supplier-procurement/SupplierDirectoryPage.tsx` |
| M | `frontend/src/components/supplier-procurement/SupplierDirectoryModals.tsx` |
| M | `frontend/src/components/supplier-procurement/SupplierProfilePage.tsx` |
| M | `frontend/src/components/supplier-procurement/SupplierProfileSections.tsx` |
| M | `frontend/src/components/supplier-procurement/SupplierProfileMobile.tsx` |
| M | `frontend/src/components/supplier-procurement/BlockedVendorDirectory.tsx` |
| M | `frontend/src/components/supplier-procurement/VendorDrawers.tsx` |
| M | `frontend/src/components/vendors/VendorCreditActionDialog.tsx` |
| M | `frontend/tests/e2e/upload-to-approval.spec.ts` (unreadable decision assertions) |
| M | `frontend/package.json` (test list + `financialValues.test.ts`) |
| A | `visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs` |
| A | `visual-evidence/freepi2/batch3/capture-batch3-jobs.mjs` |
| A | `visual-evidence/freepi2/batch3/build-matrix.mjs` |
| A | `visual-evidence/freepi2/batch3/successor-red-evidence.sh` |
| A | `visual-evidence/freepi2/batch3/evidence/frames/*.png` (88 frames, tracked) + `evidence/manifest.json` |
| M | `visual-evidence/freepi2/batch3/{screen-matrix.md,README.md,BATCH3_HANDOFF.md}` · `registers/*` · `docs/product-audit/SHARED_FRONTEND_OWNERSHIP_REGISTER.md` · `CONTINUATION_CHECKPOINT.md` |

No backend file, no shared shell/token/provider/permission/API-client file changed.

## 5. Classification

| Category | Verdict |
| --- | --- |
| Dependency-ready implementation (assigned scope) | **PASS** — the five bounded corrections and every dependency-ready financial-correctness item are closed |
| Fixture-backed functionality | **PASS** — 214/214 browser cases on the production build |
| Frontend financial safeguards | **PASS** (browser-side; mounted backend atomicity remains **HOLD**, D1) |
| Structural design conformance | **BLOCKED** (D3) |
| Exact native pixel acceptance | **BLOCKED** (D2 — no owner-approved native PNG for any row) |
| Authenticated integration | **BLOCKED** (D5) |
| Mounted backend financial atomicity | **HOLD** (D1) |
| Independent acceptance | **NOT CLAIMED** — Kevin retains it |

FreePi 2's remaining customer-frontend responsibility after this successor is limited to
independently identified bounded corrections and integration support.
