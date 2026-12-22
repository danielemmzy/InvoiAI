# Batch 2 — final closure candidate and evidence

Implementation candidate: **`8e0fa5e3bd881605c968b3b7beb04b2ef90a2dc1`** on
`feat/design-batch-1-canonical-shell`, worktree `/home/developer/invoiai-design-batch1`.
Evidence is committed separately on top so the evidence SHA never changes the implementation
SHA the captures came from.

This successor closes the independent findings against `6e49634` / evidence `bb718e0`,
integrates FreePi 2's latest Batch 2 successor **`0cec511`** (on top of the earlier `fb65171`
integration `c25b59b`), and republishes all 38 compositions under the hardened capture
harness. Batch 1 corrections (`b8f767e`), the canonical shell and verified producer work are
preserved.

## 1. Finding disposition register

| Finding | Status | Implementation / evidence |
|---|---|---|
| **P0 currency authority** — summary currency leaked onto aging | **CORRECTED** | `src/lib/apDashboardData.ts`: `reportedCurrency`, `validateAgingPayload`, `sumAging`, `payablesSeries`. `APOverviewStitch` and Workspace overview keep summaryCurrency and agingCurrency separate. Unit tests cover USD/EUR, EUR/GBP, missing either currency, duplicate/missing/unknown/malformed buckets, genuine zero, one endpoint failing while the other succeeds. 10 browser regressions in `tests/e2e/ap-currency-authority.spec.ts`. |
| **P0 pending approval count authority** | **CORRECTED** | `pendingApprovalSummary` counts unique `document_id`s (approved metric) rather than raw rows; missing document identity is unavailable, duplicate steps are reported. Workspace overview and Insights use it. Unit tests cover duplicates, multi-step invoices, missing identity and malformed envelopes. |
| **P0 approval identity contradiction** | **CORRECTED (fixture + application guard)** | Harness fixture now binds doc-1 / INV-1041 / Apex Logistics / USD 2,460 / step-1. AP processing gained `approvalIdentityConflict`: foreign document, supplier, invoice number, amount or currency mismatch is shown as non-actionable and blocked before mutation. Browser tests cover conflicting and coherent approval, asserting no decision request on mismatch. FreePi 2 owns the AP-processing redesign; latest successor `0cec511` is merged and the guard is additive. |
| **P0 goods-receipt financial HOLD** | **HELD** | FreePi 2 owns `GoodsReceiptForm.tsx`; unsafe replay paths at the reported lines are not accepted or weakened. FreePi 2 receipt-attempt files, durable predispatch persistence, stable `external_id`/request identity and refusal on persistence failure remain present after merging `0cec511`. HOLD remains until backend owner/Lead Architect verifies the atomic mounted contract. |
| **P1 B2-LEGACY-01** | **PARTIAL — CORRECTION REQUIRED** | AP register now mounts canonical canvas/PageHeading/Stitch tabs/KPI grid/cards/canonical loading/error/empty states while preserving URL `status`, filters, export, selection and pagination. Approvals page rebuilt on canonical Stitch composition with authoritative counts and canonical states. Exceptions waiver opens with reason field/waive controls visible on desktop and mobile (capture asserts expected labels). Reconciliation and Invoice history retain their responsive structures with canonical heading/tokens; Exceptions/Reconciliation module CSS and FreePi 2 owned AP processing remain pre-Stitch internals. |
| **P1 Insights mobile clipping** | **CORRECTED** | Mobile AP summary goes single-column with wrapped financial amounts, no clipped currency labels, full month names (`interval={0}`), wider y-axis and wider margins; supplier balances keep full currency and single column until `sm`. Capture asserts expected values, zero clipping/overflow and no missing fonts. |
| **P1 AP Overview chart clipping** | **CORRECTED** | Chart y-axis width 78, zero negative left margin, responsive right margin, currency formatted through `compactMoney`; desktop and mobile charts captured with no clipping. Billed/paid semantics and malformed-series rejection preserved. |
| **P1 Payments responsive** | **CORRECTED** | PageHeading/actions stack below 1280px; Desktop confirmation/handoff actions use minimum-height wrapping buttons instead of fixed-height clipped labels. Customer-reported wording, permission gate, confirmation and audit behaviour preserved. |
| **P1 Batch 1 residuals** | **VERIFIED — no contradictory evidence** | Existing Batch 1 deadline buckets, URL authority, approvals fail-closed and URL/search tests remain green; full main lane passed. No previously verified correction was reopened. |
| **P1 Workspace overview affordances** | **CORRECTED** | Restored canonical Monthly usage/plan-limit/upgrade card (with limit-reached notice and `/dashboard/billing` link), Document activity (completed/processing/needs attention + history link), Approvals/Insights shortcuts and recent documents on desktop and mobile. Monthly intake series remains contract-blocked (`B2-CONTRACT-01`). |
| **P1 typography / font evidence** | **CORRECTED (evidence + mobile heading)** | Runtime probe showed Manrope 500/700 and DM Sans 400–700 were loaded and used, while the old harness checked unused weight 400 and unused IBM Plex 500. Harness now inspects actual computed font family/weight/size on rendered text, records used families, loaded faces and missing fonts (0 missing across all 38 frames). Mobile `.sk-headline-md` uses Manrope; Stitch-era mobile compositions use DM Sans per their Stitch references. No paid font service added. |
| **P1 capture harness integrity** | **CORRECTED** | `capture-guards.mjs` asserts visible heading, expected fixture/financial texts, forbidden conflicting values (approval frame), non-blank region, no error boundary/loading skeleton, zero document/internal clipping, required fonts and workspace/role identity. Manifest binds candidate SHA, served `.next/BUILD_ID`, dirty=false assertion, workspace, clock, fixture, viewport/DPR/browser/locale/timezone/theme, per-frame digests and design reference. Negative controls in `tests/visual/capture-guards.test.mjs` reject wrong heading/fixture amount/forbidden value/blank/error/settled/overflow/clipping/fonts. |
| **P1 inventory reconciliation** | **CORRECTED** | See §2. p20/p21 batch/history views are no longer claimed as approved instruction list/detail equivalence; missing contracts recorded. p19/p23 are inline interactions, not modals. p24 remains BLOCKED. |
| **P1 design inventory / native PNGs** | **BLOCKED** | No owner-approved native PNGs (`B1-NATIVE-01`); exact pixel acceptance 0/38 BLOCKED. No PDF rasterisation or resized references substituted. |
| **Hermes lane** | **35/36 + retry pass** | Separate maintained `playwright.hermes.config.ts` executed at the candidate: 35 passed, 1 dev cold-compile timeout, isolated retry passed; see §3. |

## 2. Inventory reconciliation (19 catalogue rows)

| # | Screen (PDF page) | Approved reference | Route / supported state | Desktop | Mobile | Implementation status | Contract / blocker |
|---|---|---|---|---|---|---|---|
| 1 | AP Overview p5 | Consistent Customer Desktop p5 | `/dashboard/ap?view=overview` | captured | captured | canonical Stitch shell + PageHeading/cards/chart | none (intake chart not on this screen) |
| 2 | Invoices register p7 | p7 | `/dashboard/ap` / `?view=invoices` | captured | captured | canonical canvas/head/tabs/KPI/cards/states; legacy inner table CSS | full page-specific restyle residual B2-LEGACY-01 |
| 3 | Approvals p8 | p8 | `/dashboard/approvals` | captured | captured | rebuilt canonical composition | none |
| 4 | Exceptions p9 | p9 | `/dashboard/ap/exceptions` | captured | captured | PageHeading + responsive table/cards | inner module CSS residual B2-LEGACY-01 |
| 5 | Aging analysis p10 | p10 | `/dashboard/ap/aging` | captured | captured | Stitch composition, complete-bucket validation, export/deep-dive modals | none |
| 6 | AP exceptions p11 | p11 | shares `/dashboard/ap/exceptions` composition | captured | captured | same route; waiver state separately captured | not a distinct second route |
| 7 | Payments p12 | p12 | `/dashboard/ap/payments` | captured | captured | Stitch composition | none |
| 8 | Payment exceptions p13 | p13 | `/dashboard/ap/payments/exceptions` | captured | captured | Stitch composition | none |
| 9 | Record bank handoff p14 | p14 | Payments confirmation + recorded handoff views | captured | captured | existing inline form/confirmation state | no separate drawer route |
| 10 | Reconciliation p15 | p15 | `/dashboard/ap/reconciliation` | captured | captured | read-only responsive inbox; PageHeading | module CSS residual B2-LEGACY-01 |
| 11 | AP insights p16 | p16 | `/dashboard/insights` | captured | captured | Stitch composition; mobile clipping/labels corrected | none |
| 12 | Workspace overview p17 | p17 | `/dashboard` | captured | captured | canonical cards + restored usage/activity/shortcuts | monthly intake blocked B2-CONTRACT-01 |
| 13 | Invoice history p18 | p18 | `/dashboard/history` | captured | captured | Stitch-styled history filters/table + PageHeading | none |
| 14 | Confirm approval p19 | p19 | AP processing approval confirmation | captured | captured | inline confirmation group (not modal); coherent identity | modal design not built |
| 15 | Payment instructions p20 | p20 | no approved global instruction-list route/contract | — | — | **NOT EQUIVALENT** — Batches tab captured and labelled as Batches only | contract/route for global instruction list absent |
| 16 | Payment instruction detail p21 | p21 | no approved instruction detail drawer | — | — | **NOT EQUIVALENT** — selected-voucher history tab captured and labelled | drawer/contract absent |
| 17 | Investigate exception p22 | p22 | `/dashboard/document/doc-1/ap-processing` | captured | captured | FreePi 2 owned page (latest `0cec511` merged) | full Stitch redesign FreePi 2 |
| 18 | Confirm exception waiver p23 | p23 | Exceptions inline waiver disclosure | captured | captured | reason field/waive controls visible on both viewports | modal design not built |
| 19 | Approval already changed p24 | p24 | — | — | — | **BLOCKED / NOT IMPLEMENTED** | no invoice version/ETag/conflict contract |

**Published captures: 38 = 19 desktop + 19 mobile.** They comprise 17 route/view frames
plus supported interaction states (overdue deep link, waiver disclosure, payment
confirmation/handoff, batches/history tabs, approval confirmation). Batches/history tabs
are not counted as p20/p21 approved screens. `capture-manifest.json` is the machine-readable
source of truth.

## 3. Gate receipts at `8e0fa5e`

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors / 44 warnings |
| `npm test` | **173/173** (includes `apDashboardData`, `capture-guards` negative controls, `apiShape`, `receiptAttemptStore`, `money`, `paymentCurrency`) |
| `npm run build` | exit 0 |
| Capture harness | **38/38** at `8e0fa5e`, served BUILD_ID `ufpDaCa5J2Aj6yneJHGwc`, `implementationTreeDirty:false`, expected values/workspace asserted, 0 clipping/overflow, 0 missing fonts; 33/38 frames use Manrope, the 5 Stitch/legacy mobile compositions use DM Sans per their references, 2 frames use IBM Plex counters; no declared font missing |
| Playwright main lane | **175/175 passed** (10.3 min) at production build of `8e0fa5e` (`PW_BASE_URL=http://127.0.0.1:3167`) |
| Separate Hermes lane (`playwright.hermes.config.ts`) | **35/36 passed** in the cold-dev run; the one failure was a 120s cold-compile timeout waiting for `Upload 1 document` in `hermes-capture.spec.ts`; the isolated retry passed **1/1**. No assertion was weakened. |
| Authenticated staging | **BLOCKED** — no authorised non-production staging |

## 4. Financial and security safeguards

- Summary and aging keep independent currencies; no conversion, no cross-currency sum, no guessed USD.
- Duplicate/missing/malformed aging buckets reject the snapshot; genuine zero preserved; failures isolated per endpoint.
- Pending approval counts unique invoices; duplicate/incomplete identity is labelled or unavailable.
- Approval decisions require coherent document identity; conflicting/foreign steps are non-actionable and guarded before mutation.
- Reconciliation stays read-only; no settlement/resolve/retry/execute controls added.
- Payments execution remains disabled; customer-reported status cannot mark a bill paid; confirmation/permission/audit preserved.
- FreePi 2 receipt safeguards preserved; goods-receipt financial HOLD remains.
- No credentials, bank details, invoice contents or personal data added to evidence.

## 5. Remaining dependencies and smallest actions

| Id | Status | Smallest action |
|---|---|---|
| B2-LEGACY-01 | **CORRECTION REQUIRED** | Finish page-specific inner restyle for Exceptions, Reconciliation and AP register table against approved references; coordinate AP processing with FreePi 2 |
| B2-APPR-01 | **BLOCKED / NOT IMPLEMENTED** | Backend exposes invoice version/ETag or conflict body for p24 |
| B2-INST-01 | **BLOCKED** | Approved global payment instruction list/detail route + contract for p20/p21, or approve equivalent presentation |
| B1-NATIVE-01 | **BLOCKED** | Product Owner supplies approved native PNGs (1140×720 @2×, 390×844 @2×) for exact pixel receipts |
| B1-TEST-01 | **BLOCKED** | Authorised non-production staging/credentials for authenticated journeys |
| B2-CONTRACT-01 | **BLOCKED** | Monthly document-intake aggregate contract |
| B1-NAV-01 / B1-NAV-02 / B1-DS-01 | Open product/design decisions | Analytics route/contract, canonical mobile dock, token consolidation |
| Receipt HOLD | Preserved | Lead Architect/backend owner verifies atomic goods-receipt contract; FreePi 2 fixes GoodsReceiptForm replay paths |
| Independent acceptance | Not claimed | Kevin-Developer / Lead Architect review |

## 6. Twelve evidence categories

1. **Skills applied** — systematic debugging (probe-driven currency/font/identity investigation), Karpathy/Ponytail smallest-correction rule, test-driven regressions, verification-before-completion (final build, gates, captures, main + Hermes lanes).
2. **Shared components/tokens** — `PageHeading`, `ModalShell`, `sk-*` tokens/components, `ModalShell` reuse; no duplicate shell/token system added.
3. **State management** — URL owns AP `view`/`status`; React Query remains server cache; workspace-scoped keys; local state only for tabs/disclosures/forms/confirmation.
4. **API/asynchronous** — no new endpoint or speculative API; shared `apiShape`/response validation; shape failures error; no cross-currency aggregation; no blind replay.
5. **Error handling/recovery** — loading/error/empty/partial/stale/denied states preserved; malformed answers never become zero/empty success; retry paths preserved.
6. **Accessibility/responsive** — 1140/390 captures, no clipping/overflow, semantic headings, labels, existing focus/dialog/MFA behaviour preserved; mobile actions wrap instead of clipping.
7. **Performance** — no new polling/subscriptions; mount-gated clocks; no unmeasured performance claims (Batch 1 CLS receipts unchanged).
8. **Financial/security safeguards** — section 4.
9. **Visual references/evidence** — 38 captures at `8e0fa5e`, manifest with hashes/build/fixtures/fonts/clipping; references and missing-contract mapping in §2.
10. **Functional/regression** — type-check, lint, unit 173/173, build, 38/38 captures, targeted + full Playwright main lane and separate Hermes lane receipts.
11. **Branch and SHA** — `feat/design-batch-1-canonical-shell`, implementation `8e0fa5e3bd881605c968b3b7beb04b2ef90a2dc1`; evidence commit published separately; FreePi 2 latest integrated `0cec511` + `fb65171`.
12. **Remaining dependencies** — section 5.

---

# Session 2 — final closure candidate (`fc4a2a0`)

Implementation candidate: **`fc4a2a08583521eae87c97a47003a17b3fe6872f`** on
`feat/design-batch-1-canonical-shell` (worktree `/home/developer/invoiai-design-batch1`).
Base of the session: `8e51b3e` (evidence) on `8e0fa5e`. FreePi 2's latest source-stable
successor **`fb10ef6`** (pass 4 evidence, `1483fa7` replay gate + one approval binding,
`5ecebcb` a11y) is merged at `3d3ff6c`; `assessmentBinding` (`src/lib/approvalBinding.ts`)
is the single approval identity authority.

## 1. Finding disposition this session

| Finding | Status | Implementation / evidence |
|---|---|---|
| **B2-LEGACY-01 A — AP Invoices register** | **CORRECTED / COMPLETE** | `src/components/stitch/ap/ApInvoiceRegister.tsx` rebuilt to the approved p7 composition: `Invoices` heading, shared 4-tab AP strip (`ap/apTabs.ts`), four authoritative KPIs (Open invoices, Overdue from the overdue-filtered query total, Open payables, Overdue balance — each in the summary's own reported currency), billed/paid chart, "Next to review" card from the queue head, canonical `sk-table` work list with wrapping supplier/invoice/amount cells, pager (25/page, clamped window), loading/error/empty states, preview drawer. Overdue `?status=` remains URL state through the shared write queue. **Frames:** `ap-invoices-desktop/mobile`, `ap-invoices-overdue-desktop/mobile` |
| **B2-LEGACY-01 B — AP Exceptions** | **CORRECTED / COMPLETE** | `src/app/dashboard/ap/exceptions/page.tsx` rebuilt to p11: `AP Exceptions` + Filters action, AP tabs, 4 KPIs (Open exceptions, Urgent, PO mismatch, Coding issues), "Open exceptions by type" chart, Breakdown card, "Needs attention" work list. The legacy 1080px horizontal-scroll table and its module CSS are gone. Filters (search/status/severity/type) run client-side over the authoritative list. The p23 waiver disclosure stays inline per row; permission, MFA and waivable-type gates unchanged. **Frames:** `ap-exceptions-desktop/mobile`, `ap-exceptions-waiver-desktop/mobile` |
| **B2-LEGACY-01 C — AP reconciliation** | **CORRECTED / COMPLETE** | `src/app/dashboard/ap/reconciliation/page.tsx` rebuilt to p15: `AP reconciliation` heading + note, lane filter + Refresh, two honest count cards (Open findings; Conflicting or unresolved — "Partial" when a lane could not be read, "—" when nothing could), Breakdown card with each lane's own counts and its Review (lane filter) / Refresh (read) control, Coverage card, canonical evidence table + mobile cards. **No** execute/resolve/retry/settlement control; customer-reported status is never presented as settlement. **Frames:** `ap-reconciliation-desktop/mobile` |
| **Responsive tab overlap** | **CORRECTED** | The 5-tab `repeat(5, 1fr)` strip that squeezed labels is replaced by the shared 4-tab canonical strip; mobile uses the same 4 tabs in `sk-mobile-tabs`; the unapproved "AP settings" tab (reachable from Settings) is removed from the AP strip |
| **Pending approval amount authority** | **CORRECTED** | New `pendingApprovalAmounts` in `src/lib/apDashboardData.ts`: one entry per invoice; duplicate steps do not double-count; steps that disagree on amount or currency return unavailable rather than picking a figure; missing identity/amount fails closed. Insights totals now come from it. Unit tests in `apDashboardData.test.ts` |
| **Insights currency fallbacks** | **CORRECTED** | `InsightsStitch` reads only each endpoint's own reported currency (`reportedCurrency`); summary no longer falls back to the requested/workspace currency; mobile aging uses the validated aging currency (`validateAgingPayload`, so duplicate/missing/unknown buckets reject the snapshot); the reporting-currency selector no longer hardcodes USD/EUR/GBP — it lists the workspace currency and the currencies the summary reports |
| **URL-state races** | **CORRECTED** | New `src/lib/urlQueryQueue.ts` + `src/lib/useUrlQueryWriter.ts`: every URL write builds on the newest pending query string, the queue settles only when the address bar catches up, and an address bar we never wrote (back/forward, deep link) discards the queue. Work Queue `?view=`/`?q=` and the register `?status=` use it. Unit tests + `tests/e2e/url-state-races.spec.ts` (7 browser cases, incl. the overdue filter requesting and rendering the overdue dataset) |
| **Approval identity** | **PRESERVED — FreePi 2 stronger** | Merge took FreePi 2's `assessApprovalBinding` + mutation-boundary throw (not the weaker local helper); FreePi 1 additionally passes the invoice number when the document states one. Conflict tests updated to FreePi 2's UI (`[data-approval-bound="false"]`, `[data-approval-conflict]`, disabled Approve, zero decision requests) |
| **Goods-receipt financial HOLD** | **HELD** | FreePi 2's `receiptAttemptStore`, `useReceiptAttempt`, one replay gate, hand-off marker before dispatch and the HOLD banner are present after the merge; `po-receipt-integrity` / `po-receipt-replay` suites pass. HOLD stays until the backend owner proves the atomic mounted contract |
| **B2-INST-01 / B2-APPR-01 / B2-CONTRACT-01 / B1-NATIVE-01 / B1-TEST-01** | **BLOCKED (unchanged)** | No instruction-list route/contract, no version/ETag conflict contract, no monthly intake aggregate, no owner-approved native PNGs, no authorised non-production staging |

## 2. Receipts at `fc4a2a0` (build `PmVo9FNvUUtymRU-FU15I`)

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors / 46 warnings |
| `npm test` | **188/188** |
| `npm run build` | exit 0, `BUILD_ID PmVo9FNvUUtymRU-FU15I` |
| Capture harness (`capture-batch2.mjs`) | **38/38** published, `candidateSha fc4a2a0…`, `servedBuildId PmVo9FNvUUtymRU-FU15I`, `implementationTreeDirty false`, overflow 0, clipped 0, missingFonts 0, `/tmp/capture2.log` |
| Playwright main lane | **196/196 passed** (12.5 min) at the production build of `fc4a2a0` (`PW_BASE_URL=http://127.0.0.1:3170`, `/tmp/pw-main-final3.log`) |
| Separate Hermes lane (`playwright.hermes.config.ts`) | **37/37 passed** (4.6 min, `/tmp/pw-hermes-final.log`) |
| Authenticated staging | **BLOCKED** — no authorised non-production staging |

## 3. Financial and security safeguards (re-verified)

- Summary and aging keep independent currencies; no cross-endpoint currency label, no guessed
  USD, no cross-currency sum, genuine zero preserved, failures isolated per endpoint.
- Approval counts are unique invoices; approval amounts deduplicate per invoice and refuse
  contradictory amounts/currencies; bucket classification stays mutually exclusive and
  `is_urgent` is never used as a due-date fact.
- Approval decisions are bound to the invoice on screen (FreePi 2 `assessApprovalBinding`) and
  refused at the mutation boundary; failed/malformed approval reads never render as zero.
- Reconciliation stays read-only: no settle, resolve, retry or execute control; a 200 without
  lane evidence is reported as unreadable, never as an empty reconciled inbox.

## 4. Hermes lane, evidence and handoff

- Hermes lane (`playwright.hermes.config.ts`): **37/37 passed** in 4.6 minutes at the merged
  candidate (`/tmp/pw-hermes-final.log`) — no timeout, no retry, no skip.
- Captures: `docs/product-audit/visual-evidence/batch-2/captures/` (38 files + manifest).
- Exact native pixel acceptance: **0/38 BLOCKED (B1-NATIVE-01)** — no native PNGs; the
  approved PDF pages were used as structural references only, never rasterised as a
  substitute reference.
- Independent acceptance belongs to Kevin-Developer / Lead Architect.

---

# Session 3 — combined source-stable candidate (`2b5ec85`)

Implementation candidate: **`2b5ec8563862f0f194555685a2cb28acc6d18ab0`** on
`feat/design-batch-1-canonical-shell` (worktree `/home/developer/invoiai-design-batch1`).
The completed Batch 2 page redesigns are **frozen at `fc4a2a0`**; this pass makes only the
corrections the Lead Architect asked for on top of that freeze.

- FreePi 2's **final** successor **`449b2b1`** (pass 5 at `90e9128`: no-timer receipt gate,
  `useDocumentPreview`, held-state evidence) merged at `76bab5f`. `fb10ef6` is superseded.
- D6 alignment: one invoice identity per document across the combined harness.
- Approval urgency/risk counts fail closed on failed or malformed reads.
- Maintained unit-test list is the union of both teams' tests.

## 1. Finding disposition

| Finding | Status | Evidence |
|---|---|---|
| **Frozen B2-LEGACY-01 compositions** | **FROZEN at `fc4a2a0`** | Invoices register (p7), AP Exceptions (p11), Reconciliation (p15) unchanged since `fc4a2a0`; the 38 published frames were re-captured at the new candidate |
| **Approval urgency/risk counts on failed or malformed reads** | **CORRECTED** | `src/app/dashboard/approvals/page.tsx`: `countsReadable = !isLoading && !isError && !malformed && parsedItems !== null`. Urgent, High risk, steps-in-this-view, unique invoices and both tab counters read "—" instead of a confirmed 0 when the queue read failed or its payload was malformed; footnote states "Queue unreadable". A healthy read is unchanged (duplicate steps collapsed to one invoice). Browser regressions: `tests/e2e/approvals-authority.spec.ts` (failed read, malformed payload, healthy counts) |
| **D6 — combined approval fixture identity** | **CORRECTED** | `tests/visual/batch1-fixtures.mjs`: doc-1 is Apex Logistics / INV-1041 / USD 2,460.00 everywhere (invoices, exceptions, AP processing, approvals); doc-2 Northfield Studio / INV-1032 / USD 620.00; doc-3 West Coast Freight / INV-1035 / USD 1,260.00. Approval steps state only those identities (no second, competing identity for a document another surface draws). Urgency (`is_urgent`) and analysis risk are varied so the KPI counts are exercised by real fixture variance. `capture-batch2.mjs` approvals frame expects the aligned identity |
| **Insights sparse-summary crash (FreePi 2's open item)** | **VERIFIED FIXED** | `InsightsStitch` guards the summary with `isRecord` + `countLabel`/`money`; a `{ currency: "USD" }`-only summary renders "—" with no error boundary and no invented figure. Regression: `approvals-authority.spec.ts` "a sparse summary does not crash Insights" |
| **Maintained unit-test union** | **CORRECTED** | `src/lib/approvalBinding.test.ts` (FreePi 2) was missing from `npm test`; the maintained list is now the union of both teams' test files (37 files, **196/196** passing) |
| **Verified URL / currency corrections** | **PRESERVED** | `apDashboardData` currency authority, `pendingApprovalSummary` / `pendingApprovalAmounts`, `urlQueryQueue` + `useUrlQueryWriter` unchanged; `url-state-races`, `ap-currency-authority`, `ap-route-views`, `reconciliation-inbox` all green in the main lane |
| **FreePi 2 final successor** | **INTEGRATED** | `449b2b1` merged at `76bab5f` with no conflicts; FreePi 2's guard files (`useDocumentPreview`, `approvalBinding`, `goodsReceipts` exports, `receiptAttemptStore`, `po-receipt-replay`, `document-preview`, `approval-identity`) present; the stronger of both sides' approval/receipt/handoff guards kept |
| **Goods-receipt financial HOLD** | **HELD** | No timer authorises a replay; an unresolved attempt refuses every write; a header without lines stays unresolved (`receiptAttemptStore`, `evaluateReceiptReplay`). Backend atomicity (`D1`) remains with the backend owner |
| **External blockers** | **BLOCKED, tracked separately** | See `docs/product-audit/BATCH_3_INVENTORY.md` §4 (D1, D2/D3/D5/D8, B2-INST-01, B2-APPR-01, B2-CONTRACT-01) |

## 2. Receipts at `2b5ec85` (build `EgD9dtFzd-FveIen1sPwv`)

| Gate | Result |
|---|---|
| `npm run type-check` | 0 errors |
| `npm run lint` | 0 errors / 46 warnings |
| `npm test` | **196/196** (union list, 37 files incl. `approvalBinding.test.ts`) |
| `npm run build` | exit 0, `BUILD_ID EgD9dtFzd-FveIen1sPwv` |
| Capture harness | **38/38**, `candidateSha 2b5ec85…`, `servedBuildId EgD9dtFzd-FveIen1sPwv`, `implementationTreeDirty false`, overflow 0, clipped 0, missingFonts 0 (`/tmp/capture3.log`) |
| Playwright main lane | **215/215 passed** (13.7 min) at the production build (`/tmp/pw-main-final4.log`) |
| Separate Hermes lane (`playwright.hermes.config.ts`) | **37/37 passed** (4.3 min, `/tmp/pw-hermes-final2.log`) |
| Authenticated staging | **BLOCKED** — no authorised non-production staging |

## 3. Hermes lane and Batch 3 readiness

- Hermes lane (`playwright.hermes.config.ts`): **37/37 passed** (4.3 min, no retry/skip,
  `/tmp/pw-hermes-final2.log`).
- Batch 3 inventory and exact design mappings:
  `docs/product-audit/BATCH_3_INVENTORY.md` (prepared only; nothing implemented; external
  release blockers tracked in its §4).
