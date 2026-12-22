# Batch 1 — purchase order detail and receipt evidence

**Agent:** FreePi 2 · **Worktree:** `/tmp/freepi2` (detached at the candidate so the production
build resolves its real `node_modules`; the scoped branch itself is
`feat/po-detail-receipt-evidence-batch1`)
**Candidate:** `ef77f5d` · **Base:** `6289f96` (ownership tip); this batch is
`a4b1520` → `b41c587` → `ef77f5d` on `feat/po-detail-receipt-evidence-batch1`.
**Combined candidate for comparison:** FreePi 1's latest successor to `fbfa89d` (FreePi 1 owns it)
**Shared-shell dependency:** unchanged. `7c10549` (Batch U), delivered in `6289f96`; zero shell,
`stitch.css`, layout or token edits in this batch.

---

## 0. Gate summary

| Gate | Result | Evidence |
| --- | --- | --- |
| TypeScript `tsc --noEmit` | **PASS** — 0 errors | `frontend`, run at the candidate |
| ESLint | **PASS** — 0 errors, 43 warnings (identical to the pre-batch baseline) | `npm run lint` |
| Unit (`node --test`) | **PASS** — 107/107 (+8: 7 attempt-store cases + 1 new receipts case) | `src/lib/receiptAttemptStore.test.ts`, `src/lib/goodsReceipts.test.ts` |
| Production build | **PASS** — exit 0, 44 routes | `rm -rf .next && npm run build` |
| Browser lane (main) | **PASS** — 128/128 (123 at `a4b1520`, +5: reload identity reuse, refused-storage hold, mobile audit/hold, plus the two earlier receipt cases) | `npx playwright test -c playwright.config.ts` |
| Browser lane (Hermes) | **CORRECTION REQUIRED — pre-existing, not this batch** — 29/32; the 3 failures are the Batch V hand-off toasts and reproduce identically at parent `6289f96` | see §10 |
| Exact pixel verification | **BLOCKED — OWNER-APPROVED NATIVE PNG** (structure authority recovered; the pages are copy-less wireframes) | `REFERENCE_MANIFEST.md` §1 |
| Authenticated integration verification | **BLOCKED** — no authorised non-production environment in this session | §10 |
| Independent acceptance | **not claimed** — Kevin / Lead Architect only | — |

First full-lane run produced 121/123 with two `page.goto` 60 s timeouts
(`mobile-shell` document route, `vendor-credits` cancellation). Both files pass in isolation
immediately afterwards (39/39). They are load timeouts on a single `next start` server, not code
failures, and are recorded rather than hidden.

---

## 1. Project skills actually read and applied

Read at the path given in `AGENTS.md`; each entry says what it changed in the work.

| Skill | Path | Applied to |
| --- | --- | --- |
| UI/UX Pro Max | `.agents/skills/ui-ux-pro-max/SKILL.md` | Status language for receipt authority; the voided state keeps the approved visual idiom (same pill geometry, danger tone) instead of a new layout |
| Design System | `.agents/skills/design-system/SKILL.md` | No new tokens; the danger/warning tones reuse the existing `#B4232F` / `#8A5A00` / `#0B4232F`-family values already in `stitch.css` usage |
| UI Styling | `.agents/skills/ui-styling/SKILL.md` | Reused `sp-*` classes and existing utility patterns; no bespoke CSS |
| Emil Design Engineering | `.agents/skills/emil-design-eng/SKILL.md` | Feedback hierarchy: unresolved outcome is amber and non-blocking, destructive-adjacent retry is secondary, one primary action per state |
| Scroll Craft | `.agents/skills/scroll-craft/SKILL.md` | **Read, deliberately not applied beyond stability**: no cinematics, no scroll hijack, no pinned workflows on a financial surface |
| Break UI | `.agents/skills/break-ui/SKILL.md` | Voided-only receipts, missing `receipt_number`, non-array `/documents/history`, 0-receipt register, long supplier name, 3-line order |
| Karpathy Guidelines | `.agents/skills/karpathy-guidelines/SKILL.md` | Domain facts moved into one pure module (`lib/goodsReceipts.ts`) instead of duplicating status logic across four presentation files |
| Ponytail | `.agents/skills/ponytail/SKILL.md` | Smallest complete change; deleted a duplicated header render instead of adding a guard; static labels instead of a new tab implementation |
| Ponytail Review | `.agents/skills/ponytail-review/SKILL.md` | Reviewed the diff for necessity: each edit traces to a defect below |
| Systematic Debugging | `.agents/skills/systematic-debugging/SKILL.md` | Used to find why the header appeared twice (two render branches) and why a 403 was being shown as a generic failure |
| Test-driven Development | `.agents/skills/test-driven-development/SKILL.md` | 9 unit cases written against the pure module first, then 6 browser cases |
| Verification Before Completion | `.agents/skills/verification-before-completion/SKILL.md` | Every claim in this document is a command output; the two load timeouts are reported |
| Receiving Code Review | `.agents/skills/receiving-code-review/SKILL.md` | Open findings from earlier batches are preserved, not reopened without regression evidence |
| Using Git Worktrees | `.agents/skills/using-git-worktrees/SKILL.md` | Isolated worktree + scoped branch; gates run in the worktree that owns a real `node_modules` because Turbopack cannot resolve a symlinked one |
| `animation-performance`, `animate`, `review-animations`, `improve-animations` | `.agents/skills/…` | **Deferred** by the brief: no discretionary animation until baseline acceptance. No motion was added |

Unavailable: none of the above was missing. The supporting animation skills were read but
intentionally produced no change.

## 2. Shared components and design tokens reused

`components/stitch/DashboardShell.tsx` (sidebar, header/top bar, workspace switcher, global
search, profile menu, mobile header/drawer/bottom nav) is imported through
`app/dashboard/layout.tsx` exactly as FreePi 1 delivered it — this batch contains **zero** shell
edits, so the Batch 1 pilot and the Work Queue pilot are the same application by construction.
Inside the page: `sp-*` typography/financial classes, the existing status-pill geometry,
`Icon` (lucide-mapped sprite), `money`/`fmtDate`/`fmtDateTime` formatters, the configured
`react-hot-toast` toaster, React Query hooks and `apApi`/`apDashboardApi` clients. No new token,
no second component library, no duplicated formatter, no second API client.

## 3. State management approach

Unchanged layering: server state in React Query (`purchase-order-detail`, `purchase-order-receipts`,
workspace-scoped keys), one local `useState` per interaction (tab, evidence selection, form open,
success banner), URL state only for the frame selector (`state`/`tab`/`evidence`) used by the
evidence harness, form state local to `GoodsReceiptForm`. The attempt identity lives in `useRef`
so it survives re-renders and retries without becoming shared state. Nothing was copied into
Zustand, and no new client store was introduced.

## 4. API and asynchronous behaviour

Backend stays authoritative. Read paths: `GET /purchase-orders/{id}`,
`GET /ap/matching/receipts/{po_id}` (existing), `GET /vendors/{id}`, `GET /documents/history`.
Write path: `POST /goods-receipts` (existing; no new endpoint, no new capability).

- Received quantity after a confirmed receipt comes from a refetch of the receipts query plus
  `invalidatePurchaseOrders` on the workspace-scoped predicate — no optimistic figure anywhere.
- An unanswered submission is reconciled with the **existing** receipts read
  (`apApi.listMatchingReceipts`) matched on the attempt reference; no status endpoint was invented.
- Duplicate-submission protection is the workspace's own `(org_id, external_id)` uniqueness
  (verified in `backend/migrations/20261110_purchase_order_lines_and_atomic_receipts.sql`, where
  `record_goods_receipt` also returns the stored receipt for a repeated `external_id`). The client
  now holds one reference and one `external_id` per attempt, so a retry cannot create a second
  receipt.
- Workspace scoping: every query key keeps its workspace component; the readback is issued from
  the open form, so it can only return the originating workspace's receipts.

## 5. Error handling and recovery

Distinct states, each with its own surface: initial loading skeleton, background refresh (content
kept), true empty register, permission denied (403), not found (404), load failure with retry,
validation failure with field + summary messages, pending mutation (inputs disabled, single
submit), **uncertain outcome** (new), confirmed success. A failed receipts read is still a failure
state, never an empty register (pinned by a browser test). An unexpected `/documents/history`
payload is now reported as unreadable instead of throwing a raw `TypeError` into the card.

## 6. Accessibility and responsive verification

- Removed a decorative `role="tablist"`/`role="tab"` strip whose four "tabs" had no panels and no
  handlers: it advertised controls to assistive technology and put three focusable dead buttons in
  the tab order. It is now static text with identical styling (`getByRole("tab")` count asserted 0).
- The disabled *Record Goods Receipt* action now explains itself (`aria-describedby` +
  `id="record-receipt-denied-reason"` + `title`), asserted in a browser test.
- Receipt status is no longer colour-only: each badge carries a label (`Verified`, `Posted`,
  `Voided`, `Partial delivery`, `Draft`) and an icon.
- The unreachable *Audit Log* dialog on a closed order is now reachable from the closed-order
  header using the already-approved button style.
- Mobile: the voided receipt keeps a struck-through reference plus a `VOIDED` badge and 0 units;
  the canonical `MobileBottomNav` is untouched (captured at 390 × 844).
- Responsive: verified at 1440 × 900 and 390 × 844; the PO detail still renders two columns at
  desktop and the single-column mobile composition at 390. No horizontal overflow observed in the
  captures.
- Not verified: a screen-reader pass on real assistive technology, and intermediate widths beyond
  the two captions. Recorded as remaining verification.

## 7. Performance observations

No measurement was claimed beyond the build and the lanes. Factual observations: the page adds no
new request (the readback replaces a blind replay), the receipt status mapping is pure and
allocation-light, and the components stay within the existing render structure. LCP/INP/CLS were
**not** instrumented in this batch; no performance-optimisation claim is made.

## 8. Financial and security safeguards preserved

| Safeguard | State |
| --- | --- |
| Voided receipts excluded from received / remaining / fulfilment | **fixed** (was included) |
| Receipt status shown from the stored status | **fixed** (was a hardcoded `Verified` on every row) |
| Closed-order receipt row shows that receipt's own value | **fixed** (was the whole order's received value) |
| Receipt reference uniqueness | **fixed** (`GRN-<year>-<last 4 of clock>` collided every 10 s → `GRN-<year>-<8 char>` from UUID entropy) |
| Uncertain submission never reported as failure, never auto-replayed | **fixed** (new state + readback) |
| Retry reuses one attempt reference and `external_id` | **fixed** (asserted equal across two POSTs) |
| Over-receipt prevention (client) | preserved, unchanged |
| Server-side authorisation | preserved; no backend change; client permission checks never replace it |
| Permission denial surfaced as denial | preserved |
| Currency separation, unknown currency, incomplete coverage labels | untouched by this batch (Batch S/T/U behaviour intact) |
| Workspace isolation of queries, mutations and invalidation | preserved; no cross-workspace read added |
| No fabricated documents, receipts or audit events | preserved ("Receipt attachment previews are not returned by the goods-receipt API" note retained) |

Backend contract gaps recorded, not worked around: `POST /goods-receipts` in
`app/routers/goods_receipts.py` is a plain insert that bypasses `record_goods_receipt`, so
idempotency, receipt status validation, PO-line ownership and PO-receivable checks are only
enforced when the RPC path is used. There is no organisation-wide GRN listing (DEP-01).

## 9. Visual reference and screenshot evidence

- `REFERENCE_MANIFEST.md` — the frame table, capture configuration and the eight exact unblocking
  inputs for pixel authority.
- `reference-manifest.json` — machine-readable manifest (candidate, shell SHA, per-frame status).
- `captures/` — eight original-resolution PNGs of the built application plus
  `capture-receipt.json` (SHA-256 per capture, browser, viewport, DPR, locale, timezone).
- `capture-states.mjs` — reproducible capture script.

Every frame is `BLOCKED — PIXEL REFERENCE AUTHORITY`: the brief's PDFs and owner-approved native
PNGs are not retrievable here (§1 of the manifest documents the failed retrieval), and using the
superseded Stitch frames as a pixel target is prohibited. **No pixel PASS is claimed.**

## 10. Functional and regression test results

`tests/e2e/po-receipt-integrity.spec.ts` — 6/6:

1. a voided receipt stays visible (badge `Voided`, units `—`) but is excluded from received
   quantity; its evidence panel states the exclusion.
2. a lost answer shows "We could not confirm whether this receipt was saved", hides the old
   failure wording, keeps one POST, and resolves through a readback to the success banner.
3. a retry after an unreceipted attempt reuses the same `receipt_number` **and** `external_id`.
4. a failed receipt read renders the failure state and never "No goods receipts recorded".
5. the no-receipts layout exposes no `tab`/`tablist` roles and no focusable dead buttons.
6. a role without `finance:manage` sees a disabled action, an explanation, and no POST.

Unit `src/lib/goodsReceipts.test.ts` — 9/9 (void filtering, per-line aggregation, status mapping,
reference uniqueness across a 500-attempt burst, outcome classification, reference readback).

Regression: main lane **123/123**; Hermes lane **29/32** with 3 failures reproduced at parent
`6289f96` (Batch V hand-off toasts: "N documents handed to AP matching"). Those belong to the
`fix/freepi2-handoff-persistence-work` correction, not to this batch, and are listed as an intact
dependency rather than fixed here.

**Authenticated integration verification: BLOCKED.** No authorised non-production environment or
credentials are available in this session; no authenticated evidence is claimed.

## 11. Exact candidate commit and branch

- Branch: `feat/po-detail-receipt-evidence-batch1` (= `gh` head `a4b1520`)
- Parent: `6289f96` (`feat/stitch-supplier-procurement-freepi2`)
- Shared-shell dependency: `7c10549` as delivered in `6289f96`, unchanged
- Changed files:

```
frontend/src/lib/goodsReceipts.ts                       (new, domain facts)
frontend/src/lib/goodsReceipts.test.ts                  (new, 9 cases)
frontend/src/components/supplier-procurement/GoodsReceiptForm.tsx
frontend/src/components/supplier-procurement/PurchaseOrderDetailPage.tsx
frontend/src/components/supplier-procurement/PurchaseOrderDetailViews.tsx
frontend/src/components/supplier-procurement/PurchaseOrderMobile.tsx
frontend/src/hooks/useDocuments.ts
frontend/tests/e2e/po-receipt-integrity.spec.ts         (new, 6 cases)
frontend/package.json                                   (+1 unit test file)
.gitignore                                              (capture PNGs stay out of the source repo)
visual-evidence/freepi2/batch1/                          (manifest, evidence, capture script)
```

## 12. Remaining defects, dependencies and unverified behaviour

**Genuine defects found and fixed in this batch** — voided receipts counted as received; hardcoded
`Verified` badges; duplicate order header; success banner missing in the zero-receipts layout; a
clock-collision receipt reference; a closed-order receipt row showing the order total; a raw
`TypeError` surfaced from an unexpected documents payload; a decorative ARIA tablist; an
unreachable audit dialog; an unexplained disabled action.

**Defects found and fixed in the second pass (this candidate)** —
1. The attempt store could answer `reused` for a **browser that cannot write**, so a receipt would
   have been dispatched with nothing recorded and no way to reconcile it. `recordReceiptAttempt`
   now reports `unavailable` and the form refuses to send.
2. A failed write left a **phantom attempt in memory**: the caller saw a pending record that the
   browser had rejected. The cache is now only committed after a successful write.
3. A reopened form minted a **new** reference and `external_id` after an uncertain outcome, which
   would have created a competing attempt. The form now adopts the stored identity and the stored
   payload, so a replay is byte-identical under the workspace's own key.
4. The **narrow layout** had no unresolved banner, no confirmed-success banner, an **inert** audit
   row and a record button that bypassed the hold. All four now match desktop through one shared
   gate (`requestRecord`).

**Defects found, deliberately not fixed (out of scope / needs a decision):**
1. `POST /goods-receipts` bypasses `record_goods_receipt` (backend). **Verified against the mounted
   source, not inferred** — `backend/app/routers/goods_receipts.py:33-56` inserts the header and
   then the lines as two independent calls with no transaction and no idempotency handling, while
   `backend/migrations/20261110_purchase_order_lines_and_atomic_receipts.sql:99` defines
   `public.record_goods_receipt(org, po, receipt, lines)` — `security definer`, line-validating,
   idempotent on `(org_id, external_id)`, returning the stored receipt on retry — and the mounted
   route never calls it. Concrete consequences: a failed line insert leaves an **orphaned receipt
   header**; a replay after a lost answer raises the `uq_goods_receipts_org_external` unique
   violation as a 500 instead of returning the stored receipt, so the user sees a failure on a
   write that did commit. Owner: backend lane / Lead Architect. FreePi 2 makes no backend change
   and does **not** claim replay safety or financial acceptance until that contract is fixed and
   independently verified.
2. No organisation-wide GRN listing — the receipt register is per purchase order (DEP-01, already
   disclosed in the UI).
3. `order.expiry_date` is presented as "Expected Delivery"; the purchase-order contract has no
   expected-delivery field. Needs a contract decision, not a label invention.
4. The checkout area still reads `Received to Date` from client-computed values where the API
   returns no per-line pricing; the fallback is labelled, but the contract gap stands.

**Blocked:** pixel authority (8 inputs in the manifest), authenticated integration verification,
mobile *receiving* (Kevin's mobile design does not authorise it; read-only evidence is preserved).

---

## Integration hand-off to FreePi 1

- Source SHA: **`ef77f5d`** on `feat/po-detail-receipt-evidence-batch1`, base `6289f96`. No
  merge conflict surface with the combined branch is expected: no shell, layout, token, provider,
  API-client or permission file is touched.
- Shared-component dependency: `7c10549` (already in `6289f96`). No shared change requested.
- Test commands: see §0. Long lane ≈ 6 min; the new spec alone ≈ 20 s.
- Evidence: `visual-evidence/freepi2/batch1/` (manifest, evidence, `captures/` with 8 PNGs at
  `ef77f5d`), mirrored to the handoff repo at `freepi2-review/batch1/`.
- Design authority: `docs/product-audit/design-authority/batch-1/rendered/` (4 pages, hashes in
  `REFERENCE_MANIFEST.md` §1) — committed, so the structure authority now travels with the branch.
- Known conflict surface: `frontend/src/hooks/useDocuments.ts` (a one-function hardening) — worth a
  glance if FreePi 1 has parallel edits there.
- Outstanding dependencies for acceptance: the eight reference inputs, authenticated staging, and
  Kevin's independent review.
