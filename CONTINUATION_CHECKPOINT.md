# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption. Update before every expensive command and at the end of every pass.

**Last updated:** Batch 3 successor — the financial-correctness gate is closed and the evidence set is bound to the build; see `visual-evidence/freepi2/batch3/BATCH3_SUCCESSOR_HANDOFF.md`.

## Current work — Batch 3 successor

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2-batch3` |
| Branch | `feat/batch3-procurement-docs-freepi2` (base `5634128`, predecessor `58bc6ab`) |
| Implementation SHA | **`ef45d1d44b2768ae11db1db7cbf71e790a44704f`** (financial corrections + manual-keying currency rule; evidence bound to it) |
| Published remote SHA | `1ae654380ae79c51ab88aef3a2e7a2669a3c44f9` (evidence + matrix + handoff) |
| Production build | `BUILD_ID JAQ7AFR93fBEnOh93tqj8` — proven served (static manifest 200 + id in rendered HTML) |
| Canonical shell | FreePi 1 `8a01b14` — untouched; no shell/token/provider/permission/API-client change |
| Gates | tsc 0 · lint 0 errors / 41 warnings · `node --test` **208/208** · build 0 · Playwright main lane **214/214** (at `ef45d1d4`, build `JAQ7AFR93fBEnOh93tqj8`) |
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
