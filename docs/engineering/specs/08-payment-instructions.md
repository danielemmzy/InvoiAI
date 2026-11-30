# 08 — Payment instruction preparation and tracking

## Problem

Customers need exportable instructions and manually reported status after AP approval, without InvoiAI holding funds or executing a transfer.

## Current state — verified

Payment queue/evaluate/override and instruction create/list/events/cancel/reconcile routes exist under AP workflow; payment lifecycle service/repository and migration provide append-only transition events and idempotency constraints. A scheduled payment worker and webhook/provider abstractions are present. This implementation surface can exceed roadmap scope: the approved product boundary is instruction preparation, CSV/printable output, and customer-reported status only; actual live provider behavior is not established. No transfer execution is authorized.

## Desired behavior and rules

Only a human may authorize an instruction/approval; AI does not approve. Preparation/export and customer-reported status are distinct states. Status must be labeled unverified/customer-reported. A webhook/provider route may not be used to initiate or confirm a money movement in MVP. Store no bank credentials, routing secrets or unnecessary account data. Payment instruction preparation does not imply payment approval by the bank or settlement.

## Workflow and API contract

Approved bill → prepare instruction → validate supplier/payment metadata and amount/currency → human approval where configured → export CSV/printable PDF → authorized user records customer-reported status and optional external reference → immutable event history. Existing endpoints must be reviewed against this reduced capability; disable or guard any provider execution/webhook path unless an approved provider boundary explicitly allows status-only inbound updates.

**Verified:** list/create/events/cancel/reconcile plus payment authorization queue/evaluate/override.

**Proposed:** no new route unless existing reconciliation cannot record a customer-reported status with actor, timestamp, reference and source. If needed: `POST /ap/payments/instructions/{id}/reported-status` with `{status, effective_at, external_reference?, reason, idempotency_key}`; response explicitly sets `source=customer_reported` and `verified=false`. Export must be deterministic and audit its contents. Keep current statuses only after comparing enum/service transitions to the product boundary.

## Data, permissions and tenancy

Reuse instruction and event models after verifying forbidden provider fields/routes. Preserve organization, invoice, amount, currency, schedule, status, actor and source. Finance operator prepares/exports; designated human approver approves; authorized finance user reports status. Segregation-of-duties applies. Never accept client-supplied org ID or trust unscoped document/instruction IDs.

## Failure, audit and tests

Idempotent retries cannot create duplicate instruction/export records. Stale invoice changes invalidate an unexecuted instruction as policy specifies. Cancellation is audited and does not reverse money movement. Audit prepared/exported/status-reported/cancelled events with actor/source/reason; never claim external confirmation absent verified evidence. Test boundary preventing transfer calls, customer-reported label, role/SOD, amount/currency integrity, duplicate requests, replayed webhooks, tenant isolation, event immutability and old provider pathways disabled in production configuration.

## Dependencies and out of scope

Depends on specs 02, 07 and 10. Cross-reference Ticket 31. No custody, execution, banking integration, SEPA/XML transfer file, sanctions checks, beneficiary verification, remittance matching or independently verified “paid” status.
