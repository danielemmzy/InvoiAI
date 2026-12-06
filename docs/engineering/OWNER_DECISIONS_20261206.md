# Owner decisions — status and implementation record

> **Updated in session 21: all four decisions were approved by the owner and are implemented.**
> This document now records what was built, where, and how it is verified. The "prepared change"
> sections below are kept because they are the acceptance criteria the implementation was measured
> against; each is marked with its outcome.

| # | Decision | Status | Evidence |
|---|---|---|---|
| 1 | Over-receipt: record actual, flag excess, require authorized resolution | **implemented** | #32; `test_authoritative_over_receipt.py` (17) |
| 2 | Waiver bound to reviewed evidence + generation | **implemented** | #33; `test_authoritative_waiver_evidence.py` (11) |
| 3 | Nullable `file_url` + authorized preview renewal | **implemented** | `POST /documents/{id}/preview`; `test_authoritative_preview_renewal.py` (12) |
| 4 | Net payable, stale instruction refused, cancel-and-replace | **implemented** | #34; `test_authoritative_credit_payment_interaction.py` (12) |

Remaining from decision 4, not implementable here: **ERP credit representation** (provider work and
sandbox acceptance). Locally, the balance and release rules prevent a second settlement.


Four product decisions remain open. None of them is implemented: the codebase currently **records
and pins** the behaviour, so nothing changes silently and an approved decision has an exact patch
waiting. Each section states the question, what the system does today (with the test that proves
it), what approving the recommendation would change, and the precise change.

Two of the four are now partly closed by earlier work: the "nothing is owed" half of the credit
decision is fenced (INV-F105), and only the partial-credit amount is left.

---

## 1. Over-receipt (purchase order / goods receipt)

**Question (answered: record, flag, require resolution).** A vendor delivers more than the purchase order says. May the excess be approved for
payment?

**Recommendation.** Record the actual physical quantity received; flag the excess against the PO;
refuse financial approval until an authorised person resolves the discrepancy.

**Today.** `goods_receipt_lines.quantity_received` / `quantity_accepted` / `quantity_rejected` are
written as received and are not compared against `purchase_order_lines.quantity_ordered`. The
three-way match compares invoiced quantities against the *receipt*, so an over-receipt flows through
as a match. Evidence: `backend/migrations/20261010_payment_lifecycle_hardening.sql` (match
functions), `tests/test_authoritative_ap_journeys.py::journey_*` (matching journeys), and
`docs/engineering/FINDINGS_REGISTER_20261204.md` ("recorded and pinned, owner decision pending").

**If approved.** Add a quantity comparison to the receipt write and a match failure code
(`OVER_RECEIPT`) that sets `ap_status = 'match_exception'` instead of `approved`; add one migration
(a guard on `goods_receipt_lines` insert/update plus the match-function branch) and one exception
reason string.

**Consequence of not deciding.** Over-receipts continue to be payable in full. This is a policy
choice, not a defect: the receipt records what physically arrived.

---

## 2. Exception waiver scope

**Question (answered: bind to evidence + generation).** An approver waives a match exception. Which later changes inherit that waiver?

**Recommendation.** A waiver binds to the material financial evidence reviewed and to the processing
generation it was raised in. A material change (amount, line multiset, vendor, currency, PO/receipt
linkage, coding) requires a new decision.

**Today.** The approval digest (`ticket23_financial_digest` → `ticket23_financial_canonical`) covers
the document, its line items, codings and allocations; `documents.approved_financial_version` binds
an approval to that digest and the payment triggers refuse a stale binding (INV-F46, INV-F59). An
*exception* waiver stores its own record and is not part of that digest, so a waiver survives an
amount change only until re-approval is forced — and re-approval is forced by the digest, not by the
waiver. Evidence: `tests/test_exception_variance_contract.py`,
`tests/test_authoritative_ap_journeys.py` (waiver journey),
`manifest 20261214_ticket23_financial_child_fence.sql` (child rows enter the digest).

**If approved.** Store the reviewed digest on the waiver row
(`invoice_exceptions.waiver_financial_version`) and refuse a waiver whose digest no longer matches;
one migration (column + guard in the waiver update path) and one comparison in the waiver service.

**Consequence of not deciding.** The current behaviour is *not* unsafe in the payment path (a
material change breaks the approval binding), but a waiver can be *read* as still valid after a
change, which misleads a reviewer.

---

## 3. Nullable `file_url`

**Question (answered: yes, with authorized renewal).** May a document exist with no currently available preview URL?

**Recommendation.** Yes: allow the document, return an explicit "preview unavailable" state, and
renew the URL on demand for an authorised caller.

**Today.** `documents.file_url` is nullable in the schema and `DocumentResponse.file_url` is
`string | null`, so a document can exist without a URL and the API already reports it as `null`
rather than failing. What does **not** exist is preview *renewal*: signed URLs are issued for 300
seconds at creation time and nothing re-issues one later. Evidence:
`tests/test_authoritative_schema_compatibility.py` (nullable column),
`docs/engineering/contracts/upload-contract.md` ("file_url may be null"),
`docs/engineering/contracts/frontend-handoff.md` (§storage).

**If approved.** Add `POST /api/v2/documents/{id}/preview` returning a fresh 300-second signed URL
for an authorised caller, and document the unavailable state (`503 STORAGE_UNAVAILABLE`). That is a
new route and a schema-contract addition, so it changes the client-visible surface (173 → 174 paths)
and needs the frontend agent to be told.

**Consequence of not deciding.** A preview that expires is simply unavailable; the client must
reload the document. Nothing breaks, but the frontend cannot offer "open preview" on an old row.

---

## 4. Payment amount for a credited bill

**Question (answered: net, never below zero).** A bill was approved for 100.00 and 40.00 is credited. Should payment preparation
request 100.00 (gross) or 60.00 (net)?

**Recommendation (from the owner brief).** Preserve the gross invoice and the individual credit
applications; use the authoritative remaining payable for payment preparation; never produce a
positive instruction for a fully credited invoice; do not represent credit settlement as cash
payment.

**What is already fenced.** A *new* instruction for a bill whose known balance is not positive is
refused — migration #31, `ticket50_guard_payment_balance`, INV-F105. Verified on real data:
`tests/test_authoritative_credit_payment_interaction.py::test_a_fully_credited_bill_cannot_start_payment`,
plus the acceptance step §9.2.8 of the runbook.

**What is not fenced, measured this session**
(`tests/test_authoritative_credit_payment_interaction.py`, 9 cases, all passing):

| Order | Behaviour today |
|---|---|
| instruction → credit | the instruction stays at the **gross** amount; the bill's `amount_due` falls |
| credit → instruction | the instruction is created at the **gross** amount |
| instruction → credit that clears the balance | the instruction stays at gross and **can still be released** (`approved_for_payment`), because the release guard checks the approval digest and the digest does not include `amount_due` |
| released instruction → later credit | the instruction keeps its status; `amount_due` falls; payment history is untouched |
| credit → cancellation of an unused credit | no effect on the bill; audited |
| credit and instruction prepared concurrently | consistent: balance either falls once or not at all; never negative |

So the only gross/net gap left is exactly the decision: **an existing instruction is never adjusted
when the bill it pays is later credited.** That is a real money risk and it is *not* a bug in the
sense INV-F105 was — it is the consequence of binding `payment_instructions.amount` to
`documents.total_amount` (Ticket 31) and not to `amount_due`.

**If the gross recommendation is kept.** Nothing changes; add documentation that a credit applied
after payment preparation must be handled by cancelling the instruction.

**If the net recommendation is approved.** The exact change set is:

1. **New migration** (#32) replacing `ticket31_guard_payment_instruction` so that
   `NEW.amount = least(doc.total_amount, greatest(doc.amount_due_tracked, 0))` — i.e. use
   `amount_due` when it is not null, and `total_amount` otherwise — and so that the **update** path
   re-checks the same rule when a credit landed after the instruction was created.
2. Extend `ticket50_guard_payment_balance` to fire on `UPDATE` for the release transitions
   (`approved_for_payment`, `authorized`, `processing`, `paid`) — today it only fires on `INSERT`.
3. `PaymentInstructionService.get_or_create` requests the balance rather than the total (one line)
   and reports a readable `ValueError` when the balance changed underneath.
4. Include `amount_due` in the approval digest **or** document explicitly why the digest does not
   move when the payable changes.
5. Re-run: the credit-payment interaction suite (the four "gross" tests flip), the ticket 31/50
   suites, the payment journeys, the staging rehearsal and the package digest.

Estimated size: one migration, one service line, ~6 test changes. It is deliberately **not** applied,
because it changes what the platform pays.

**Also unrepresented today: the ERP side.** A supplier credit reduces `documents.amount_due` and
writes `vendor_credit_applications`, but no ERP payload carries it — `erp_sync_service` sends the
bill as approved. If credits are to reach the ERP as credits, that is new provider work, not a
config change, and it needs its own provider acceptance.

---

## What the owner had to answer — and did

| # | Decision | Outcome |
|---|---|---|
| 1 | Over-receipt | approved: record, flag, require authorized resolution — implemented |
| 2 | Waiver scope | approved: bind to reviewed evidence + processing generation — implemented |
| 3 | Nullable `file_url` | approved: nullable + authorized renewal endpoint — implemented (the contract surface grew by one route, and the frontend package was regenerated) |
| 4 | Credited-bill payment amount | approved: net payable, stale instruction refused, cancel-and-replace — implemented |

Two follow-ups remain outside this environment: **ERP credit representation** (new provider work) and
**hosted acceptance** of everything above against the real services.
