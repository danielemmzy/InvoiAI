# FreePi 2 — continuation checkpoint

**Purpose:** recover exact implementation state after a context interruption. Update before every expensive command and at the end of every pass.

**Last updated:** Batch 2 pass 4 — Kevin's three financial-safety findings closed, a11y receipt added, all galleries rebound to `5ecebcb`, handoff published.

## Batch 2 — current work

| Item | Value |
| --- | --- |
| Worktree | `/tmp/freepi2` |
| Branch | `feat/batch2-supplier-procurement-docs` (base `8a01b14`) |
| Implementation SHA | **`5ecebcb`** (pass 4 source; evidence `674258e`; handoff repo `7a51939`) |
| Canonical shell | rail 230 px, header 65 px, canonical 30/30 route frames, legacy 0 |
| Owned scope | 17 screens / 15 routes · 30 route frames · 17 interaction frames · 15 state frames · 1 composition gap (MD-07) |
| Gates at `5ecebcb` | tsc 0 · lint 0 errors/41 warnings · `node --test` 132/132 · build 0 · Playwright **176/176** · robustness 55/55 (0 crashes) · mobile overflow 0px/15 |

**Pass 4 closed (all P0s in my scope):**
1. **Unsafe receipt replay** — `evaluateReceiptReplay` is the one gate both layouts use: settle
   window (60 s from dispatch) + authoritative absent readback + identical stored payload. Replays
   send the stored body verbatim; a header without lines is unresolved; late answers are fenced by
   a dispatch-time workspace snapshot; storage refusal refuses dispatch. The hub modal resumes the
   stored attempt. → `tests/e2e/po-receipt-replay.spec.ts` (8) + 12 unit tests.
2. **Approval identity** — `src/lib/approvalBinding.ts` binds every queue step to the document on
   screen (id mandatory; number/currency/amount±1¢/supplier as corroboration). Unbound steps are
   blocked, cannot be decided or claimed, and the mutation re-checks. → `approval-identity.spec.ts`
   (5) + 7 unit tests.
3. **AP hand-off** — both batch surfaces record the attempt identity in the workspace marker
   *before* the first prepare leaves. → new hold-the-request case in
   `hermes-batch-diagnostics.spec.ts` (17/17).
4. **Goods-receipt register false zero** — a failed receipt read is now unreadable (unknown
   figures + Retry), partial reads are labelled partial. This closed the last two unconfirmed state
   frames (15/15 confirmed).

**Pass 4 also closed:** register false zero; two unnamed file inputs (a11y 30/30 clean);
62 frames rebound to `5ecebcb`; `BATCH2_PASS4_HANDOFF.md` published (disposition register,
inventory, regression receipts, 12 evidence categories, verdicts, FreePi 1 instructions, D1–D6).

**Still open / next (ordered):**
1. Kevin / Lead Architect independent review at `5ecebcb`.
2. FreePi 1 combined integration (instructions in `BATCH2_PASS4_HANDOFF.md` §9).
3. FreePi 1 coordination (D6): approval **fixture** identity (their combined capture harness produced the
   INV-1072 confirmation), shared font/capture harness, source-stable shell revision.
4. Genuine blockers unchanged: goods-receipt financial HOLD (backend atomic contract), MD-07 narrow
   credit creation, no approved native PNG (exact pixel acceptance BLOCKED), no authenticated
   staging (MV-01).

### Exact next executable action

```bash
cd /tmp/freepi2 && git add -A && git commit -m "docs(batch2): pass 4 evidence at 1483fa7" && git push origin feat/batch2-supplier-procurement-docs
# then recapture only if source changes:
cd /tmp/freepi2/frontend && rm -rf .next && npm run build
for pid in $(ss -ltnp | grep ':3100' | grep -o 'pid=[0-9]*' | cut -d= -f2); do kill -9 $pid; done
cd /tmp/freepi2/frontend && (setsid nohup npx next start -H 127.0.0.1 -p 3100 > /tmp/server3100.log 2>&1 </dev/null &)
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-owned.mjs 3100 visual-evidence/freepi2/batch2/after-canonical-shell batch2
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-dialogs.mjs 3100 visual-evidence/freepi2/batch2/after-canonical-shell/dialogs
cd /tmp/freepi2 && node visual-evidence/freepi2/batch2/capture-states.mjs 3100 visual-evidence/freepi2/batch2/after-canonical-shell/states
```

**Traps paid for:** `next start` on a busy port exits silently (EADDRINUSE only in the log) and the
old server keeps serving a `.next` that `rm -rf` deleted. `addInitScript` runs on every navigation,
so a workspace-switch lane must seed once (sessionStorage guard) or the reload restores workspace A.
A follow-up click on a button that has become a spinner eats the whole actionability timeout —
give repeat-click probes `timeout: 1_000`.
