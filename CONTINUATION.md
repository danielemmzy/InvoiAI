# CONTINUATION — FreePi 1 (Batch 1 + Batch 2 final closure)

Permanent checkpoint. Keep under ~150 lines.

## Identity

- Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
- Branch `feat/design-batch-1-canonical-shell`, remote `danielemmzy/InvoiAI`.
- Implementation candidate: **`8e0fa5e3bd881605c968b3b7beb04b2ef90a2dc1`**
  (`assert expected workspace/role and record honest design references`) on top of
  `75ef540`, `ee9ebc4`, `c4084c2` (closure corrections), `52ed47a` (merge FreePi 2
  latest Batch 2 successor `0cec511`), `487332c`, `c25b59b` (merge `fb65171`).
- Evidence (captures, manifest, evidence/inventory/register docs) published separately on top.
- Previous accepted-producer checkpoint: `6e49634` / evidence `bb718e0` (preserved in git).
- FreePi 2 integration: latest source-stable successor **`0cec511`** merged at `52ed47a`;
  durable receipt attempts, `receiptAttemptStore.ts`, `useReceiptAttempt.ts`,
  `PoApprovedViews.tsx`, `apiShape.ts`, stateful upload-to-approval lane preserved.

## Completed in final closure (`8e0fa5e`)

- **Currency authority (P0):** new `src/lib/apDashboardData.ts`; summary and aging keep
  independent currencies; duplicate/missing/unknown/malformed aging buckets reject the
  snapshot; missing values never zero; genuine zero preserved; `payablesSeries` validates
  billed/paid rows. Tests: `apDashboardData.test.ts` + 10 browser cases in
  `tests/e2e/ap-currency-authority.spec.ts`.
- **Pending approval count (P0):** `pendingApprovalSummary` counts unique invoices,
  reports duplicate steps, returns unavailable on missing identity; used by Workspace
  overview and Insights.
- **Approval identity (P0):** harness fixture coherent (doc-1 / INV-1041 / Apex Logistics /
  USD 2,460 / step-1); AP processing has `approvalIdentityConflict` blocking foreign or
  conflicting supplier/invoice/amount/currency steps before mutation. Browser tests cover
  conflict (no request) and coherent confirmation. FreePi 2 owns page redesign.
- **B2-LEGACY-01 (P1, partial):** Approvals rebuilt on canonical Stitch composition; AP
  register mounted in canonical canvas/PageHeading/Stitch tabs/KPI grid/cards/canonical
  loading/error/empty states; Exceptions waiver opens with reason field/waive controls
  visible desktop + mobile; Reconciliation/Invoice history keep responsive structure +
  canonical heading. Remaining inner restyle: Exceptions/Reconciliation/AP register table.
- **Insights mobile / chart / Payments responsive (P1):** single-column wrapped summary,
  full month labels, wider axes/margins; Payments heading/actions stack <1280px and
  handoff buttons wrap instead of clipping.
- **Workspace affordances (P1):** Monthly usage/plan limits/upgrade link, Document activity,
  Approvals/Insights shortcuts, recent documents restored desktop + mobile; intake series
  remains contract-blocked.
- **Typography/fonts (P1):** probe proved Manrope 500/700 + DM Sans 400–700 loaded; harness
  now checks actual computed rendered families/weights/sizes; missingFonts = 0 across 38
  frames; mobile `.sk-headline-md` uses Manrope; legacy Stitch mobile uses DM Sans per refs.
- **Capture integrity (P1):** `tests/visual/capture-guards.mjs` (+ negative-control unit
  tests) asserts expected heading/fixture values/forbidden conflicts, workspace/role, clean
  tree, settled state, clipping, overflow, fonts; manifest binds candidate SHA, served
  BUILD_ID, fixture clock, viewport/DPR/browser/locale/timezone/theme, digest, reference.
- **Inventory reconciliation:** p20/p21 not claimed equivalent to Batches/History tabs
  (`B2-INST-01` blocked); p19/p23 inline interactions; p24 BLOCKED.

## Receipts at `8e0fa5e`

- `npm run type-check`: 0 errors
- `npm run lint`: 0 errors / 44 warnings
- `npm test`: **173/173**
- `npm run build`: exit 0 (`BUILD_ID ufpDaCa5J2Aj6yneJHGwc`)
- `capture-batch2.mjs`: **38/38** published (19 desktop + 19 mobile), 0 overflow, 0 clipping,
  0 missing fonts, expected fixture values + workspace asserted, clean tree
- Playwright main lane: **175/175 passed** (10.3 min) at production build of `8e0fa5e`
  (`/tmp/pw-main-final3.log`)
- Separate Hermes lane (`playwright.hermes.config.ts`): **35/36 passed** in cold-dev run;
  one 120s cold-compile timeout (`hermes-capture.spec.ts` Upload 1 document), isolated
  retry **1/1 passed** (`/tmp/pw-hermes-final.log`, `/tmp/pw-hermes-retry.log`).
- Targeted closure lane: 74/74 passed (AP route views, shell consistency, currency/identity,
  mobile shell, reconciliation)

## Remaining blockers / dependencies

1. **B2-LEGACY-01 (CORRECTION REQUIRED):** finish inner page-specific restyle for Exceptions,
   Reconciliation and AP register table; AP processing coordination with FreePi 2.
2. **B2-APPR-01 (BLOCKED):** p24 approval-already-changed needs version/ETag/conflict contract.
3. **B2-INST-01 (BLOCKED):** p20 global payment instruction list and p21 instruction detail
   route/contract absent; Product Owner/backend decision needed.
4. **B1-NATIVE-01 (BLOCKED):** native PNGs required for exact pixel acceptance (0/38).
5. **B1-TEST-01 (BLOCKED):** authorised non-production staging unavailable.
6. **B2-CONTRACT-01 (BLOCKED):** monthly intake aggregate absent.
7. **Receipt HOLD:** FreePi 2/backend owner must fix GoodsReceiptForm replay paths and prove
   atomic mounted receipt contract; financial HOLD preserved.
8. **B1-NAV-01/02, B1-DS-01:** product/design decisions pending.
9. Independent acceptance belongs to Kevin-Developer / Lead Architect.

## Exact next executable action

Record the completed main + Hermes receipts in `BATCH_2_EVIDENCE.md`/this file, commit the
evidence publication, push `feat/design-batch-1-canonical-shell`, and deliver the final
handoff. Next implementation task if reopened: B2-LEGACY-01 inner restyle of Exceptions,
Reconciliation and AP register table against the recovered approved references.
