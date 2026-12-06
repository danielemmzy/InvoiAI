# Ticket 26 — Xero write-back adapter (2026-12-04)

**Status: locally implemented and verified. Hosted Xero sandbox proof outstanding.**
Closes the locally actionable part of **INV-F04**. No real Xero organization was
contacted; no credentials were used.

## What was built

| File | Change |
|---|---|
| `backend/app/services/ap/provider/xero_provider.py` *(new)* | `XeroAccountingProvider` implementing `build_bill` / `submit_bill` / `find_bills` / `get_bill` plus the legacy contract methods |
| `backend/app/services/ap/provider/accounting_provider.py` | Factory returns Xero; Sage and unknown providers still raise `NotImplementedError` (no silent fallback) |
| `backend/app/integrations/xero/client.py` | `create_bill`, `update_bill`, `get_bill`, `find_bills_by_reference`, GUID `Idempotency-Key` normalisation, `where`-filter quoting |
| `backend/app/integrations/base/client.py` | `request_json()` for per-call headers (the `Idempotency-Key` case) |

### Payload

Built from the approved invoice only: `Type: ACCPAY`, `Contact.ContactID` from the
supplier's stored Xero contact, `Reference` from the invoice number, `Date` /
`DueDate` / `CurrencyCode`, `LineAmountTypes: Exclusive`, `Status: AUTHORISED`,
and one `LineItem` per approved document line with `AccountCode` from the coded
chart of accounts and `TaxType` from the approved tax mapping.

Reconciliation runs before any POST via `validate_financial_payload` (exact decimal
cents, floats refused): line amounts must equal the approved lines, lines must sum
to the subtotal, and subtotal + tax must equal the total.

**Fail-closed mappings (no invented policy):** an unmapped tax rate, an unlinked
supplier, a missing or inactive account, or a missing coding each raise
`XeroMappingError` before any request is made. The invoice stays approved and
exportable.

### Identity and safety

- Sync identity and the `Idempotency-Key` both derive from the durable sync key, so
  a retry of the same attempt replays instead of creating a second bill.
- The adapter performs no persistence and reports no success; settlement and the
  payment-readiness grant stay with `ticket25_*` RPCs.
- `Xero-tenant-id` comes from the connection row bound to the caller's
  organization; a missing/revoked/foreign connection raises
  `NoActiveAccountingProviderError` rather than falling back.

## Verification (`backend/tests/test_ticket26_xero_adapter.py`, 15 tests)

Stateful fake Xero over `httpx.MockTransport`; created bills survive the simulated
network failures, so duplicate behaviour is measured, not assumed.

| Scenario | Result |
|---|---|
| ACCPAY payload + tenant header + GUID idempotency key | PASS |
| Supplier / account / tax resolution, active-account enforcement | PASS |
| Missing tax mapping, unlinked supplier, inactive account | fail closed, zero requests |
| Repeated submission with the same key | one invoice |
| Failure *after* the bill was created | bill exists, reconciliation finds it, detail total matches |
| Timeout with a valid idempotency key | retry replays, still one invoice |
| Delayed lookup visibility | lookup empty then populated — never treated as proof of failure |
| Rate limiting (429) | surfaced, no invoice created |
| Binary-float money | refused |
| Query quoting / GUID normalisation | escaped and canonical |

## Hosted Xero sandbox acceptance procedure (not executed)

1. Create a Xero developer app; obtain a **Demo Company (Xero)** organization.
   Never use a real client ledger.
2. Connect with `XERO_REDIRECT_URI` pointing at the staging API; confirm the
   callback stores the tenant id and enforces OAuth state.
3. Import or hand-create one contact and two accounts (e.g. 400, 401) and one tax
   rate mapping for the invoice's rate; confirm they appear in
   `chart_of_accounts`, `vendors.external_ids.xero`, and
   `accounting_tax_code_mappings`.
4. Approve a synthetic GBP invoice whose lines are coded to those accounts and
   whose totals reconcile exactly. Record the `erp_sync_key`.
5. Run the worker; expect `succeeded` with an `ACCPAY` visible in the demo
   company carrying the same number, dates, currency, contact, account codes and
   total to the cent. `documents.ap_status` must be `payment_ready` only if the
   stored payment authorization is `authorized`.
6. Duplicate proof: re-run the worker for the same invoice, then force a timeout
   by blackholing egress between submit and response. Re-run and confirm the demo
   company still holds exactly one bill and the attempt records `succeeded` after
   reconciliation.
7. Mismatch proof: edit the demo bill total in Xero, then re-run; expect
   `ambiguous` with `payload_reconciliation_failed` and no second bill.
8. Revocation proof: revoke the app in Xero and re-run; expect a retryable
   `provider_unavailable`/authentication failure with the invoice still approved.
9. Cleanup: delete the created bills and the demo connection, then confirm no
   fixture rows remain (`erp_sync_attempts`, `documents.erp_bill_id`).

## Still open for full acceptance

1. The hosted sandbox run above, recorded with the bill ids and totals.
2. Xero rate-limit and refresh behaviour under real `429`/`401` responses
   (unit-tested with fakes only).
3. Xero chart-of-accounts import (Ticket 20) — deliberately not implemented here.
4. Supplier and PO imports for Xero remain on the existing sync classes.
