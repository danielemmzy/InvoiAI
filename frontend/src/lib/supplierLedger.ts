/**
 * Supplier ledger authority.
 *
 * A supplier statement, its credits and its invoice history come from different reads
 * and different currencies. Kevin's Batch 2 findings were all of one family: a partial
 * or unpriced answer presented as a complete financial fact.
 *
 * The rules kept here, so they can be tested without React:
 *
 *   - amounts are only ever added inside one currency; nothing produces a cross-currency
 *     total, because such a number is not money;
 *   - an amount the workspace did not return is *unknown*, never 0;
 *   - a list that was not fully read says so, and is never presented as the whole ledger.
 */

export interface CurrencyAmount {
  currency: string;
  total: number;
  /** Rows that contributed to `total`. */
  counted: number;
  /** Rows in this currency whose amount the workspace did not return. */
  unpriced: number;
}

export interface AmountSummary {
  /** One entry per currency, in the order first seen. Never a combined figure. */
  totals: CurrencyAmount[];
  /** True when more than one currency is present: the totals cannot be added together. */
  mixedCurrencies: boolean;
  /** Rows with no currency at all: their amount cannot be attributed to any total. */
  unknownCurrency: number;
  /** Rows whose amount is missing or not a number. */
  unpriced: number;
  /** Rows considered in total. */
  count: number;
}

/** A finite number, or null. `Number("")`, `Number(null)` and NaN are not amounts. */
export function ledgerAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function ledgerCurrency(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim().toUpperCase() : "";
  return text || null;
}

/**
 * Sum rows into one total per currency.
 *
 * A row whose amount is missing is counted as unpriced and excluded, and a row with no
 * currency is counted as unattributed: neither becomes a zero in a total.
 */
export function summariseAmounts<T>(
  rows: readonly T[] | null | undefined,
  amount: (row: T) => unknown,
  currency: (row: T) => unknown,
): AmountSummary {
  const list = rows ?? [];
  const byCurrency = new Map<string, CurrencyAmount>();
  let unpriced = 0;
  let unknownCurrency = 0;
  for (const row of list) {
    const value = ledgerAmount(amount(row));
    if (value === null) unpriced += 1;
    const code = ledgerCurrency(currency(row));
    if (!code) {
      unknownCurrency += 1;
      continue;
    }
    const bucket = byCurrency.get(code) ?? { currency: code, total: 0, counted: 0, unpriced: 0 };
    if (value === null) bucket.unpriced += 1;
    else {
      bucket.total += value;
      bucket.counted += 1;
    }
    byCurrency.set(code, bucket);
  }
  const totals = [...byCurrency.values()];
  return {
    totals,
    mixedCurrencies: totals.length > 1,
    unknownCurrency,
    unpriced,
    count: list.length,
  };
}

/**
 * One line that states the totals honestly: each currency separately, "partial" where
 * an amount was missing, and "—" when there is nothing to state — never a bare 0.00
 * standing in for an amount nobody returned.
 */
export function formatAmountSummary(
  summary: AmountSummary,
  format: (total: number, currency: string) => string,
  options: { emptyLabel?: string; unknownLabel?: string } = {},
): string {
  const empty = options.emptyLabel ?? "—";
  const unknown = options.unknownLabel ?? "Amount not returned";
  if (summary.count === 0) return empty;
  if (summary.totals.length === 0) return unknown;
  return summary.totals
    .map((entry) => {
      // A currency whose every row had no readable amount has no total: formatting the empty
      // bucket's zero would turn "not returned" into a confident 0.00.
      const base = entry.counted === 0 ? unknown : format(entry.total, entry.currency);
      return `${base}${entry.unpriced ? " (partial)" : ""}`;
    })
    .join(" + ");
}

/**
 * How a statement figure is presented.
 *
 * Three states, never two: an amount the workspace returned, an amount it returned
 * without a currency (so no currency symbol may be invented), and an amount it did not
 * return at all (which is never a zero).
 */
export type StatementAmount =
  | { state: "amount"; text: string; currency: string }
  | { state: "amount_no_currency"; text: string }
  | { state: "unavailable" };

export function statementAmount(value: unknown, currency: unknown): StatementAmount {
  const amount = ledgerAmount(value);
  if (amount === null) return { state: "unavailable" };
  const code = ledgerCurrency(currency);
  if (!code) {
    // Grouped, two decimals, no symbol: the contract did not say which currency this is.
    return { state: "amount_no_currency", text: amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
  }
  try {
    return { state: "amount", currency: code, text: new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount) };
  } catch {
    return { state: "amount_no_currency", text: `${code} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
  }
}

/** The number of recent invoices the statement read model returns. */
export const STATEMENT_RECENT_INVOICE_LIMIT = 10;

export type InvoiceListSource = "api" | "statement";

export interface InvoiceListCoverage {
  /** True when the list on screen is not the complete invoice ledger. */
  partial: boolean;
  /** Plain-English coverage line for the surface, or null when the list is complete. */
  note: string | null;
}

/**
 * Whether an invoice list can be presented as the supplier's invoice ledger.
 *
 * The statement read model carries only the most recent invoices. Falling back to it
 * when the paginated invoice read failed (or returned nothing) is useful, but only if
 * the surface says that is what it is doing.
 */
export function invoiceListCoverage(input: {
  source: InvoiceListSource;
  count: number;
  /** The paginated invoice read failed. */
  apiFailed: boolean;
  /** The paginated invoice read answered with fewer rows than it reported in total. */
  apiTotal?: number | null;
}): InvoiceListCoverage {
  if (input.source === "statement") {
    return {
      partial: true,
      note: input.apiFailed
        ? `The supplier's invoice read failed, so these are only the ${input.count} most recent invoices from the statement — not the complete ledger.`
        : `Only the ${input.count} most recent invoices from the statement are shown here — not the complete ledger.`,
    };
  }
  const total = typeof input.apiTotal === "number" && Number.isFinite(input.apiTotal) ? input.apiTotal : null;
  if (total !== null && total > input.count) {
    return {
      partial: true,
      note: `Showing ${input.count} of ${total} invoices for this supplier.`,
    };
  }
  return { partial: false, note: null };
}
