# Ticket 4 — exact contracts still requiring a decision

2026-12-03. AC7 is the only criterion whose remaining work is *not* an
infrastructure gate. Four AP mutation flows are deliberately unavailable
(`409`) because the audited atomic contract they need does not exist yet. This
document states the smallest decision required for each, in the order that
unblocks the most work, and records what is already proven locally.

Nothing here changes product behaviour. No route was enabled by this session.

## What is already proven locally

| Behaviour | Evidence |
|---|---|
| Submission refuses before any workflow/state/dispatch side effect; owned, foreign and random ids share one 409 `AP_SUBMISSION_CONTRACT_UNAVAILABLE` | `tests/test_ticket4_submission_contract_gate.py`, extended by `test_ticket4_ac7_deferred_contract_gates.py` |
| Coding approval refuses with 409 `CODING_APPROVAL_ROUTING_UNAVAILABLE` before routing/state | `test_ticket4_ac7_deferred_contract_gates.py` |
| Exception resolve **and** waive refuse with 409 `AP_EXCEPTION_WORKFLOW_UNAVAILABLE` before any exception lookup, and foreign/missing ids are identical | `test_ticket4_ac7_deferred_contract_gates.py` |
| Deferred supplier document request / bank change refuse with 403 before any repository access | `tests/test_ticket4_vendor_controls_security.py` |
| Payment lifecycle writes one durable `payment_instruction_events` row in the transition transaction and deliberately does not duplicate it into `audit_logs`; the two new query indexes are proven on a disposable cluster | `tests/test_ticket4_ac7_payment_instruction.py`, `tests/test_ticket4_payment_event_indexes.py`, `migrations/20261202_ticket4_zz_payment_event_audit.sql` |
| An ambiguous bill-sync failure adopts the provider-persisted ERP id instead of creating a second bill | `test_ticket4_ac7_deferred_contract_gates.py::test_bill_sync_adopts_a_provider_bill_after_an_ambiguous_failure` |
| No worker can auto-approve or auto-reject a financial document | `tests/test_ticket4_human_decisions.py` |

## Payment audit-event consistency (investigated, decided in-repo)

`payment_instruction_events` is the AC7 durable audit event for payment status
changes. `transition_payment_instruction_with_event` updates the instruction and
appends the event in one transaction; a parallel `audit_logs` row is
intentionally not written, because two competing trails for the same transition
is worse than one authoritative one. The table carries `org_id`, `actor_id`,
`from_status`, `to_status`, `reason`, and `created_at`, plus
`(org_id, actor_id, created_at DESC)` and `(org_id, to_status, created_at DESC)`
indexes. **Decision needed only if the product owner wants a second,
`audit_logs`-only view of payments** — that is a reporting requirement, not a
security defect, and it would duplicate the trail.

## Decision 1 — approval submission (blocks the most value)

**Question:** may approval submission be modelled as "Python builds the routing
plan, PostgreSQL persists it atomically"?

If yes, the contract is:

```
ticket4_submit_ap_for_approval(
  p_org_id uuid, p_document_id uuid, p_actor_id uuid, p_plan jsonb
) returns jsonb
```

In one transaction it must: assert the caller (`ticket4_assert_caller`,
`finance:manage`); lock the document and re-check `ap_status='coding'`,
`gl_coding_status in ('auto_coded','approved')`, no open exception, every line
coded, an analysis row present; verify each planned approver is an active
member of the same organisation (and, if the plan names a group/authority, that
the group or authority row is same-org and active); insert the workflow, its
steps and their history rows; move the document to `awaiting_approval`; write
one audit row. Replay with the same plan must return the existing workflow, not
create a second. A rejected plan must roll back entirely.

**Alternative if no:** keep submission unavailable and remove the route from the
product surface — but then AP cannot reach approval at all, which is not a
Ticket 4 defect to paper over.

**Why it needs a decision:** the routing plan is currently computed by
`APRoutingEngine` in Python. Passing it to SQL fixes where validation authority
lives. Either choice is defensible; only one is your product intent.

## Decision 2 — exception resolution and waiver

**Question:** who may waive an AP exception, and what evidence must a waiver
carry?

Minimum contract implied by the existing `409`: one audited transaction that
(a) re-runs the check that raised the exception against the current document
version, (b) records the resolution or waiver with the actor, reason and the
version checked, and (c) enqueues exactly one recheck job bound to that version
if the check cannot be completed synchronously. A waiver additionally needs:

1. the permission that may waive (today only `finance:manage` gates the route),
2. whether fresh MFA is required (consistent with human financial decisions),
3. whether a written reason is mandatory (route currently accepts `note: ""`),
4. whether the amount/type limits from the approval policy apply.

Those four are product policy. Without them, implementing a waiver would invent
authority rules.

## Decision 3 — dispatch/reset of an in-progress AP run

**Question:** is "changing the matching context restarts the run" the intended
semantic, and may a stale in-progress run be reclaimed automatically?

The code already resets progress only when `match_mode`/PO/receipt change and
refuses to redispatch a non-stale in-progress row
(`app/routers/ap.py`, `ap_recovery_lease_seconds`). What is unresolved is
whether a *reset* must also invalidate prior coding, exceptions and audit
attribution, or preserve them. Preserving them requires a version column on the
document run; invalidating them is destructive and needs explicit approval.

## Decision 4 — durable provider handoff beyond bill sync

**Question:** which provider effects are in scope for Ticket 4?

Bill creation already has claim/adopt behaviour. Payment execution, bank-change
verification and supplier document requests are explicitly disabled
(`VendorControlsService` returns 403 unconditionally). Enabling any of them
requires: an idempotency key persisted before the external call, an outbox row
with retry/backoff, an ambiguous-outcome hold (never auto-retry a possibly
accepted transfer), and a reconciliation read. The shape is clear; the scope is
a product decision, and it must not be activated merely to close AC7.

## Smallest path

1. Answer Decision 1 (submission). It is the only one that unblocks a user
   journey that currently dead-ends.
2. Answer the four sub-questions in Decision 2 if waiver is in scope for this
   release; otherwise resolve-only is implementable once the recheck job
   contract exists.
3. Decisions 3 and 4 can stay open without blocking AC1–AC6, AC8 or the
   staging rollout, provided the disabled routes remain disabled.
