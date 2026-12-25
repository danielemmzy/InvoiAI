# Deterministic three-way matching test pack

Source: `frontend/tests/fixtures/threeWayMatchingPack.ts` (data) and
`frontend/src/lib/threeWayMatchingPack.test.ts` (consistency tests).

Five synthetic purchase orders, five goods receipts and five supplier invoices.
Every document carries the label **TEST DATA — synthetic, not a real supplier
document** and a `TD-` reference. Currency is GBP throughout. All arithmetic is
consistent: `line.amount = qty × unit_price`, `subtotal = Σ lines`,
`tax = subtotal × 20%`, `total = subtotal + tax`.

## Manifest — which invoice, PO and receipt belong together

| Scenario | Supplier | Purchase order | Goods receipt | Invoice | Three-way match | Expected outcome |
| --- | --- | --- | --- | --- | --- | --- |
| A | TD-SUP-A | TD-PO-1001 | TD-GRN-1001 | TD-INV-1001 | yes | `matched_exactly` |
| B | TD-SUP-B | TD-PO-1002 | TD-GRN-1002 | TD-INV-1002 | no | `receipt_shortfall_full_invoice` |
| C | TD-SUP-C | TD-PO-1003 | TD-GRN-1003 | TD-INV-1003 | no | `unit_price_variance` |
| D | TD-SUP-D | TD-PO-1004 | TD-GRN-1004 | TD-INV-1004 | no | `quantity_variance` |
| E | TD-SUP-E | TD-PO-1005 | TD-GRN-1005 (voided) | TD-INV-1005 | no | `missing_or_conflicting_evidence` |

## Scenario detail

**A — exact three-way match.** 10 × 125.00 = 1,250.00; tax 250.00; total 1,500.00.
Receipt accepted 10. Invoice identical to the order. No exception is fabricated.

**B — partial delivery, invoice covers the full order.** Order 20 × 480.00 =
9,600.00; tax 1,920.00; total 11,520.00. Receipt accepted 12 (value 5,760.00),
8 outstanding. Invoice bills all 20. Net difference 3,840.00, quantity difference 8.

**C — invoice unit-price discrepancy.** Order 5 × 210.00 = 1,050.00; tax 210.00;
total 1,260.00. Receipt accepted 5. Invoice bills 5 × 218.00 = 1,090.00; tax 218.00;
total 1,308.00. Unit difference 8.00, net 40.00, gross 48.00.

**D — invoice and receipt quantity discrepancy.** Order 8 × 95.00 = 760.00; tax
152.00; total 912.00. Receipt accepted 8. Invoice bills 10 units: 950.00 + 190.00
= 1,140.00. Quantity difference 2, net 190.00.

**E — missing or conflicting matching evidence.** Order 3 × 640.00 = 1,920.00;
tax 384.00; total 2,304.00. The receipt is **voided** (accepted value 0) — a voided
receipt is not accepted delivery. No three-way match may be reported and no value
is inferred from it.

## How these are used

The pack is importable by node tests and Playwright specs. The consistency test
proves the arithmetic, identity and manifest. Browser-side execution against the
real AP interface was **not** run in this session (see the evidence note in
`V3_PROGRESS.md`).
