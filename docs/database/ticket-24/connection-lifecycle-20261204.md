# Ticket 24 — accounting connection lifecycle and synchronization binding (2026-12-04)

**Status: locally implemented for the binding/disconnect half; hosted OAuth and
sandbox verification outstanding.** No hosted accounting organization contacted.

## New requirement found and fixed: INV-F21

A synchronization intent recorded the provider and the external organization but
**not the connection**. Disconnecting or re-pointing a connection could therefore
leave an intent that would settle into a different external ledger. Corrected:

| Control | Implementation |
|---|---|
| Intent bound to a connection | `erp_sync_attempts.connection_id` (FK, `on delete restrict`) written by the enqueue |
| Enqueue refuses an unnamed connection | `A synchronization must name its accounting connection` |
| Foreign-tenant connection | resolved under `org_id`, so another tenant's connection id is "not found" |
| Provider mismatch or inactive | refused before any provider call |
| External-organization mismatch | the connection's `tenant_id`/`realm_id` must equal the payload target |
| Re-pointing an existing intent | a different `connection_id` for the same sync identity is refused |
| Disconnect while a claim is live | `ticket24_deactivate_connection` refuses (`A synchronization is in progress`) |
| Disconnect is audited | `integration.connection_deactivated` with provider + external org |
| Settlement after disconnect | refused (`The accounting connection is no longer active`) — no bill is attached |

## Files

- `backend/migrations/20261205_ticket25_z_connection_binding.sql` — additive; manifest updated.
  Renamed from `20261205_ticket24_connection_binding.sql` by INV-F45 so that
  lexical order equals dependency order (payload unchanged).
- `backend/app/services/ap/erp_sync_service.py` (`connection_id` on the intent and claim)
- `backend/app/workers/bill_sync_worker.py` (passes `provider.connection_id`)

## Verification (disposable PostgreSQL 17)

`backend/tests/test_ticket25_erp_sync_postgres.py` (25 tests total; the eight
Ticket 24 ones):

- intent records the authorized connection and audits it;
- enqueue without a connection is refused;
- a foreign-tenant connection is refused and writes nothing;
- a connection targeting another external organization is refused;
- an inactive connection cannot start a synchronization;
- disconnect is refused while a claim is live (and leaves `is_active=true`);
- disconnect is audited and refuses later settlement (no `erp_bill_id` written).

## Deliberately unchanged

- **Explicit selection policy.** The approved contract is "at most one active
  accounting connection per workspace; connecting another requires an explicit
  switch", and `get_accounting_provider()` fails closed with
  `AmbiguousAccountingProviderError` when more than one is active. No new
  selection policy was invented (that would need product approval); the failure
  mode is closed, not silent.
- **OAuth state/nonce/PKCE, token encryption, refresh rotation and revocation**
  are already covered by Ticket 8 evidence (`auth_v2` exchange/refresh) and Ticket
  4 callback tests. No change was made to them.

## Hosted gates

1. Xero Demo Company and QuickBooks sandbox connection, selection and switch.
2. Real revoked-credential and re-consent behaviour.
3. Concurrent refresh against a live provider.
4. Disconnect during an active worker run in a deployed environment.
