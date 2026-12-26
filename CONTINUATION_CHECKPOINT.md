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

**Last updated:** Batch 1 correction round (FreePi 2, base `0b692f8`) — the reference manifest is corrected (all ten panels exist), the register family matches its measured panels and the mobile layer is in; see `visual-evidence/freepi2/batch1-procurement/BATCH1_CORRECTION_EVIDENCE.md` and `BATCH1_CORRECTION_HANDOFF.md`.

## Current work — Batch 1 correction (this worktree)

| Item | Value |
| --- | --- |
| Worktree | `/home/developer/invoiai-v3-freepi2` (branch `feat/v3-frontend-workflows`) |
| Base | `0b692f8` |
| Build | `zva852kHp6ChZ5t15RcVV` |
| Gates | tsc 0 · lint 0 err / 74 warn · `node --test` 421/421 · build exit 0 · 30 frames, 0 overflow, 0 clipped |
| Authority | `InvoiAI_V3_Premium_Screen_Review.pdf` sha256 `1feb7a49…e5046fb7`, 51 pages, two boards per page |

**Corrected:** the "five missing panels" record was wrong — PR-02 p23 lower, PR-04 p24 lower,
PR-06 p26 lower, PR-07D p27 lower, PR-09 p28 lower all exist, each with a desktop 1440×900 and
a mobile 390×844 frame. The 49-code manifest is retired.

**Fixed by measurement:** table collapse (`display:block` + flex wrap), head-band/row geometry,
pagination strip position, bottom-panel inset, filter control height, an invented `OPEN` column
heading, pagination meta, PR-01 `More filters`/star/`+` icon, PR-06 second action + `Sort`
filter (now `Currency / date`), PR-08 HOLD action and `(not cross-item total)` qualifier,
goods-receipt accepted units now unknown-not-zero.

**Blocked on FreePi 1 (shell):** mobile top chrome is ~22px taller than the approved mobile
panels (menu button + two-line workspace vs wordmark + workspace pill), so every mobile board
sits ~21px low; sidebar brand/workspace glyphs; PR-08 `?view=receipts` active nav.

**Open (FreePi 2):** mobile composition for PR-02/03/04/07/07D/09/10; create-form fixture values.

### Exact next executable action

```bash
cd /home/developer/invoiai-v3-freepi2/frontend
for pid in $(ss -ltnp | grep ':3181' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
npm run build && (setsid nohup npx next start -H 127.0.0.1 -p 3181 > /tmp/fp2-server.log 2>&1 </dev/null &)
cd /home/developer/invoiai-v3-freepi2
node visual-evidence/freepi2/batch1-procurement/capture.mjs 3181
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/score.py --all-viewports
node visual-evidence/freepi2/batch1-procurement/measure-dom.mjs 3181 PR-02
/tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/measure-panels.py PR-02
```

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
