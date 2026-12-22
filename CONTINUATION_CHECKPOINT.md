# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption. Update before every expensive command and at the end of every pass.

**Last updated:** Batch 2 pass 7 — the hand-off fence, the statement modal and the approval-history validator are closed; see `visual-evidence/freepi2/batch2/BATCH2_PASS7_HANDOFF.md`.

## Batch 2 — current work

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2` (clean) |
| Branch | `feat/batch2-supplier-procurement-docs` (base `8a01b14`) |
| Implementation SHA | pass 7 successor (see `BATCH2_PASS7_HANDOFF.md`) · pass 6 `f3f7ba9` / `a1f56ff` · pass 5 `90e9128` / `88147b2` |
| Canonical shell | rail 230 px, header 65 px, canonical 30/30 route frames, legacy 0 |
| Scope | 17 screens / 15 routes · 30 route + 17 interaction + **21 state** frames |
| Gates at pass 7 | tsc 0 · lint 0 errors/41 warnings · `node --test` **182/182** · build 0 · affected Playwright 77/77 + regression 50/50 · frames 5/5 · RED script |
| Gates at `90e9128` | tsc 0 · lint 0 errors/41 warnings · `node --test` 133/133 · build 0 · main Playwright **191/191** · Hermes **37/37** · robustness 55/55 (0 crashes) · mobile overflow 0 px/15 · a11y 30/30 |

**Pass 5 closed:**
1. **Receipt replay (Kevin, second round).** `evaluateReceiptReplay` takes only `{ attempt }`:
   no clock, no readback, no payload comparison. An unresolved attempt refuses every write on
   every surface (PO detail header action → "Check receipt status", banner, form footer, hub
   modal, mobile). Success requires a **readback of the complete receipt** (id + lines +
   quantities covering the submission); a header without lines stays unresolved. A second
   identity for the same order is refused (`conflict`). 13 adversarial cases assert outgoing
   POST counts (0/1), not wording.
2. **Source preview (Kevin).** The harness had no `/documents/{id}/file` branch and answered
   `[]`; the app handed any answer to an iframe. Now: a real synthetic invoice PDF in the
   harness (Apex / INV-2025-8841 / USD 18,450.00, uncompressed text) and one hook
   (`useDocumentPreview`) that decides by magic bytes and hands the viewer a blob it owns.
   JSON/HTML/empty → invalid; 401/403/410 → expired; failure → unavailable. Browsers without
   an inline PDF viewer are offered the authorised file instead of a blank frame.
3. Manual-keying on-surface action contrast fixed; held-state and preview frames captured.

**Still open (external):** D1 receipt atomicity (financial HOLD), D2 native PNGs, D3 structural
references, D4 MD-07, D5 staging, D6 FreePi 1 approval fixture, D7 per-attempt receipt status
read, D8 server-side document raster.

### Exact next executable action

```bash
cd /tmp/freepi2/frontend && npx tsc --noEmit && npm run lint && npm test
cd /tmp/freepi2/frontend && rm -rf .next && npm run build
for pid in $(ss -ltnp | grep ':3100' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
cd /tmp/freepi2/frontend && (setsid nohup npx next start -H 127.0.0.1 -p 3100 > /tmp/server3100.log 2>&1 </dev/null &)
cd /tmp/freepi2/frontend && PW_BASE_URL=http://127.0.0.1:3100 npx playwright test --trace=off --workers=1
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-states.mjs 3100 visual-evidence/freepi2/batch2/after-canonical-shell/states
```

**Traps paid for:** `next start` on a busy port exits silently — check `ss -ltn`. A spec that
statically imports `visual-evidence/.../fixtures.mjs` breaks every lane that dynamically imports
it ("exports is not defined in ES module scope"): use `pathToFileURL` like the other specs.
`addInitScript` runs on every navigation — a workspace-switch lane must seed once. Headless
Chromium has no PDF viewer, so the app's `navigator.pdfViewerEnabled` fallback is what a
screenshot shows.
