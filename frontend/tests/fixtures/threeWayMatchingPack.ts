/**
 * Deterministic three-way matching test pack.
 *
 * Five synthetic purchase orders, five goods receipts and five supplier invoices
 * for exercised three-way matching. Every document is labelled TEST DATA, uses
 * non-production references (`TD-` prefix) and synthetic supplier identities, and
 * its arithmetic is internally consistent:
 *
 *   line.amount = quantity × unit_price
 *   subtotal    = Σ line.amount
 *   tax         = subtotal × tax_rate
 *   total       = subtotal + tax
 *
 * Currency is GBP throughout so no cross-currency assumption is implied. These are
 * fixtures: they demonstrate the expected accounting outcome of each scenario and
 * are never uploaded to a production environment or a real provider.
 */

export const TEST_DATA_LABEL = "TEST DATA — synthetic, not a real supplier document";

export interface PackSupplier {
  id: string;
  name: string;
  currency: "GBP";
  /** Marked on every rendered document so a screenshot can never be mistaken for live data. */
  label: typeof TEST_DATA_LABEL;
}

export interface PackLine {
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface PackDocumentBase {
  reference: string;
  supplier_id: string;
  currency: "GBP";
  label: typeof TEST_DATA_LABEL;
}

export interface PackPurchaseOrder extends PackDocumentBase {
  kind: "purchase_order";
  lines: PackLine[];
  subtotal: number;
  tax_rate: number;
  tax: number;
  total: number;
  issued_date: string;
  status: "open";
}

export interface PackReceiptLine {
  description: string;
  accepted: number;
  rejected: number;
}

export interface PackGoodsReceipt extends PackDocumentBase {
  kind: "goods_receipt";
  purchase_order_reference: string;
  lines: PackReceiptLine[];
  /** Value of the accepted quantity at the PO unit price. */
  accepted_value: number;
  status: "received" | "voided";
}

export interface PackInvoice extends PackDocumentBase {
  kind: "invoice";
  invoice_number: string;
  purchase_order_reference: string | null;
  lines: PackLine[];
  subtotal: number;
  tax_rate: number;
  tax: number;
  total: number;
  invoice_date: string;
}

export type ExpectedMatchOutcome =
  | "matched_exactly"
  | "receipt_shortfall_full_invoice"
  | "unit_price_variance"
  | "quantity_variance"
  | "missing_or_conflicting_evidence";

export interface PackScenario {
  id: "A" | "B" | "C" | "D" | "E";
  title: string;
  purchase_order: PackPurchaseOrder;
  goods_receipt: PackGoodsReceipt | null;
  invoice: PackInvoice;
  expected: {
    outcome: ExpectedMatchOutcome;
    /** True only when the three documents agree on quantity, price, tax and total. */
    three_way_match: boolean;
    /** Null when nothing is wrong, otherwise the amount of the discrepancy, if any. */
    net_difference: number | null;
    unit_price_difference: number | null;
    quantity_difference: number | null;
    description: string;
    /** What a reviewer should do next — never a financial action taken by the UI. */
    next_action: string;
  };
}

export interface PackManifestEntry {
  scenario: PackScenario["id"];
  supplier_id: string;
  purchase_order: string;
  goods_receipt: string | null;
  invoice: string;
  three_way_match: boolean;
  outcome: ExpectedMatchOutcome;
}

const SUPPLIERS: PackSupplier[] = [
  { id: "TD-SUP-A", name: "TEST DATA Harbour Line Supplies Ltd", currency: "GBP", label: TEST_DATA_LABEL },
  { id: "TD-SUP-B", name: "TEST DATA Ridgeway Components Ltd", currency: "GBP", label: TEST_DATA_LABEL },
  { id: "TD-SUP-C", name: "TEST DATA Meridian Packaging Ltd", currency: "GBP", label: TEST_DATA_LABEL },
  { id: "TD-SUP-D", name: "TEST DATA Ashcroft Tooling Ltd", currency: "GBP", label: TEST_DATA_LABEL },
  { id: "TD-SUP-E", name: "TEST DATA Lantern Chemical Ltd", currency: "GBP", label: TEST_DATA_LABEL },
];

/** Round to the currency minor unit without binary floating-point drift. */
export function minor(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeDocTotals(lines: PackLine[], taxRate: number) {
  const subtotal = minor(lines.reduce((sum, line) => sum + line.amount, 0));
  const tax = minor(subtotal * taxRate);
  return { subtotal, tax, total: minor(subtotal + tax) };
}

function line(description: string, quantity: number, unitPrice: number): PackLine {
  return { description, quantity, unit_price: unitPrice, amount: minor(quantity * unitPrice) };
}

function po(
  reference: string,
  supplierId: string,
  lines: PackLine[],
  issued: string,
): PackPurchaseOrder {
  const totals = computeDocTotals(lines, 0.2);
  return {
    kind: "purchase_order",
    reference,
    supplier_id: supplierId,
    currency: "GBP",
    label: TEST_DATA_LABEL,
    lines,
    tax_rate: 0.2,
    ...totals,
    issued_date: issued,
    status: "open",
  };
}

function receipt(
  reference: string,
  supplierId: string,
  poReference: string,
  accepted: number,
  unitPrice: number,
  options: { rejected?: number; status?: "received" | "voided"; description?: string } = {},
): PackGoodsReceipt {
  return {
    kind: "goods_receipt",
    reference,
    supplier_id: supplierId,
    purchase_order_reference: poReference,
    currency: "GBP",
    label: TEST_DATA_LABEL,
    lines: [
      {
        description: options.description ?? "Accepted goods",
        accepted,
        rejected: options.rejected ?? 0,
      },
    ],
    accepted_value: minor(accepted * unitPrice),
    status: options.status ?? "received",
  };
}

function invoice(
  invoiceNumber: string,
  supplierId: string,
  poReference: string | null,
  lines: PackLine[],
  invoiceDate: string,
): PackInvoice {
  const totals = computeDocTotals(lines, 0.2);
  return {
    kind: "invoice",
    reference: invoiceNumber,
    invoice_number: invoiceNumber,
    supplier_id: supplierId,
    purchase_order_reference: poReference,
    currency: "GBP",
    label: TEST_DATA_LABEL,
    lines,
    tax_rate: 0.2,
    ...totals,
    invoice_date: invoiceDate,
  };
}

/**
 * The five controlled scenarios.
 *
 * A — exact three-way match: PO, receipt and invoice agree on quantity, price, tax and total.
 * B — partial delivery with an invoice covering the full order (invoiced not received).
 * C — invoice unit-price discrepancy on a fully received order.
 * D — invoice quantity exceeds both the purchase order and the receipt.
 * E — matching evidence is missing or conflicting (voided receipt): no three-way match.
 */
export const MATCHING_PACK: PackScenario[] = [
  {
    id: "A",
    title: "Exact three-way match",
    purchase_order: po("TD-PO-1001", "TD-SUP-A", [line("Washed cotton tote bags", 10, 125)], "2026-11-02"),
    goods_receipt: receipt("TD-GRN-1001", "TD-SUP-A", "TD-PO-1001", 10, 125, { description: "Washed cotton tote bags" }),
    invoice: invoice("TD-INV-1001", "TD-SUP-A", "TD-PO-1001", [line("Washed cotton tote bags", 10, 125)], "2026-11-06"),
    expected: {
      outcome: "matched_exactly",
      three_way_match: true,
      net_difference: null,
      unit_price_difference: null,
      quantity_difference: null,
      description:
        "10 of 10 received at the ordered unit price, invoiced at the ordered unit price with the same tax and total. No exception is fabricated.",
      next_action: "Proceed to GL coding and approval submission.",
    },
  },
  {
    id: "B",
    title: "Partial delivery with an invoice covering the full order",
    purchase_order: po("TD-PO-1002", "TD-SUP-B", [line("Stainless M6 fasteners", 20, 480)], "2026-11-03"),
    goods_receipt: receipt("TD-GRN-1002", "TD-SUP-B", "TD-PO-1002", 12, 480, { description: "Stainless M6 fasteners" }),
    invoice: invoice("TD-INV-1002", "TD-SUP-B", "TD-PO-1002", [line("Stainless M6 fasteners", 20, 480)], "2026-11-09"),
    expected: {
      outcome: "receipt_shortfall_full_invoice",
      three_way_match: false,
      net_difference: minor(8 * 480),
      unit_price_difference: null,
      quantity_difference: 8,
      description:
        "The invoice bills the full order of 20 while 12 were accepted. 8 units remain outstanding; the receipt does not cover the invoiced quantity.",
      next_action: "Review the receipt shortfall before approving. Do not treat the outstanding quantity as received.",
    },
  },
  {
    id: "C",
    title: "Invoice unit-price discrepancy",
    purchase_order: po("TD-PO-1003", "TD-SUP-C", [line("Kraft mailer boxes", 5, 210)], "2026-11-04"),
    goods_receipt: receipt("TD-GRN-1003", "TD-SUP-C", "TD-PO-1003", 5, 210, { description: "Kraft mailer boxes" }),
    invoice: invoice("TD-INV-1003", "TD-SUP-C", "TD-PO-1003", [line("Kraft mailer boxes", 5, 218)], "2026-11-10"),
    expected: {
      outcome: "unit_price_variance",
      three_way_match: false,
      net_difference: minor(5 * 8),
      unit_price_difference: 8,
      quantity_difference: 0,
      description:
        "Quantities agree at 5 but the invoice bills 8.00 more per unit (40.00 net, 48.00 gross including tax).",
      next_action: "Review the unit-price variance against the order; the invoice total cannot be treated as the order total.",
    },
  },
  {
    id: "D",
    title: "Invoice and receipt quantity discrepancy",
    purchase_order: po("TD-PO-1004", "TD-SUP-D", [line("Carbide drill bits", 8, 95)], "2026-11-05"),
    goods_receipt: receipt("TD-GRN-1004", "TD-SUP-D", "TD-PO-1004", 8, 95, { description: "Carbide drill bits" }),
    invoice: invoice("TD-INV-1004", "TD-SUP-D", "TD-PO-1004", [line("Carbide drill bits", 10, 95)], "2026-11-11"),
    expected: {
      outcome: "quantity_variance",
      three_way_match: false,
      net_difference: minor(2 * 95),
      unit_price_difference: null,
      quantity_difference: 2,
      description:
        "The invoice bills 10 units; the purchase order and the accepted receipt are both 8. The 2 extra units have no matching order or receipt.",
      next_action: "Review the over-billed quantity before approving; the 2 units are not matched evidence.",
    },
  },
  {
    id: "E",
    title: "Missing or conflicting matching evidence",
    purchase_order: po("TD-PO-1005", "TD-SUP-E", [line("Solvent-free degreaser", 3, 640)], "2026-11-06"),
    goods_receipt: receipt("TD-GRN-1005", "TD-SUP-E", "TD-PO-1005", 0, 640, {
      status: "voided",
      description: "Solvent-free degreaser — receipt voided",
    }),
    invoice: invoice("TD-INV-1005", "TD-SUP-E", "TD-PO-1005", [line("Solvent-free degreaser", 3, 640)], "2026-11-12"),
    expected: {
      outcome: "missing_or_conflicting_evidence",
      three_way_match: false,
      net_difference: null,
      unit_price_difference: null,
      quantity_difference: null,
      description:
        "The only receipt for this order is voided, so there is no accepted delivery evidence. A voided receipt is not accepted delivery and no value may be inferred from it.",
      next_action: "Obtain valid receipt evidence. Do not present this invoice as three-way matched.",
    },
  },
];

export const MATCHING_PACK_SUPPLIERS: PackSupplier[] = SUPPLIERS;

/** Which invoice, purchase order and receipt belong together, and the expected result. */
export const MATCHING_PACK_MANIFEST: PackManifestEntry[] = MATCHING_PACK.map((scenario) => ({
  scenario: scenario.id,
  supplier_id: scenario.purchase_order.supplier_id,
  purchase_order: scenario.purchase_order.reference,
  goods_receipt: scenario.goods_receipt ? scenario.goods_receipt.reference : null,
  invoice: scenario.invoice.invoice_number,
  three_way_match: scenario.expected.three_way_match,
  outcome: scenario.expected.outcome,
}));
