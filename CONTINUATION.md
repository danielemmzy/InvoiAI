# CONTINUATION — FreePi 1 (Batch 1 closeout + Batch 2)

Permanent checkpoint. Read this first, then continue. Keep it under ~150 lines.

## Identity

- Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
- Branch `feat/design-batch-1-canonical-shell`, remote `danielemmzy/InvoiAI`.
- Implementation SHA: **`13dd255`** (Batch 2 AP Overview + Workspace overview).
  Batch 1 corrections `b8f767e`; design commit `d21b2e8`,
  combined merge with FreePi 2 `92b99d7`, shell/nav print `faad6ddca91e` (stitch.css).
- Evidence publication is a separate commit on top so the evidence never changes the SHA
  it was captured from.

## Batch 1 — closed out at b8f767e

| Finding | Correction | Evidence |
|---|---|---|
| C1 four approvals → six buckets | `src/lib/approvalDueBuckets.ts`; one due-date bucket per approval, `is_urgent` is Urgency only | 8 unit tests + e2e "pending approvals split into mutually exclusive due-date buckets" |
| C2 Open payables chart | `payables_by_month` is monthly billed/paid, not a balance; chart retitled **Payables by month**, two series | recaptured `wq-invoices-desktop.png` |
| C3 mobile Overdue badge | icon `overdue` (not a ligature) → `error`, in the one shared status mapping | recaptured `wq-invoices-mobile.png` |
| C4 URL authority | `?view=` derived from the URL; lane changes push, `?q=` replaces after debounce, external `?q=` adopted | e2e "the URL stays authoritative across back, forward and external links" |
| C5 approvals CLS 0.120 | `.sk-wq-row` / `.sk-next-card` reserve the settled row height | CLS 0.035 / 0.041 / **0.099** / 0.069 |
| C6 screenshot provenance | manifest now records `b8f767e` for all 14 captures | `visual-evidence/batch-1/capture-manifest.json` |

Gates at `b8f767e`: type-check 0 · lint 0 errors / 44 warnings · unit **141/141** ·
`next build` 0 · Playwright **146/146**.

## Batch 2 — implementation in progress (13dd255)

Evidence: `docs/product-audit/visual-evidence/batch-2/BATCH_2_EVIDENCE.md`, 13 captures in
`batch-2/captures/` (0 px horizontal overflow on every frame).

Done at 13dd255:
- `/dashboard/ap` now hosts two views by URL state: bare route = Invoices register
  (p7, unchanged behaviour), `?view=overview` = AP Overview (p5). 3 new e2e tests.
- New shared `components/stitch/PageHeading.tsx` (eyebrow + Manrope 35px title).
- AP Overview: 4 KPIs, Payables-by-month chart, aging snapshot (61+ = 61_90 + 90_plus),
  needs-attention links.
- Workspace overview (`/dashboard`) replaced: canonical cards, authoritative counts,
  canonical unavailable state for the monthly intake chart (no contract).
- Legacy register moved to `components/stitch/ap/ApInvoiceRegister.tsx`.

Still to do, in order:
1. Eyebrow + Manrope heading pass on the Stitch-era AP/Payments/Reports pages
   (aging, payments, exceptions, insights, reconciliation, history, approvals).
2. Restyle the Invoices register's inner markup (still `dash-*` / lucide / `PageState`).
3. Remaining inventory entries: payments detail + instruction detail, reconciliation,
   report variants, approval dialogs — inspected, no page-level change yet.
4. No exact pixel receipts (native PNGs still missing); no authenticated verification.

## Verification commands

`npm run type-check`, `npm run lint`, `npm test`, `npm run build` in `frontend/`.
Browser lane: build, then kill the listening `next-server` pid (not the `npx` wrapper),
start one fresh server, then `PW_BASE_URL=http://127.0.0.1:3167 npx playwright test`.
Captures: `node tests/visual/capture-batch1.mjs http://127.0.0.1:3167`.
Performance: `node tests/visual/perf-work-queue.mjs http://127.0.0.1:3167`.

## Genuine blockers

- B1-NATIVE-01 — no owner-approved native PNG (1140×720 @2× desktop, 390×844 @2× mobile),
  so exact pixel acceptance is BLOCKED for every frame.
- B1-NAV-01 — Workspace analytics drawn in the design, not approved for implementation.
- B1-NAV-02 — mobile dock 5 (drawn, "MOBILE / UNCHANGED") vs 4 (Missing Screen Coverage p1);
  the five-item dock is kept pending the Product Owner decision.
- B1-DS-01 — two Stitch token definitions still coexist; the pilot declared its values once.
- B1-TEST-01 — no authorised non-production staging, so no authenticated verification.
- Receipt HOLD — FreePi 2's goods-receipt atomicity is unverified; FreePi 1 grants no
  combined financial integration acceptance while it stands.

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
