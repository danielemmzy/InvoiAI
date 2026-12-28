/**
 * Delivery versus invoice arithmetic (SRI-06 / SRI-07).
 *
 * Three figures are read by the same purchase order and are never added
 * together: received-not-invoiced, invoiced-not-received and open purchase
 * commitments. Summing them double-counts the same commitment, so this module
 * returns them as independent measures with no total.
 *
 * `40 accepted × GBP 200 = GBP 8,000` is an **estimate** of accepted delivery
 * value. It is never an accrual, and the board must say so: the existing accrual
 * state comes from the service and is `unknown` when the service does not know.
 */

import { compareExact, isExactAmountString, multiplyExact, subtractExact } from "./sriDecimal.ts";

export type VarianceCategory =
  | "received_not_invoiced"
  | "invoiced_not_received"
  | "open_commitments";

export const VARIANCE_LABELS: Record<VarianceCategory, string> = {
  received_not_invoiced: "Received, not invoiced",
  invoiced_not_received: "Invoiced, not received",
  open_commitments: "Open commitments",
};

export interface VarianceLine {
  line_id: string;
  purchase_order_id?: string | null;
  supplier_id?: string | null;
  currency: string | null;
  accepted_quantity: string | null;
  ordered_quantity: string | null;
  invoiced_quantity: string | null;
  unit_price: string | null;
  /** A voided receipt is counted and flagged but never valued. */
  voided?: boolean;
}

export interface VarianceEstimate {
  line_id: string;
  category: VarianceCategory;
  currency: string | null;
  /** Estimated value, exact decimal string, or null when it cannot be stated. */
  estimate: string | null;
  /** True only when this figure is a computed estimate, not a posted amount. */
  is_estimate: boolean;
  /** Why the value cannot be stated, when it cannot. */
  reason: string | null;
  /** The accepted/ordered quantities behind the estimate, verbatim. */
  quantity_basis: string | null;
}

function quantity(value: unknown): string | null {
  if (!isExactAmountString(value)) return null;
  const text = String(value);
  return compareExact(text, "0") === 1 ? text : null;
}

/**
 * The accepted-delivery estimate for one receipt line.
 *
 * Missing quantity, missing price or a missing currency yields `null` with a
 * reason — never zero and never a default. A voided receipt keeps its quantity
 * on record but carries no value.
 */
export function acceptedDeliveryEstimate(line: VarianceLine): VarianceEstimate {
  const base = { line_id: line.line_id, category: "received_not_invoiced" as VarianceCategory };

  if (line.voided) {
    return {
      ...base,
      currency: line.currency ?? null,
      estimate: null,
      is_estimate: true,
      reason: "This receipt has been voided; the quantity stays on record and is not valued.",
      quantity_basis: line.accepted_quantity ?? null,
    };
  }
  const currency = (line.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return {
      ...base,
      currency: null,
      estimate: null,
      is_estimate: true,
      reason: "The receipt currency was not returned, so no value is stated.",
      quantity_basis: line.accepted_quantity ?? null,
    };
  }
  const accepted = quantity(line.accepted_quantity);
  const price = isExactAmountString(line.unit_price) ? (line.unit_price as string) : null;
  if (accepted === null || price === null) {
    return {
      ...base,
      currency,
      estimate: null,
      is_estimate: true,
      reason: "An accepted quantity or a unit price was not returned, so no estimate is stated.",
      quantity_basis: line.accepted_quantity ?? null,
    };
  }
  return {
    ...base,
    currency,
    estimate: multiplyExact(accepted, price),
    is_estimate: true,
    reason: null,
    quantity_basis: accepted,
  };
}

export interface InvoicedNotReceived {
  line_id: string;
  category: "invoiced_not_received";
  currency: string | null;
  invoiced_amount: string | null;
  reason: string | null;
  quantity_basis: string | null;
}

/** An invoice with no accepted receipt. The invoice amount is stated, not estimated. */
export function invoicedWithoutReceipt(line: VarianceLine): InvoicedNotReceived {
  const currency = (line.currency ?? "").trim().toUpperCase();
  const invoiced = quantity(line.invoiced_quantity);
  const price = isExactAmountString(line.unit_price) ? (line.unit_price as string) : null;
  if (!/^[A-Z]{3}$/.test(currency) || invoiced === null || price === null) {
    return {
      line_id: line.line_id,
      category: "invoiced_not_received",
      currency: currency || null,
      invoiced_amount: null,
      reason: "The invoice value could not be established from the returned evidence.",
      quantity_basis: line.invoiced_quantity ?? null,
    };
  }
  return {
    line_id: line.line_id,
    category: "invoiced_not_received",
    currency,
    invoiced_amount: multiplyExact(invoiced, price),
    reason: null,
    quantity_basis: invoiced,
  };
}

/**
 * The open commitment value of one purchase-order line: ordered value minus the
 * value already received. A line whose ordered or accepted value is unknown is
 * not estimated.
 */
export function openCommitment(line: VarianceLine): { currency: string | null; amount: string | null; reason: string | null } {
  const currency = (line.currency ?? "").trim().toUpperCase();
  const ordered = quantity(line.ordered_quantity);
  const accepted = quantity(line.accepted_quantity);
  const price = isExactAmountString(line.unit_price) ? (line.unit_price as string) : null;
  if (!/^[A-Z]{3}$/.test(currency) || ordered === null || price === null) {
    return { currency: currency || null, amount: null, reason: "The ordered value could not be established." };
  }
  const orderedValue = multiplyExact(ordered, price) as string;
  if (accepted === null) {
    return { currency, amount: orderedValue, reason: null };
  }
  return {
    currency,
    amount: subtractExact(orderedValue, multiplyExact(accepted, price) as string),
    reason: null,
  };
}

/**
 * The three exposure measures of one scope, never added together.
 * Each measure carries its own state so a reader can tell an estimate from an
 * unavailable figure.
 */
export interface ExposureMeasure {
  category: VarianceCategory;
  label: string;
  currency: string | null;
  amount: string | null;
  state: string;
  note: string | null;
}

export function exposureMeasures(
  input: { received_not_invoiced?: string | null; invoiced_not_received?: string | null; open_commitments?: string | null },
  currency: string | null,
  states: Partial<Record<VarianceCategory, string>> = {},
): ExposureMeasure[] {
  const keys: VarianceCategory[] = ["received_not_invoiced", "invoiced_not_received", "open_commitments"];
  return keys.map((category) => {
    const amount = input[category] ?? null;
    const state =
      states[category] ??
      (isExactAmountString(amount) ? (category === "open_commitments" ? "estimated_remaining_commitment" : "estimated_not_accrual") : "unavailable");
    return {
      category,
      label: VARIANCE_LABELS[category],
      currency,
      amount: isExactAmountString(amount) ? (amount as string) : null,
      state,
      note:
        category === "received_not_invoiced"
          ? "Estimate of accepted delivery value. Not an accrual and not posted."
          : category === "invoiced_not_received"
            ? "Invoice value with no accepted receipt recorded."
            : "Remaining open purchase order value.",
    };
  });
}

/** No exposure measure is ever summed into one balance. */
export function exposureTotal(): null {
  return null;
}

/**
 * The existing-accrual state as the service returned it. The board always says
 * this is unknown unless the service names an authoritative accrual source.
 */
export function existingAccrualState(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return text === "" ? "unknown" : text;
}
