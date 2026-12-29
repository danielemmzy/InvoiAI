/**
 * Payment amount aggregation.
 *
 * The payment queue contract returns one row per approved voucher, each with its
 * own currency. Adding those amounts together produces a meaningless number, so
 * every total on the Payments screens is grouped by currency first. There is no
 * conversion contract in this release, so nothing is ever converted: a mixed set
 * is reported as one amount per currency.
 */

type AmountRow = { amount?: number | null; currency?: string | null };

export type CurrencyTotal = {
  currency: string;
  total: number;
  count: number;
  /** Rows in this currency group whose amount is missing; excluded from `total`. */
  missing: number;
};

/**
 * Group key used only when neither the row nor the caller reports a currency.
 * It is deliberately not a real ISO code: `money()` renders it as
 * "currency not reported" instead of guessing USD.
 */
export const DEFAULT_CURRENCY = "";

/**
 * Groups rows by currency and sums each group on its own. Order is stable by
 * currency code so the same rows always render the same way.
 */
export function totalsByCurrency(rows: readonly AmountRow[], fallbackCurrency?: string | null): CurrencyTotal[] {
  const groups = new Map<string, CurrencyTotal>();
  for (const row of rows) {
    const currency = (row.currency || fallbackCurrency || DEFAULT_CURRENCY).trim().toUpperCase();
    const group = groups.get(currency) ?? { currency, total: 0, count: 0, missing: 0 };
    if (row.amount == null || Number.isNaN(Number(row.amount))) group.missing += 1;
    else group.total += Number(row.amount);
    group.count += 1;
    groups.set(currency, group);
  }
  return [...groups.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/** True when the rows carry more than one currency (or a row carries none). */
export function isMixedCurrency(rows: readonly AmountRow[]): boolean {
  return totalsByCurrency(rows).length > 1;
}

/** The single currency shared by every row, or `null` when the set is mixed or empty. */
export function singleCurrency(rows: readonly AmountRow[]): string | null {
  const totals = totalsByCurrency(rows);
  return totals.length === 1 ? totals[0].currency : null;
}

/**
 * Formats per-currency totals for display.
 *
 * One currency renders as a single amount. A mixed set renders one amount per
 * currency joined by " + ", so no figure in the UI ever claims a cross-currency
 * sum. Returns "—" when there is nothing to total.
 */
export function formatCurrencyTotals(
  rows: readonly AmountRow[],
  format: (value: number, currency: string) => string,
  fallbackCurrency?: string | null,
): string {
  const totals = totalsByCurrency(rows, fallbackCurrency);
  if (!totals.length) return "—";
  return totals.map((group) => format(group.total, group.currency)).join(" + ");
}

/**
 * Wording that states how a total is scoped, used as the footnote under a KPI.
 * Empty for a single-currency set so the approved frame is unchanged.
 */
export function currencyScopeNote(rows: readonly AmountRow[]): string {
  const totals = totalsByCurrency(rows);
  if (totals.length <= 1) return "";
  const codes = totals.map((group) => group.currency).join(", ");
  return ` · ${totals.length} currencies (${codes}) totalled separately, never combined`;
}

export type PricedTotal = {
  /** The formatted figure, or "—" when no row could be priced or there are no rows. */
  figure: string;
  /** Names the rows the figure left out; empty when every row was priced. */
  note: string;
  /** Rows excluded because their amount was missing or unreadable. */
  unpriced: number;
};

/**
 * A total that names the rows it could not price (AP-16 summary cards).
 *
 * `formatCurrencyTotals` answers "what is the sum"; the summary cards also need to
 * say when the sum is not the whole queue. A row whose amount is missing or
 * malformed is excluded and counted — it is never added as zero, which would
 * silently understate the figure — and a set with no priced row at all renders
 * "—" rather than a zero amount. Currency groups stay separate; nothing combines.
 */
export function pricedTotal(
  rows: readonly AmountRow[],
  format: (value: number, currency: string) => string,
  fallbackCurrency?: string | null,
): PricedTotal {
  const totals = totalsByCurrency(rows, fallbackCurrency);
  const unpriced = totals.reduce((sum, group) => sum + group.missing, 0);
  const priced = totals.filter((group) => group.count > group.missing);
  if (!priced.length) {
    return {
      figure: "—",
      note: unpriced ? `${unpriced} row(s) with no readable amount` : "",
      unpriced,
    };
  }
  return {
    figure: priced.map((group) => format(group.total, group.currency)).join(" + "),
    note: unpriced ? `${unpriced} row(s) with no readable amount excluded` : "",
    unpriced,
  };
}
