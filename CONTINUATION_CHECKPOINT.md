# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption. Update before every expensive command and at the end of every pass.

**Last updated:** Batch 2 pass 4 — unfair goods-receipt replay closed at the one gate both layouts share.

## Batch 2 — current work

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2` |
| Branch | `feat/batch2-supplier-procurement-docs` (base `8a01b14`) |
| Implementation SHA | **`0cec511`** at pass-3 close (source tip `b6070cf`); pass 4 uncommitted until verified |
| Owned scope | 17 screens / 15 routes, 30 route frames + 17 interaction frames |
| Gates at pass 3 | tsc 0 · lint 0 errors/41 warnings · `node --test` 123/123 · build 0 · main Playwright 162/162 · robustness 55/55 · mobile overflow 0px/15 · journey lane 6/6 |

**Pass 4 (this pass).**
- P0 fixed: `evaluateReceiptReplay` in `src/lib/goodsReceipts.ts` is the one gate both layouts
  use. An empty readback no longer authorises a replay: the attempt must also have settled
  (`RECEIPT_SETTLE_WINDOW_MS` = 60 s from dispatch), the readback must have succeeded, and the
  body must match the stored attempt. Replays re-send the stored payload verbatim.
- `assessCreatedReceipt`: a header without its lines (or without an id) is unresolved, not success.
- Late answers are fenced by a dispatch-time workspace snapshot; no cross-workspace writes.
- Storage refusal and missing workspace refuse dispatch *before* recording.
- `RecordGoodsReceiptModal` now resumes the stored attempt (the hub had a second-identity hole).
- 12 new unit tests; new lane `tests/e2e/po-receipt-replay.spec.ts` (8 cases) counts outgoing POSTs.

**Still open / next (ordered):**
1. Re-run gates + lanes at pass 4 and publish.
2. Approval identity (P0 §7) — fixture-vs-app contradiction on the combined capture.
3. AP handoff recovery verification (§8).
4. Document Intake / History malformed-response confirmation (§9).
5. State-frame capture pass: 2 of 16 frames (`goods-receipt-register-unreadable`) unconfirmed.

### Exact next executable action

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build
for pid in $(ss -ltnp | grep ':3100' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
cd /tmp/freepi2/frontend && (setsid nohup npx next start -H 127.0.0.1 -p 3100 > /tmp/server3100.log 2>&1 </dev/null &)
cd /tmp/freepi2/frontend && PW_BASE_URL=http://127.0.0.1:3100 npx playwright test --trace=off --workers=1
```

**Trap:** `next start` on a busy port exits silently; always check `ss -ltn | grep 3100`.
