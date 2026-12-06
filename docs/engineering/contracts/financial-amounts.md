# Financial amounts on the wire

Money in this product is never a `float`. The frontend must treat every amount as either a
**string containing a decimal** or `null`, and must never do arithmetic on `Number(value)`
beyond display.

## 1. What the backend sends

| Field | Wire type | Example |
|---|---|---|
| `total_amount`, `subtotal`, `tax_amount`, `discount_amount`, `amount_paid`, `amount_due` | `string \| null` | `"1250.00"` |
| `total_quantity` | `string \| null` | `"12.000"` |
| `tax_rate` | `string \| null` | `"20.00"` |
| `currency` | `string \| null` | `"GBP"` |
| `unit_price`, `quantity`, line `amount` | `string \| null` | `"4.25"`, `"3"` |

Decoding path: PostgreSQL `numeric` → asyncpg/PostgREST JSON → **decimal string** → Pydantic
`Decimal` → serialized as a **string**. The value is never routed through a binary float, so
`0.1 + 0.2` style error cannot enter a stored amount through this boundary
(`app/services/ap/money.py`, INV-F49).

## 2. Rules the client must follow

1. **Never `parseFloat` an amount for computation.** If the UI must sum, add or compare, do it
   with a decimal library (`decimal.js`, `big.js`) on the string.
2. **Distinguish `null` from `"0"`.** `null` means "not known / not extracted yet". `"0"` means
   zero, and zero is a real amount (a credit note, a fully discounted line). A three-way match
   treats them differently.
3. **Do not assume two decimal places.** Currencies differ and quantities are not money:
   `"12.000"`, `"0.5"`, `"1250.00"` are all valid. Format with `Intl.NumberFormat` using the
   document's `currency` and the server's value as the source of truth.
4. **Never round for submission.** Send back exactly what the user entered where the API accepts
   a correction; the server validates against its own precision.
5. **Currency is per document.** Do not mix currencies in a total. A supplier statement may
   contain more than one currency; it reports per currency rather than converting silently.

## 3. Where precision is enforced

| Boundary | Enforcement |
|---|---|
| Wire → model | `app/services/ap/money.py` accepts `Decimal`, an exact decimal string, or a float only if it round-trips through `repr()` with ≤15 significant digits; binary noise, booleans and NaN are refused |
| Approval digest | SHA-256 over canonical `str(Decimal)` amounts — a wire-level rounding change alters the digest and is refused |
| ERP payload | built from the stored `Decimal` values, never from floats |
| Reporting totals | summed in SQL `numeric`, returned as strings |

## 4. Known client-visible consequences

* A JSON number for an amount is a contract violation: if you see one, report it rather than
  coercing it.
* `total_amount: null` on a document means extraction has not produced a trustworthy value.
  The UI must show "not extracted", and the document cannot be approved in that state.
