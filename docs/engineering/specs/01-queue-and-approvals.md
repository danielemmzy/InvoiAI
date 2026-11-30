# 01 — AP queue and approvals API

## Problem

AP work needs independently filterable invoice, exception and approval queues with clear assignment, overdue and history behavior. Stitch shows a combined work-queue surface, but the product contract must not turn that into a mixed-data endpoint.

## Current state — verified

FastAPI mounts under `/api/v2`. Invoice dashboard list is `GET /ap/dashboard/invoices`; exceptions have legacy `GET /ap/exceptions` and cursor-paginated `GET /ap/exceptions/queue`; approvals have legacy `GET /approvals`, `GET /approvals/overdue`, cursor-paginated `GET /approvals/queue`, `GET /approvals/document/{document_id}/history`, and `POST /approvals/{step_id}/decide`. `POST /ap/steps/{step_id}/claim` claims eligible group work. Queue repositories, cursor schemas, migrations and backend tests for pagination exist. Existing frontend wrappers still call legacy arrays in places. No general “escalate” or pending-step reassignment endpoint was found. Approval rules/groups are separate from approval decisions.

## Desired behavior and business rules

Keep three independently loaded collections. Each collection owns its filters, counts, cursor and empty state. A claim is an atomic assignment of an eligible unassigned group step to the caller; it does not decide/approve the invoice. Decision requires an authorized approver, valid pending state, required reason for rejection, segregation-of-duties checks and re-evaluation of critical-field version. The existing overdue handler compares a non-null approval-step `due_date` to current UTC time; steps without a due date are not overdue. No configurable SLA policy/API was found. `APApprovalBridge` currently assigns the first AP approval step a fixed due date of workflow creation +2 days and sets workflow `escalation_due` to +3 days; the scheduled escalation worker runs every 15 minutes but its repository selects pending steps where step `due_date` is before now, then marks the step `ESCALATED` and notifies the existing approver. It does not reassign to another approver. The worker does not use the workflow `escalation_due` field in this selection. Generic workflow creation allows nullable dates. Payment approval workflows set workflow dates (+2/+3 days) but the payment approval step creation currently omits step `due_date`; this may leave those steps out of step-level overdue/escalation processing. Treat this as a behavior mismatch requiring a regression test and policy decision, not as configurable SLA support. Human decisions only. History is append-only and actor-attributed.

## Workflow

Client loads invoice, exception and approval pages separately; opens the relevant invoice; claims a group step if eligible; reviews current invoice version and evidence; submits approve/reject; receives the authoritative resulting state and refreshes the relevant views/history. Conflicts return current state without silently applying a stale decision.

## API contract

**Verified:** retain the endpoints listed above. Queue parameters use existing cursor schemas, bounded `limit`, stable sort and allowlisted filters; inspect schemas as contract authority. Decision body is the existing decision schema. Do not add an aggregator.

**Proposed only if gaps remain after contract verification:** `POST /approvals/{step_id}/reassign` with `{assignee_id, reason, expected_version}` and an explicit permission/SOD rule, only if direct reassignment is confirmed as a product requirement. Do not equate delegation with reassignment. No escalation mutation is proposed absent policy.

Responses should include item state, relevant invoice identifiers and current cursor metadata; decision responses include resulting step/document status and version. Define stable codes for `step_not_pending`, `claim_conflict`, `self_approval_forbidden`, `stale_invoice_version`, and `reason_required`.

## Data, permissions and tenancy

Existing approval step/group/rule/history models and org-scoped repositories are reused. New persisted approval data is not justified unless audit confirms history or version fields are absent. Claim/decide are capability-checked server-side; group members may claim eligible group steps; only authorized approvers may decide. Admin may configure rules, not bypass the decision policy. Every join and update includes org scope and resource ownership; RLS provides defense in depth.

## Failure, audit and tests

Handle concurrent claim/decision with transaction or compare-and-set; retries must not create duplicate history. Provider/database outage leaves work pending and returns retryable error. Record claim, reassignment (if approved), decision, reason, previous/new state, actor, timestamp, invoice version and request correlation ID. Tests: cursor stability/ties, empty pages, filters, overdue boundary, tenant crossing, group membership, role/SOD denial, concurrent claim, duplicate decision, stale invoice reapproval, reason validation, append-only history, and regression for legacy response contracts.

## Dependencies and out of scope

Depends on cross-cutting integrity spec and existing approval rules/groups. Cross-reference Ticket 23. No universal queue API, autonomous approval, invented SLA/escalation policy, frontend changes or auth UI work.
