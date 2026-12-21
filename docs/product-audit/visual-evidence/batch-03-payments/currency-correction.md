# Mixed-currency display correction — Payments (Batch 2 defect closure)

Closes the defect Kevin confirmed by inspecting the published Payments source: amounts were summed
across currencies and the result was labelled with the first currency returned. A USD voucher in a
EUR queue was added into a figure displayed as EUR.

## Defect locations (verified against `9620eae`)

| Location | Defect |
|---|---|
| `PaymentsStitch.tsx` 115–133 | four KPI values summed every row regardless of currency |
| `PaymentsStitch.tsx` 300–318 | KPI values and the selected-voucher total labelled with `currencies[0]` |
| `PaymentsStitch.tsx` 897–925 | SEPA batch dialog summed the payload and stamped one currency on it |
| `PaymentExceptionsStitch.tsx` 48–54 | triage card aggregates summed across currencies |

## Correction (display only)

New pure module `src/lib/paymentCurrency.ts`:

- `totalsByCurrency(rows, fallback)` — groups by normalised currency code and sums each group alone;
  rows without an amount are counted in `count` and in `missing` but never added.
- `formatCurrencyTotals(rows, format, fallback)` — one amount for a single currency, one amount per
  currency joined by ` + ` for a mixed set, `—` for an empty set.
- `isMixedCurrency`, `singleCurrency`, `currencyScopeNote`.

Nothing is converted: no FX rate, no reporting-currency override, no conversion contract exists in this
release. A mixed set is reported as separate totals, which is what the contract supports.

Applied to:

- the four KPI cards (values, and a foot note naming the currency scope only when mixed),
- the selected-voucher total,
- the SEPA batch dialog total and its "Batch currency" line (one pain.001 message per currency),
- the four banking-exception triage cards and their currency pill.

`PaymentQueueRow.currency` is now propagated as `string | null` into the batch dialog so a row with no
currency cannot silently borrow another row's code.

Unchanged and asserted: financial MFA/authorization gating (`payments:authorize`), the idempotency key
on the manual-status write, the confirmation dialog, the duplicate-submit guard and the gated payment
export.

## Evidence

Unit: `src/lib/paymentCurrency.test.ts` — 6/6 pass (single, mixed, empty, missing amounts, scope note,
case-normalised codes). Added to the `npm test` file list; suite 73 → 79.

Browser, against a production build (`next start -p 3155`):

```
node tests/visual/currency-check.mjs --base=http://127.0.0.1:3155
```

12/12 checks pass across the four required states:

| State | Fixture | Asserted |
|---|---|---|
| mixed | frame queue (EUR × 19, USD × 1) | KPI shows both codes joined by ` + `, never the 25-row cross-currency sum; scope note present; selected total of an EUR + USD row pair is separated |
| single | queue settled to EUR | KPI equals the authoritative authorized EUR sum exactly; no separator, no scope note |
| empty | no queue rows | KPI renders `—`, never a zero amount |
| selected rows | two rows of different currency | selected total separates the currencies |
| exceptions, mixed | frame queue | blocked aggregate equals the authoritative EUR figure; ready aggregate separates EUR and USD; currency pill counts the currencies |

Frame recaptures after the correction (identical % is the raw Stitch comparison, not acceptance):

| Frame | Before | After | Mean abs Δ | Unmatched px |
|---|---|---|---|---|
| pay-instructions-desktop | 70.886 | 70.098 | 13.236 | 0 |
| pay-banking-exceptions | 13.029 | 13.373 | 47.767 | 0 |
| pay-sepa-export-modal | 27.956 | 30.691 | 39.929 | 0 |

The payments frames move by ~0.8 pp because the KPI strip now prints two amounts where the reference
draws one. That movement is the correction, not a regression.

## Not covered

- No FX conversion or reporting-currency consolidation is claimed; that needs a backend conversion
  contract.
- Browser evidence here is fixture-backed display verification, not authenticated backend acceptance.
