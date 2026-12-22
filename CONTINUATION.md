# CONTINUATION — FreePi 1 (Batch 1 closeout + Batch 2)

Permanent checkpoint. Read this first, then continue. Keep it under ~150 lines.

## Identity

- Agent: FreePi 1. Worktree `/home/developer/invoiai-design-batch1`.
- Branch `feat/design-batch-1-canonical-shell`, remote `danielemmzy/InvoiAI`.
- Implementation candidate: **`6e496345d9f9b6a3312c99fb5b675fbf2fd34e1d`** (lint mount-gate
  fix) on top of `c25b59b` (merge of FreePi 2's published Batch 2 successor `fb65171`)
  and `7f199ac` (recovered + completed Batch 2 corrections). Local branch is ahead of
  `origin/feat/design-batch-1-canonical-shell` (which is still at `8a01b14`).
- Evidence (captures, manifest, `BATCH_2_EVIDENCE.md`, inventory/register updates) is
  published in a separate commit on top so the evidence never changes the SHA it was
  captured from. Captures bind to `6e49634` with `implementationTreeDirty:false`.
- Batch 1 corrections `b8f767e`; design commit `d21b2e8`; merge with FreePi 2 `92b99d7`.

## Batch 1 — closed out at b8f767e (unchanged)

C1 due-date buckets, C2 Payables-by-month chart, C3 mobile Overdue badge, C4 URL
authority, C5 approvals CLS, C6 capture provenance. Gates at `b8f767e`: type-check 0,
lint 0 errors/44 warnings, unit 141/141, build 0, Playwright 146/146.

## Batch 2 — completed continuation candidate (`6e49634`)

Evidence: `docs/product-audit/visual-evidence/batch-2/BATCH_2_EVIDENCE.md`,
`BATCH_2_INVENTORY.md`, `captures/capture-manifest.json` — **38 captures (19 desktop +
19 mobile)**, all preconditions passed, 0 px overflow, DPR 2, en-GB/Europe/London/light/
reduced motion, deterministic synthetic fixtures, production build of `6e49634`.

Recovered + completed:
- Mobile AP Overview and Workspace overview compositions (blank-mobile defects fixed).
- Mobile Aging financial overflow; Payments header wrap; Insights four-column overflow.
- AP register URL `status` authority: `/dashboard/ap?view=invoices&status=overdue`
  applies the overdue filter (new e2e asserts control value + request query).
- Shared `money.ts` (`countLabel`, no guessed USD) across AP/Payments/Reports;
  `response-validation.ts` shape guards so malformed/partial payloads fail instead of
  becoming empty results or zeros; FreePi 2 `apiShape.ts` merged alongside.
- Insights summary/array guards (no `toLocaleString` crash), pending-approval totals per
  currency, AP Overview/Workspace overview reject malformed/partial aging/series data,
  Aging requires all five buckets before rendering balances, missing buckets show `—`.
- PageHeading pass on Payments, Payment exceptions, Aging, Insights, Approvals,
  Exceptions, Reconciliation, Invoice history, AP register; mobile PageHeading 24px.
- Mount-gated clocks in Aging/Reconciliation (fixed React #418 hydration mismatch).
- Capture harness asserts heading, non-blank content, no error boundary/denied/loading
  and zero overflow before writing a frame.
- FreePi 2 handoff merged at `c25b59b`: `receiptAttemptStore.ts`, `useReceiptAttempt.ts`,
  `PoApprovedViews.tsx`, durable receipt attempts, stable request identity, persistence-
  failure dispatch refusal, shared `apiShape` guards, responsive PO parity preserved.

Gates at `6e49634`: type-check 0 · lint 0 errors / 40 warnings · unit **154/154** ·
`next build` 0 · captures **38/38**, 0 overflow · Playwright main lane **153/153**
passed (7.8 min) at `PW_BASE_URL=http://127.0.0.1:3167` against the production build of
`6e49634` (includes the Hermes history/diagnostics specs; no separate dev Hermes lane run).

### Remaining work / blockers

1. **B2-LEGACY-01 (CORRECTION REQUIRED)** — full page-specific Stitch inner restyle is not
   done for the AP register inner markup, Exceptions, Approvals, Reconciliation, Invoice
   history filter/table, and AP processing; PageHeading/tokens are applied and all existing
   functional tables/filters/totals/actions are preserved.
2. **B2-APPR-01 (BLOCKED / NOT IMPLEMENTED)** — p24 "Approval already changed" needs an
   invoice version/ETag or conflict contract; no faithful state can be built without it.
3. **B1-NATIVE-01 (BLOCKED)** — no owner-approved native PNGs (1140×720 @2×, 390×844 @2×);
   exact pixel acceptance is blocked for every frame. Captures are structural conformance.
4. **B1-TEST-01 (BLOCKED)** — no authorised non-production staging, so authenticated
   journeys are not verified. All executed browser checks are fixture-backed.
5. **B2-CONTRACT-01 (BLOCKED)** — no monthly document-intake series in the contract; the
   Workspace overview card names what is missing.
6. **B1-NAV-01 / B1-NAV-02 / B1-DS-01** — Workspace analytics destination, mobile dock
   count, duplicated token layers: product/design decisions outstanding.
7. **Receipt HOLD** — FreePi 2 goods-receipt atomicity (mounted backend route) unverified;
   financial HOLD preserved; backend owner/Lead Architect must establish atomic creation,
   rollback, idempotency, duplicate protection and complete readback.
8. **Independent acceptance** — Kevin-Developer / Lead Architect only; not claimed.

## Verification / continuation commands

`npm run type-check`, `npm run lint`, `npm test`, `npm run build` in `frontend/`.
Build the exact candidate, start one fresh server on 3167 (`next start -p 3167`), then:
`PW_BASE_URL=http://127.0.0.1:3167 npx playwright test`.
Captures: `node tests/visual/capture-batch2.mjs http://127.0.0.1:3167`.
Note: `output: standalone` — remove `.next` and rebuild before recapturing; kill the
`next-server` listening on 3167 (not the `npx` wrapper) to restart.

## Exact next executable action

Push the evidence commit (and the 9 local commits) to
`origin/feat/design-batch-1-canonical-shell` once the full Playwright receipt is recorded,
then hand the branch + SHA to Kevin-Developer for independent acceptance. If asked to
continue implementation, the next unblocked task is **B2-LEGACY-01** (start with the
Invoices register inner markup, preserving all existing filters/actions).
