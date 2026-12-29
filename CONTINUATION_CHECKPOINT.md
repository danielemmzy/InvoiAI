# FreePi 2 — continuation checkpoint

**Latest — Batch 1 mobile closure (SHA `0cd0985`, build `EKDSCHcGPButvGS2lFMHr`).**
FreePi 1's corrected canonical bundle is consumed (no shell fork). Mobile
compositions for PR-02/03/04/07/07D/09/10 are in; PR-03/07D desktop regressions
corrected; controls re-assert 46px; `acceptedUnits()` mixed-unit safeguard added.
Gates: tsc 0 · lint 0 err/74 warn · `npm test` 425/425 · build 0 · 30 frames, 0
overflow, 0 clipped · `procurement-mobile-composition.spec.ts` 19/19.
Evidence: `visual-evidence/freepi2/batch1-procurement/BATCH1_MOBILE_CLOSURE_EVIDENCE.md`.
Handoff: `/home/developer/invoiai-v3-handoff/contracts/freepi2-batch1-mobile-closure-20261226/HANDOFF_TO_FREEPI1.md`.
Still open: shell h1 125 vs panel 127 (FreePi 1), `?view=receipts` breadcrumb
(FreePi 1 nav model), stale `po-receipt-integrity.spec.ts` labels.


**Purpose:** recover exact implementation state after a context interruption. Update before every expensive command and at the end of every pass.

**Last updated:** Final Closure Protocol — residual currency, money-formatting, AP-processing preview and subledger-evidence findings closed; evidence re-bound to the final build. See `visual-evidence/freepi2/batch3/BATCH3_SUCCESSOR_HANDOFF.md`.

## Current work — Batch 3 successor

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2-batch3` |
| Branch | `feat/batch3-procurement-docs-freepi2` (base `5634128`, predecessor `58bc6ab`) |
| Implementation SHA (app source) | **`779b107f804ebee1ac5c9e6e3654101a4dda85b0`** (Final Closure Protocol corrections) |
| Implementation SHA (evidence-bound) | **`88cb6eb4e0dfbdc420373bece02b7ed9baf7c9c1`** (evidence runners only; manifest names it) |
| Published remote SHA | `1ae654380ae79c51ab88aef3a2e7a2669a3c44f9` (evidence + matrix + handoff) |
| Production build | `BUILD_ID Svas7Bpl-PNw3tXnQDqi5` — proven served (static manifest 200 + id in rendered HTML) |
| Canonical shell | FreePi 1 `8a01b14` — untouched; no shell/token/provider/permission/API-client change |
| Gates | tsc 0 · lint 0 errors / 41 warnings · `node --test` **211/211** · build 0 · Playwright main lane **219 cases** (at `779b107`, build `Svas7Bpl-PNw3tXnQDqi5`; one full pass 218/219 with `hermes-batch-diagnostics:330` passing 18/18 in isolation) |
| Evidence | `visual-evidence/freepi2/batch3/evidence/` (tracked frames + `manifest.json`), `screen-matrix.md` (rebuilt by `build-matrix.mjs`) |

**Financial gate closed (RED at `58bc6ab`, GREEN at `1524384`):**
1. Unknown currency never USD — `src/lib/financialValues.ts` (`currencyOrNull`, `numberOrNull`), `moneyIn` in `supplier-procurement/ui.tsx`; PO hub/detail, supplier directory/profile/blocked drawer, credit dialogs, goods receipt, document history rows, capture editor.
2. Missing/malformed amounts never zero — `purchaseOrderTotals` counts `unpricedRows` / `unknownCurrencyRows`, marks `incomplete`; `computePoMetrics` returns nulls; outgoing `lines` payloads use `numberOrNull`.
3. Valid zero stays zero.
4. Different currencies stay separated; incomplete totals are named (`poCompletenessLabel`).
5. A malformed approval decision is **"Decision not readable"**, never "Pending" (`decision_unreadable`, `malformedDecisions`).
6. An empty-string stored marker payload is corrupt → `null` → zero prepares, payload untouched (`parseRecords`).

**Still open (external only):** D1 receipt atomicity (financial HOLD), D2 native PNGs, D3 structural references, D4 MD-07 narrow credit creation, D5 staging, D6 approval fixture, D7 per-attempt receipt status read, D8 server-side document raster, D9 vendor statement mounted verification; design gaps G1–G5.

### Exact next executable action

```bash
cd /tmp/freepi2-batch3/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2-batch3/frontend && rm -rf .next && npm run build
for pid in $(ss -ltnp | grep ':3131' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
cd /tmp/freepi2-batch3/frontend && (setsid nohup npx next start -H 127.0.0.1 -p 3131 > /tmp/server3131.log 2>&1 </dev/null &)
cd /tmp/freepi2-batch3/frontend && PW_BASE_URL=http://127.0.0.1:3131 npx playwright test --trace=off --workers=1
cd /tmp/freepi2-batch3 && node visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs 3131
cd /tmp/freepi2-batch3 && node visual-evidence/freepi2/batch3/build-matrix.mjs
```

**Traps paid for:** `next start` on a busy port exits silently — check `ss -ltn`. A loader with
`waitUntil: "networkidle"` waits out a harness hang (15 s) and photographs the wrong state — use
`domcontentloaded` for loading frames. `innerText` includes off-screen text, so a mobile frame can
assert a state the viewport does not show — scroll the asserted region into view first. The
receipt form pre-fills remaining quantities, so the "validation error" case is an over-receipt.
Headless Chromium has no PDF viewer; the app's authorised-file fallback is what a preview frame shows.


## Batch 2 (historical, closed at `5634128`)

See `visual-evidence/freepi2/batch2/BATCH2_PASS7_HANDOFF.md`. Do not re-derive it.
