# Batch 2 — implementation checkpoint and evidence

Implementation candidate: **`6e496345d9f9b6a3312c99fb5b675fbf2fd34e1d`**
(`fix(lint): mount-gate client clock updates in Aging and Reconciliation`) on
`feat/design-batch-1-canonical-shell`, worktree `/home/developer/invoiai-design-batch1`.
Evidence is published in a separate commit so the evidence SHA never changes the
implementation SHA the captures came from.

This closes the interrupted Batch 2 session at `8a01b14` / `13dd255`, recovers its
uncommitted corrections, completes the heading and financial-correctness pass, integrates
FreePi 2's published Batch 2 successor (`fb65171`), and publishes 19 desktop + 19 mobile
compositions captured from the production build of this exact SHA.

Batch 1 corrections (`b8f767e`) and the canonical shell are preserved unchanged.

## 1. What shipped / recovered

### Recovered from the interrupted session (`8a01b14` dirty tree)

- **Mobile AP Overview and Workspace overview compositions** — the blank mobile screens
  now render their own content (KPIs, chart, aging snapshot, needs-attention links,
  recent documents) instead of the desktop-only markup.
- **Mobile financial overflow fix** — Aging mobile amounts wrap inside their cards, one
  financial figure per row; no hidden overflow at 390 px.
- **Payments header wrap fix** — title/action split only at `xl`, so the heading no longer
  squeezes to two characters at 1024–1280 px.
- **Insights summary overflow fix** — four money columns become two until `xl`.
- **URL authority for the overdue deep link** — `ApInvoiceRegister` derives `status` from
  `?status=`; `/dashboard/ap?view=invoices&status=overdue` now applies the overdue filter
  instead of showing "All statuses". New e2e test asserts both the control value and the
  query string sent to `/ap/dashboard/invoices`.
- **Capture preconditions** — every Batch 2 capture asserts the visible page heading,
  non-blank content, no error boundary/denied/loading frame and zero horizontal overflow.

### Completed in this session

- **One money/count formatter** (`src/lib/money.ts`): `countLabel` never turns a missing
  count into `0`; an unreported currency is labelled `currency not reported`, never
  guessed as USD. `InsightsStitch`, `AgingStitch`, `APOverviewStitch`, Workspace overview,
  Approvals, Reconciliation and Invoice history use the shared formatter.
- **Response-shape guards** (`src/lib/response-validation.ts`, unit-tested): a malformed
  200 answer (wrong type, envelope where a list is required, list of nulls) is a read
  failure, not a successful empty result or a zero balance. Applied to Insights, Aging,
  AP Overview, Workspace overview, Approvals and Invoice history; FreePi 2's
  `src/lib/apiShape.ts` guards are merged alongside for its surfaces.
- **Insights / Aging / AP Overview correctness**:
  - no `x.toLocaleString()` crash on a sparse summary — counts go through `countLabel`;
  - missing or partial aging buckets render `—`, never `$0.00`; incomplete bucket sets
    produce an explicit error state instead of a fabricated total;
  - Insights pending-approval value is shown per currency (`formatCurrencyTotals`), never
    summed across currencies; top vendors keep their own currency;
  - `payables_by_month` points with invalid/missing billed or paid values are dropped
    rather than plotted as zero bars.
- **PageHeading pass** (eyebrow + Manrope display title via the canonical
  `components/stitch/PageHeading.tsx`) on Payments, Payment exceptions, Aging, Insights,
  Approvals, Exceptions, Reconciliation, Invoice history and the AP register. Mobile
  PageHeading uses the 24px mobile title token rather than 35px.
- **Hydration-safe clocks** — the "As of" date in Aging and the freshness/observed clock in
  Reconciliation are mount-gated, removing the React #418 hydration mismatch observed in
  capture.
- **FreePi 2 Batch 2 successor integrated** — `origin/feat/batch2-supplier-procurement-docs`
  at `fb65171` merged at `c25b59b`; verified present: `receiptAttemptStore.ts`,
  `useReceiptAttempt.ts`, `PoApprovedViews.tsx`, durable receipt-attempt persistence,
  stable `external_id`/request identity, persistence-failure dispatch refusal, shared
  `apiShape` guards and PO desktop/mobile parity. Both agents' unit tests remain in the
  one maintained suite.
- **38-frame capture harness** (`tests/visual/capture-batch2.mjs`): deterministic BFF
  fixtures, fixed locale/timezone/light/reduced-motion, DPR 2, SHA-256 per PNG, 0 px
  overflow assertion per frame.

## 2. Screenshots — 19 desktop + 19 mobile compositions

`docs/product-audit/visual-evidence/batch-2/captures/` — **38 frames**, captured from the
production build of `6e49634`, DPR 2, locale `en-GB`, timezone `Europe/London`, theme
light, reduced motion, deterministic synthetic fixtures, fonts awaited.
Machine-readable manifest: `capture-manifest.json` (`candidateSha`,
`implementationTreeDirty: false`, route, heading, uiState, designReference, viewport,
DPR, fonts, overflow, SHA-256).

| # | Desktop + Mobile slug | Route / state | Approved reference |
|---|---|---|---|
| 1 | `ap-overview-{desktop,mobile}` | `/dashboard/ap?view=overview` | Consistent Customer Desktop p5 |
| 2 | `ap-invoices-{desktop,mobile}` | `/dashboard/ap?view=invoices` | p7 |
| 2b | `ap-invoices-overdue-{desktop,mobile}` | `?view=invoices&status=overdue` | p7 overdue deep link |
| 3 | `approvals-{desktop,mobile}` | `/dashboard/approvals` | p8 |
| 4 | `ap-exceptions-{desktop,mobile}` | `/dashboard/ap/exceptions` | p9 |
| 5 | `ap-exceptions-waiver-{desktop,mobile}` | Exceptions, resolve/waive disclosure open | p11 / p23 |
| 6 | `ap-aging-{desktop,mobile}` | `/dashboard/ap/aging` | p10 |
| 7 | `ap-payments-{desktop,mobile}` | `/dashboard/ap/payments` | p12 |
| 8 | `ap-payment-exceptions-{desktop,mobile}` | `/dashboard/ap/payments/exceptions` | p13 |
| 9 | `ap-payments-confirm-{desktop,mobile}` | Payments, manual-status confirmation dialog | p14 |
| 10 | `ap-payments-handoff-{desktop,mobile}` | Payments, recorded status handoff view | p14 |
| 11 | `ap-payments-batches-{desktop,mobile}` | Payments, Generated Payment Batches tab | p20 |
| 12 | `ap-payments-history-{desktop,mobile}` | Payments, Remittance History & Audit tab | p21 |
| 13 | `ap-reconciliation-{desktop,mobile}` | `/dashboard/ap/reconciliation` | p15 |
| 14 | `ap-insights-{desktop,mobile}` | `/dashboard/insights` | p16 |
| 15 | `workspace-overview-{desktop,mobile}` | `/dashboard` | p17 |
| 16 | `invoice-history-{desktop,mobile}` | `/dashboard/history` | p18 |
| 17 | `ap-processing-{desktop,mobile}` | `/dashboard/document/doc-1/ap-processing` | p22 |
| 18 | `ap-processing-approval-{desktop,mobile}` | AP processing, approval confirmation open | p19 |

Every frame: visible expected heading, non-blank main region, no error boundary / denied /
unexpected loading, loaded fonts, 0 px horizontal overflow. The previous "failed captures"
(Exceptions, Insights, Payments) now show populated normal states — the old fixtures
answered list endpoints with object envelopes or `{}` and captured the route error boundary.

### Inventory reconciliation

- `p9` (Exceptions) and `p11` (AP exceptions) share the single implemented
  `/dashboard/ap/exceptions` composition; the waiver disclosure is captured separately.
- `p14` Record bank handoff is captured in both its confirmation and recorded-handoff
  views; `p20`/`p21` are the Batches and Remittance History tabs of `/dashboard/ap/payments`.
- `p19` Confirm approval is the existing inline confirmation group in AP processing (not a
  modal); `p23` Confirm exception waiver is the existing inline disclosure (not a modal).
- `p24` Approval already changed has no version/ETag contract in the current API and no
  distinct implemented state; recorded as remaining (`B2-APPR-01`).

## 3. Gate receipts at `6e49634`

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors / 40 warnings |
| `npm test` | **154/154** including `response-validation`, `money`, `paymentCurrency`, `receiptAttemptStore` |
| `npm run build` | exit 0 |
| `capture-batch2.mjs` | **38/38 frames**, all preconditions passed, 0 overflow |
| Playwright main lane | **153/153** passed (7.8 min) against the production build of `6e49634` on `127.0.0.1:3167`; includes the Hermes history/diagnostics specs and all shell/AP/Payments/reporting lanes |
| Authenticated staging verification | **BLOCKED** — no authorised non-production staging |

## 4. Financial and security safeguards

- No figure is hardcoded from a design; every figure reads the authoritative contract.
- Nothing is summed across currencies: totals are grouped by currency or shown in the
  service-reported reporting currency; an unreported currency is labelled, never guessed.
- A malformed or partial payload fails the read; it never becomes an empty list, a zero
  balance or a successful operation.
- Reconciliation remains read-only; no resolve/retry/execute controls were added.
- Payment execution stays disabled and customer-reported status cannot mark a bill paid;
  manual status mutations keep their confirmation, permission and audit behaviour.
- `receiptAttemptStore.ts`, `useReceiptAttempt.ts`, `PoApprovedViews.tsx`, durable
  receipt-attempt persistence, stable request identity and persistence-failure dispatch
  refusal are preserved from FreePi 2. The **goods-receipt financial HOLD remains** until
  backend ownership independently establishes atomic creation, rollback, idempotency,
  concurrent duplicate protection and authoritative readback.
- No new mutation path, API client, permission bypass or production change.

## 5. Remaining defects and dependencies

| Id | Item | Status / smallest action |
|---|---|---|
| B1-NATIVE-01 | Owner-approved native PNGs for exact pixel acceptance | **BLOCKED** — Product Owner exports 1140×720 @2× desktop and 390×844 @2× mobile per frame; captures are structural conformance only |
| B2-APPR-01 | p24 "Approval already changed" version-conflict state | **BLOCKED / NOT IMPLEMENTED** — no invoice version/ETag contract; backend must expose a version or conflict body before a faithful state can be built |
| B2-LEGACY-01 | Invoices register inner markup, Exceptions, Approvals, Reconciliation, Invoice history filters/table and AP processing still use pre-Stitch CSS/lucide layers (heading + tokens corrected) | **CORRECTION REQUIRED** — full page-specific Stitch restyle not completed in this batch; functional tables, filters, totals and actions preserved |
| B2-CONTRACT-01 | Monthly document-intake series for Workspace overview | **BLOCKED** — no contract; card names what is missing |
| B1-TEST-01 | Authenticated integration journeys | **BLOCKED** — authorised non-production staging/credentials |
| B1-NAV-01 / B1-NAV-02 / B1-DS-01 | Workspace analytics destination, 4-vs-5 mobile dock, duplicated token layers | Unchanged blocking product/design decisions |
| Receipt HOLD | Goods-receipt atomicity (mounted backend route) | Preserved financial HOLD; Lead Architect / backend owner action |
| Independent acceptance | Kevin-Developer / Lead Architect | Not claimed; producer verification only |

## 6. Twelve evidence categories

1. **Skills read/applied** — repo UI/UX, UI styling, Karpathy/Ponytail surgical-change rules, systematic debugging (probe-driven fixture/contract failures), verification-before-completion (gates + captures run at candidate).
2. **Shared components/tokens** — `PageHeading`, `ModalShell` reuse, `src/app/stitch.css` tokens; no new token or duplicate shell; mobile heading token override only.
3. **State management** — server state stays in existing React Query hooks; URL owns AP `view` and `status`; new local state limited to disclosure/tab/clock display.
4. **API/asynchronous** — no new endpoint; malformed response shapes rejected; no cross-currency totals; no automatic retries of financial mutations.
5. **Error handling/recovery** — loading/error/empty/partial/denied states preserved; malformed 200 becomes error; recovery copy unchanged.
6. **Accessibility/responsive** — 390/1140 captures, 0 overflow, existing headings/labels/buttons preserved; `PageHeading` uses single h1; mobile PageHeading 24px; focus/dialog behaviour untouched.
7. **Performance** — no new polling or subscriptions; mount-gated clocks avoid hydration re-render errors; no unmeasured performance claims (CLS receipts unchanged from Batch 1).
8. **Financial/security safeguards** — see section 4.
9. **Visual references/evidence** — 38 captures + manifest at `6e49634`; references recorded in each frame; exact native PNG acceptance blocked.
10. **Functional/regression** — type-check/lint/unit/build/e2e receipts above and below.
11. **Branch and candidate SHA** — `feat/design-batch-1-canonical-shell`, `6e496345d9f9b6a3312c99fb5b675fbf2fd34e1d` (evidence committed separately).
12. **Remaining defects/dependencies** — section 5.
