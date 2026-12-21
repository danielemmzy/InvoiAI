# CONTINUATION — FreePi 1 Batch 1 (canonical shell + Work Queue redesign)

> **Batch 1 branch.** `feat/design-batch-1-canonical-shell`, worktree
> `/home/developer/invoiai-design-batch1`, based on combined candidate `d1d9b45`.
> Read `docs/product-audit/BATCH_1_DESIGN_AUTHORITY_REGISTER.md` and
> `docs/product-audit/BATCH_1_EVIDENCE.md` before touching anything here.
>
> State: **design authority BLOCKED** — Kevin's three redesign PDFs
> (`InvoiAI - Consistent Customer Desktop.pdf`, `InvoiAI - Desktop Navigation Side by
> Side.pdf`, `InvoiAI - Missing Screen Coverage.pdf`) live in a ChatGPT space that
> requires a session this environment does not have, and there is no owner-approved
> native PNG for the three desktop Work Queue frames. Inventing a replacement design is
> forbidden, so the shell and the Work Queue were **not** restyled.
>
> Delivered: baseline recovered (no descendants of `d1d9b45`), canonical shell/nav/token
> single-source-of-truth verified, Work Queue `?view=` / `?q=` written back to the URL,
> invoice search debounced 250 ms, full regression evidence (type-check 0, lint 0 errors,
> unit 124/124, `next build` 0, Playwright 138/138), measured LCP/CLS with two diagnosed
> CLS contributors.
>
> Next action when the authority arrives: build the reference manifest (route, state,
> viewport, DPR, PNG SHA-256, PDF revision and page) and run the exact frame-to-frame/
> pixel-to-pixel gate in §15.

---

# CONTINUATION — combined customer frontend (Batch V integration)

Permanent checkpoint for the combined candidate. Read this first, then continue. Keep it under ~150
lines and update it continuously, not only at the end.

## Identity

- Integration agent: FreePi 2, acting on the Lead Architect's Batch V assignment.
- Worktree `/tmp/freepi2-batch-v`, test branch `feat/stitch-frontend-integration-batch-v`.
- Predecessors pinned: FreePi 1 `4cb9bbb15d0a4ed60ca68354419fc0999ccc4bbb` (verified published tip) with
  its published successors `a668992` (per-family rail) and `9d3f76d` (checkpoint/register) adopted;
  FreePi 2 `d1b7d2625be4b5a189965c4b55e1f77aae2debc5`.
- Merge commit `9eecd61`; corrections commit `8fa8891`; this documentation commit is the candidate tip.
- Agent-level checkpoints remain authoritative for their own scopes: FreePi 1 —
  `/home/developer/invoiai-frontend-launch/CONTINUATION.md`; FreePi 2 —
  `visual-evidence/freepi2/CONTINUATION_CHECKPOINT.md`.
- Batch register: `docs/engineering/BATCH_V_INTEGRATION_REGISTER.md` (ownership reconciliation, legacy
  layout disposition, defect table, receipt table).

## State

| | |
| --- | --- |
| Combined candidate | this branch tip (see `git log -1`); merge `9eecd61` |
| Typecheck / lint / unit | `tsc` 0 · lint 0 errors / 43 warnings · `node --test` **121/121** |
| Production build | `next build` exit 0, 44 routes |
| Playwright main lane (prod build, `--trace=off`, single clean run at the candidate) | **137/137** |
| Hermes lane (`playwright.hermes.config.ts`, at the candidate) | **36/36** |
| Combined route gallery | `visual-evidence/freepi2/batch-v/` — 78 captures, `canonical_shell=true` and `legacy_shell=false` on all |
| FreePi 1 frame receipts | `docs/product-audit/visual-evidence/batch-v/{team-members-rbac,settings-account-desktop}` |

## What the combined application is

One shell (`StitchShell`), one host (`DashboardShell` in `app/dashboard/layout.tsx` +
`app/integrations/layout.tsx`), one navigation model, one sidebar/topbar/mobile chrome, one workspace
switcher, one token layer. FreePi 1's page families (Work Queue, Payments, Reports, Settings, Billing,
Integrations, Auth) render their own content with no shell wrapper; FreePi 2's families (suppliers,
purchase orders, goods receipts, intake, document workbench, AP exceptions/approvals/reconciliation)
are unchanged. Per-family rail widths (240/256/288) come from `src/lib/shellRail.ts`.

Legacy `components/layout/*` is deleted (its last consumer, settings organization advanced, now renders
directly). `globals.css` keeps the `.dash-*` content classes maintained pages are written against.

## Corrections that closed Kevin's findings

1. Recovery copy no longer claims "nothing was submitted" after a render failure; it points at the
   action's current status. Recovery resets cached reads only (`resetQueries`), preserving mutation
   identity, and issues no write.
2. AP hand-off distinguishes confirmed admission, queued extraction, confirmed non-admission, refusal
   and unknown/unavailable readback, from the `prepare` body and the AP status fields — a successful
   HTTP answer is never admission by itself. Only confirmed non-admission (or a documented refusal)
   unlocks a retry. Unresolved attempts keep document identity across reload in a workspace-scoped
   session marker and are reconciled read-only.
3. Workspace isolation is proven with 250 POs: A's second page is held, the workspace switches, the
   page is released, and B's records/total/permission state are the only ones present; per-request
   `X-Org-Id` proves the tenant rather than the mock.

## Open items (external, unchanged)

- **MV-01** authenticated signed-in journeys: no authorized nonproduction credentials/staging URL in
  this session. Journey A (upload → review → approve → terminal readback) and Journey B (PO hub →
  receipt → hub refresh) are not executed against live Campaign III APIs; every executed check is
  fixture-backed and labelled.
- **MD-01** mobile 03 correction reference; **MD-02/MD-03** alternate generations and PO hub structure
  (product decisions); **DEP-01..07** backend contract gaps (GRN listing, PO aggregate, currency
  conversion, worker controls, field confidence, previews/attachments, discrepancy flag).
- Independent acceptance belongs to Kevin and the Lead Architect.

## Next executable actions

1. Lead Architect / Kevin review of this candidate: the merge reconciliation table (§2 of the register)
   is the thing to check first, then the three corrections and their lanes.
2. When staging credentials land: run Journey A and Journey B against the combined candidate and
   publish the receipts as authenticated evidence (MV-01), keeping them separate from fixture evidence.
3. When MD-02/MD-03 are decided: re-measure only the affected frames.
4. FreePi 1 confirmation that no shared route needs anything from the deleted `components/layout/*` —
   already verified in this tree by import scan, `tsc`, build and the shell lanes.

## Reproduce

```bash
cd /tmp/freepi2-batch-v/frontend
npx tsc --noEmit && npm run lint && npm test
rm -rf .next && npm run build
setsid nohup npx next start -H 127.0.0.1 -p 3100 > /tmp/server.log 2>&1 < /dev/null &
PW_BASE_URL=http://127.0.0.1:3100 npx playwright test -c playwright.config.ts --trace=off --workers=1
npx playwright test -c playwright.hermes.config.ts --trace=off          # own dev server on 3234
node tests/visual/frame-compare.mjs team-members-rbac --base=http://127.0.0.1:3100 --batch=batch-v
cd /tmp/freepi2-batch-v && node /tmp/freepi2/visual-evidence/freepi2/batch-u/capture-routes.mjs 3100 visual-evidence/freepi2/batch-v batch-v
```

Traps already paid for: never run two Playwright runs at once in this worktree (they share
`test-results/.playwright-artifacts-*` and produce `ENOENT ... traces` failures that look like test
failures); start the production server with `setsid` so it survives the shell; a workspace-switch test
must seed `localStorage` once, or `addInitScript` resets the selection on the reload the switch performs.
