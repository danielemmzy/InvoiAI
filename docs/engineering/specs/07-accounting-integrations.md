# 07 — Accounting integrations, write-back and recovery

## Problem

Approved bills must reach only a customer-selected, supported accounting provider with idempotency, visible errors and safe recovery. Stitch shows providers and operations states that may exceed verified source support.

## Current state — verified

`/integrations` lists connections; connect/callback routes exist for QuickBooks Online and Xero; vendor sync and disconnect exist. AP has a create-bill route. There are no generic sync history/log, retry, reconciliation, or sync-progress query endpoints in the audited router set. No Sage, SAP or NetSuite router implementation was found. Provider service behavior and actual credentials/sandbox success are not established by source review. The approved provider scope is Xero, QuickBooks Online and Sage Accounting; Sage implementation and trial-business evidence remain outstanding under ADR 0001.

## Desired behavior and rules

Only the provider set approved in the roadmap decision may be enabled. Manual AP remains usable without a connection. Provider remains source of truth for connected POs. Bill creation only follows final authorized human approval and current invoice version; provider errors never produce “synced” state. Use provider-specific capability/market/currency support; do not silently convert currency. No bank, payment, sanctions, tax-compliance or general-ledger scope. Retries must be idempotent and duplicate-safe.

## Workflow and API contract

Connect approved provider → record tenant/provider connection and scopes → sync suppliers/COA/optional POs → user reviews coding → approved bill write-back → persist external ID and attempt outcome → recover with safe retry or manual reconciliation. OAuth callbacks validate state/tenant and do not leak credentials.

**Verified:** `/integrations`, existing provider connect/callback, vendor sync, disconnect, AP create-bill route.

**Proposed:** `GET /integrations/{connection_id}/sync-runs` cursor list; `GET /integrations/{connection_id}/sync-runs/{run_id}`; `POST /integrations/{connection_id}/sync-runs/{run_id}/retry` (or document-specific retry); `GET /ap/documents/{id}/accounting-sync`; provider-neutral job IDs but provider-specific result/error details. Add only after the approved provider set and existing service contracts are confirmed. Retry accepts idempotency key and expected invoice version, rejects stale/duplicate posted bill, and returns queued/current state. Keep sync execution asynchronous and expose `queued|running|succeeded|failed|needs_review` with timestamps and safe provider error codes.

## Data, permissions and tenancy

Reuse integration connection, sync job/log and document external reference if present. If absent, propose append-only sync attempts with provider, entity, idempotency key, external ID, status, sanitized error, timestamps and correlation ID. Admin connects/disconnects; AP operator may request sync/retry; only approved invoice may write bill. Encrypt tokens and keep them out of API responses/logs. Enforce org and connection ownership at every lookup.

## Failure, audit and tests

Timeout after provider accepted write must reconcile by idempotency/external reference before retry. Partial supplier/account sync remains itemized; no false all-success. Reauthorization errors stop retry and request admin action. Audit connect/disconnect, provider scopes (nonsecret), sync attempts, outcomes, retry actor/reason and external reference. Test OAuth state replay, token redaction, duplicate-bill prevention, timeout-after-acceptance, rate limits, partial imports, currency unsupported, stale invoice, tenant isolation and provider contract tests against verified sandbox/provider docs.

## Dependencies and out of scope

Depends on specs 02, 04, 06 and 10. Provider scope is approved; enablement remains gated on provider-specific implementation and test evidence. Cross-reference Tickets 24–30. No unsupported ERP providers, global sync button without defined semantics, payment endpoints, provider secrets in logs or UI implementation.
