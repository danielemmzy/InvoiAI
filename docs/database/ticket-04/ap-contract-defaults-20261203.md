# Ticket 4 — recommended defaults for unresolved AP contracts

Status: recommendation only. This document does not implement product policy,
rewrite a deployed migration, or authorise a hosted write. Ticket 4 remains
OPEN; these defaults are meant to prevent each unresolved contract from becoming
a founder-invented, one-off decision.

## Principles

1. **Human authority is the default.** Automation may detect, hold, route or
   prepare. It may not approve, reject, release or silently waive a financial
   control.
2. **Deny unknown states.** An unrecognised state, missing reference, stale
   approval, failed audit or unavailable provider must fail closed.
3. **One transaction, then one outbox event.** Persist business state and its
   required audit together; dispatch external effects from a durable outbox
   after commit, with an idempotency key and retryable delivery.
4. **Four-eyes above a configurable threshold.** Standard AP practice is
   segregation of duties: the preparer, approver and payer are not the same
   person. The threshold is policy, not code.
5. **Fresh MFA for every financial decision.** This includes approver,
   finance_manager, ap_manager, payment_approver and custom roles with the same
   permissions. Owner/admin is not a proxy for “everyone who can approve”.
6. **Audit is part of the write.** If the audit row cannot be written, the
   business mutation must roll back. An event table is not a substitute for a
   required audit log.

## Recommended defaults by contract

| Unresolved contract | Default recommendation | Why |
|---|---|---|
| Approval submission | One transaction creates the workflow, steps, document AP state and audit; a post-commit outbox event starts dispatch. Require an idempotency key. | Prevents the current partial-workflow failure mode and duplicate submissions on retry. |
| AP prepare/run and reference processing | Durable job row keyed by document + input hash; worker derives org from the persisted document; retries are idempotent; provider calls happen after commit. | Makes retries safe and keeps tenant identity out of caller-supplied job payloads. |
| Exception resolve / waive | Resolve requires a reason code and evidence; waive requires an authorised human, MFA, a role/amount limit and a second approver above threshold. Never auto-waive. | A waiver is a financial decision, not a status edit. |
| Capture corrections in advanced/referenced state | Versioned/optimistic-lock update; material amount, vendor, bank, PO, tax or coding changes revoke downstream approval/coding; require reapproval. | Silent edits after approval defeat the control trail. |
| Coding approval | Human-only, MFA, segregation from the coder; material line/account/tax edits invalidate approval; no dispatch until approved. | Coding changes the ledger, so it has the same authority as invoice approval. |
| W-9 / bank-account change | Dual control plus an out-of-band call-back to a known contact; never email-only; block payment until verified; MFA and reason on every change. | Business-email-compromise and vendor-bank-change fraud are common AP loss events. |
| Payment release | Duplicate invoice/payment detection, sanctions/watchlist check, positive-pay or equivalent bank control where available, idempotent provider instruction, outbox retries, no automatic release. | Prevents duplicate payment and makes provider timeouts retry-safe. |
| Rule dimensions not yet supported | Explicitly deny unknown department/cost-centre/project/tax/reference values; do not silently drop them. | A dropped dimension can route a payment to the wrong approver. |
| Historical prohibited rule actions | Keep failing closed at routing; do not rewrite historical rows during a deployment; surface them for human cleanup. | A migration should not silently change financial history. |
| Audit retention / immutability | Append-only financial audit with a documented retention period (commonly seven years where applicable) and no update/delete path for ordinary roles. | Supports audit, dispute and regulatory needs without inventing a legal conclusion. |

## Threshold defaults

Use organisation-configurable policy with safe seeded values rather than
hard-coded literals. A defensible starting point:

- at least one human approval for every bill and every payment;
- two human approvals for new vendors, bank-account changes, payments above a
  configurable materiality threshold, and any high-risk/exception case;
- owner/admin override only with fresh MFA, a written reason, and an explicit
  override audit event;
- no self-approval, no preparer-approves-own-bill, and no approver-releases-own-
  payment;
- 0% amount tolerance for automatic match by default; any tolerance must be a
  named, audited policy with an expiry/review date.

The monetary threshold itself is commercial policy. The engineering contract
should require it to be configured, versioned and auditable, not inferred from a
role name or a global constant.

## Dispatch and failure defaults

- Use a transactional outbox for ERP sync, email, webhooks and provider calls.
- Mark an outbox row delivered only after a verified provider acknowledgement.
- Retry with exponential backoff and a dead-letter state; never retry a
  non-idempotent call without an idempotency key.
- Record the original request hash, attempt count, last error and final outcome.
- A failed dispatch does not roll back a committed human decision; it leaves the
  decision visible and the dispatch retryable.

## Explicitly not decided here

These recommendations do not settle product pricing, payment-rail selection,
specific provider contracts, legal retention periods, or customer-specific
approval limits. Those need product/legal approval. They do settle the safe
engineering default: no unresolved contract may be closed by enabling an
automatic financial approval, a partial write, or an unaudited direct table
mutation.
