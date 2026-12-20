# Batch 5 — Billing frame attribution

Screen: `/dashboard/billing` (`frontend/src/components/stitch/billing/BillingStitch.tsx`)
Composition transcribed from the approved frame `3c87f02a4f764030b2e6d68233ac2148`.

| Frame registered | Reference | Reference draws | Resolution |
| --- | --- | --- | --- |
| `billing-default` | `3c87f02a…` | header, provisional banner, subscription + usage cards, cycle table | transcribed |
| `billing-loading` | `01b2cf65…` | pending read of subscription/usage | transcribed |
| `billing-error` | `0c88a168…` | billing service unreachable | transcribed |
| `billing-enterprise-managed` | `2fd5a951…` | single centred card, no banner, no plan comparison | transcribed |
| `billing-limit-reached` | `f7c707df…` | exhausted allowance on the usage-detail composition | state evidence only, inside the BIL-01 composition |

Approved Billing references that are **separate compositions**, not states of this route, and are
therefore not claimed or captured here:

| Reference | Draws | Why not captured |
| --- | --- | --- |
| `ab17a00e…` | usage overview variant with plan summary | different composition; no additional state |
| `92b4566a…`, `3476de74…` | Current Subscription Overview / Plan Details pages | separate sub-page surfaces, not this route |
| `2049def5…`, `5ad4042e…` | Usage Summary / Usage Details pages | no usage-detail contract (per-page OCR, seats, per-period history) in the client API |
| `0b410bbf…` | Billing History (Provisional) | no billing-history, invoice-download or payment-method contract |

### Data honesty (unchanged by this batch)

- Enterprise-managed is derived from *plan identity + absence of the Stripe subscription row*.
  The deployed `GET /billing/subscription` always returns a `usage` object, so usage counters are
  never treated as evidence of a billing record.
- Upgrade / cancel controls are gated on the `billing:manage` grant, which the backend role map
  gives to `owner` only; other roles see a read-only plan view and the server stays authoritative.
- The allowance-exhausted banner states the real backend behaviour (`usage_service` refuses new
  document reservations in that state); nothing is charged and no payment is attempted.
