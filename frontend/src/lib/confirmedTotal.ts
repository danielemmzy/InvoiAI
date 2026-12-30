/**
 * A confirmed aggregate, or nothing.
 *
 * A headline that calls itself "Confirmed" may only exist when every row it
 * claims to cover is priced, finite and in the same currency. A missing or
 * malformed amount, a row with no currency, or two currencies in the same list
 * all mean the aggregate cannot be stated — the caller then shows the
 * unavailable marker instead of a number that silently treated an unknown as a
 * zero or summed USD with GBP.
 */
export interface AmountRow {
  total_amount?: number | null;
  currency?: string | null;
}

export interface ConfirmedAggregate {
  amount: number;
  currency: string;
  rows: number;
}

export function confirmedAggregate(rows: readonly AmountRow[] | null | undefined): ConfirmedAggregate | null {
  if (!rows || rows.length === 0) return null;
  let currency: string | null = null;
  let sum = 0;
  for (const row of rows) {
    const amount = row.total_amount;
    if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
    const code = (row.currency ?? "").trim().toUpperCase();
    if (!code) return null;
    if (currency === null) currency = code;
    else if (currency !== code) return null;
    sum += amount;
  }
  return { amount: sum, currency: currency as string, rows: rows.length };
}
