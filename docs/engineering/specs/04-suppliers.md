# 04 — Supplier master and statement workflow APIs

## Problem

AP needs a tenant-owned supplier record with safe changes, invoice relationships, and clear compliance/blocked status. A Stitch statement reconciliation screen does not prove the product has a statement import/reconciliation requirement.

## Current state — verified

`/vendors` supports list/create/detail/patch/delete, preferred/blocked lists and block/unblock/preferred operations. `GET /vendors/{id}/statement` is read-only. AP workflow exposes vendor document requests and a `verify-bank-change` action, but no verified external bank verification provider was found; this name must not be presented as actual bank verification. Vendor and credit services exist. No statement upload/import/reconciliation mutation endpoint was found.

## Desired behavior and rules

Maintain one canonical supplier master per tenant with stable external IDs where connected; preserve historical invoice references when a supplier is deactivated. Blocked/held means the AP workflow prevents new processing/approval as policy defines; it must not assert sanctions or external compliance screening. Bank detail changes are sensitive; without verified provider evidence, “verified” can only mean an authorized internal review. Supplier self-service is excluded.

## Workflow and API contract

Existing CRUD remains the verified baseline. Define validation for normalized name, email, currency/payment terms and external reference; enforce duplicate warnings without silently merging. Proposed `GET /vendors/{id}/change-history` only if existing audit history is not queryable. Proposed statement import/reconciliation APIs are deferred pending product decision; do not infer them from `GET /statement`.

All mutations return current supplier version; sensitive fields require reason and step-up/role policy already defined by the application. Stable errors cover duplicate candidate, blocked supplier, stale edit and invalid external reference.

## Data, permissions and tenancy

Reuse vendor records, document references, integration IDs and audit events. Admin maintains supplier master; reviewer can select/correct vendor on invoice; only explicitly authorized finance/admin role changes sensitive payment metadata. All lookups are org-scoped; provider IDs unique per org/provider.

## Failure, audit and tests

Provider import outage leaves local master intact and records sync failure. Deactivation never cascades invoice history. Audit create/update/deactivate/block/unblock/preferred and sensitive field changes with before/after redacted values. Test duplicate races, tenant crossing, role denial, blocked-vendor workflow enforcement, linked invoice retention, provider ID collision, statement read permission and absence of unsupported “verified” claims.

## Dependencies and out of scope

Depends on spec 07 for external supplier sync and spec 10. Cross-reference Ticket 19. Supplier portal, statement ledger reconciliation, sanctions screening, bank verification and tax/VIES claims are out of scope unless explicitly approved and supported.
