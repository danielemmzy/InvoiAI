/**
 * Field rules for creating a purchase order (POST /purchase-orders).
 * No JSX, so it is unit tested directly.
 */
export interface PurchaseOrderFieldErrors {
  po_number?: string;
  amount?: string;
  currency?: string;
  expiry_date?: string;
}

export function validatePurchaseOrder(input: {
  po_number: string;
  amount: string;
  currency: string;
  issued_date?: string | null;
  expiry_date?: string | null;
}): { ok: boolean; errors: PurchaseOrderFieldErrors; amount?: number } {
  const errors: PurchaseOrderFieldErrors = {};
  const po = input.po_number.trim();
  if (!po) errors.po_number = "Enter a purchase order number.";
  else if (po.length > 64) errors.po_number = "Purchase order number is too long (max 64 characters).";

  const amount = Number(input.amount);
  if (input.amount.trim() === "" || !Number.isFinite(amount)) errors.amount = "Enter an amount.";
  else if (amount <= 0) errors.amount = "Amount must be greater than zero.";

  if (!/^[A-Z]{3}$/.test(input.currency)) errors.currency = "Choose a currency.";

  if (input.issued_date && input.expiry_date && input.expiry_date < input.issued_date) {
    errors.expiry_date = "Expiry date cannot be before the issue date.";
  }

  return { ok: Object.keys(errors).length === 0, errors, amount: errors.amount ? undefined : amount };
}
