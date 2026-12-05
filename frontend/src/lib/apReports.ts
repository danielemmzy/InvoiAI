import type { PaymentAuthorizationStatus, PaymentQueueRow } from "../api/ap.ts";

export type PaymentAuthorizationFilter = "all" | PaymentAuthorizationStatus;

export interface PaymentAuthorizationSummary extends Record<PaymentAuthorizationStatus, number> {
  total: number;
}

export function filterPaymentQueueRows(
  rows: PaymentQueueRow[],
  search: string,
  status: PaymentAuthorizationFilter = "all",
): PaymentQueueRow[] {
  const term = search.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if (status !== "all" && row.authorization_status !== status) return false;
    if (!term) return true;
    const searchable = [row.vendor_name, row.document_number, row.erp_bill_id]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase();
    return searchable.includes(term);
  });
}

export function summarizePaymentQueue(rows: PaymentQueueRow[]): PaymentAuthorizationSummary {
  const summary: PaymentAuthorizationSummary = {
    authorized: 0,
    blocked: 0,
    needs_review: 0,
    override_required: 0,
    total: rows.length,
  };
  for (const row of rows) summary[row.authorization_status] += 1;
  return summary;
}
