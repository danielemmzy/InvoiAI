import type { PurchaseOrderRow } from "@/api/purchase-orders";

/**
 * A finite amount, or null. The same rule as `supplierLedger.ledgerAmount`, kept local because
 * the unit suite loads library modules directly and cannot resolve the `@/` alias.
 */
function amountValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A currency code the workspace returned, or null. A blank or non-text value is unknown. */
function currencyCode(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim().toUpperCase() : "";
  return text || null;
}

export interface CurrencyTotals {
  amount: number;
  matched: number;
  committed: number;
}

export interface PurchaseOrderTotals {
  /**
   * Currency the headline aggregates are reported in: the first row's currency when it has
   * one, otherwise the first currency that appears. `null` when no row returned a currency,
   * and then no symbol may be shown — an unknown currency is never US dollars.
   */
  currency: string | null;
  totals: CurrencyTotals;
  /** Further currencies present in the workspace; their POs are never added to `totals`. */
  otherCurrencies: string[];
  /** POs whose amount was missing or not a number. Excluded from every total. */
  unpricedRows: number;
  /** POs that returned no currency at all. Their amount cannot be attributed to a total. */
  unknownCurrencyRows: number;
  /** At least one row's `matched_amount` was unreadable, so the match percentage is a floor. */
  matchedIncomplete: boolean;
  /** Any figure above is incomplete: the total is not the whole workspace's money. */
  incomplete: boolean;
  billedPct: number;
  unbilledPct: number;
  unbilled: number;
}

const EMPTY: CurrencyTotals = { amount: 0, matched: 0, committed: 0 };

/**
 * Sums purchase-order amounts per currency. Each PO keeps its own transaction currency, so
 * cross-currency totals would be a fabricated financial figure and are deliberately not produced.
 *
 * Two further financial-correctness rules hold here (Batch 3 gate):
 *
 *   - a row that returned no currency is counted and left out of every total, never labelled
 *     USD: a symbol the workspace did not return is not a figure this screen may show;
 *   - a row whose amount (or matched amount) was missing or not a number is *unpriced* and is
 *     left out of the total, never counted as zero. A real zero still counts as zero.
 */
export function summarizePurchaseOrderTotals(orders: PurchaseOrderRow[]): PurchaseOrderTotals {
  const byCurrency = new Map<string, CurrencyTotals>();
  let unpricedRows = 0;
  let unknownCurrencyRows = 0;
  let matchedIncomplete = false;

  for (const order of orders) {
    const amount = amountValue(order.amount);
    const matched = amountValue(order.matched_amount);
    if (amount === null) unpricedRows += 1;
    if (matched === null) matchedIncomplete = true;
    const code = currencyCode(order.currency);
    if (!code) {
      unknownCurrencyRows += 1;
      continue;
    }
    const entry = byCurrency.get(code) ?? { ...EMPTY };
    if (amount !== null) {
      entry.amount += amount;
      if (order.is_open) entry.committed += amount;
    }
    if (matched !== null) entry.matched += matched;
    byCurrency.set(code, entry);
  }

  const firstRowCurrency = currencyCode(orders[0]?.currency);
  const currency = firstRowCurrency ?? [...byCurrency.keys()][0] ?? null;
  const totals = currency ? byCurrency.get(currency) ?? { ...EMPTY } : { ...EMPTY };
  const unbilled = Math.max(0, totals.amount - totals.matched);
  const incomplete = unpricedRows > 0 || unknownCurrencyRows > 0 || matchedIncomplete;
  return {
    currency,
    totals,
    otherCurrencies: [...byCurrency.keys()].filter((code) => code !== currency),
    unpricedRows,
    unknownCurrencyRows,
    matchedIncomplete,
    incomplete,
    unbilled,
    billedPct: totals.amount > 0 ? (totals.matched / totals.amount) * 100 : 0,
    unbilledPct: totals.amount > 0 ? (unbilled / totals.amount) * 100 : 0,
  };
}

/**
 * Describes what the aggregates actually cover. `loaded` is the unique count; pass `rawRows` when
 * the backend returned repeats so the label states how many rows were discarded by de-duplication
 * instead of hiding the difference between unique records and raw returned rows.
 */
export function aggregateScopeLabel(loaded: number, total: number, complete: boolean, rawRows = loaded): string {
  const duplicates = rawRows > loaded ? ` (${rawRows - loaded} duplicate row${rawRows - loaded === 1 ? "" : "s"} discarded)` : "";
  return (complete ? "in this workspace" : `across ${loaded} of ${total} loaded POs`) + duplicates;
}

export function currencyScopeLabel(otherCurrencies: string[]): string {
  const count = otherCurrencies.length;
  return count ? ` · ${count} other currenc${count === 1 ? "y" : "ies"} excluded` : "";
}

/**
 * One plain-English line naming what the headline figures are missing, or "" when they are
 * complete. A total that leaves rows out says so instead of reading as the whole workspace.
 */
export function poCompletenessLabel(totals: PurchaseOrderTotals): string {
  const parts: string[] = [];
  if (totals.unpricedRows) {
    parts.push(`${totals.unpricedRows} PO${totals.unpricedRows === 1 ? "" : "s"} with no readable amount excluded`);
  }
  if (totals.unknownCurrencyRows) {
    parts.push(
      `${totals.unknownCurrencyRows} PO${totals.unknownCurrencyRows === 1 ? "" : "s"} with no currency` +
        (totals.currency ? " excluded" : " — no currency returned"),
    );
  }
  if (totals.matchedIncomplete) parts.push("matched totals partial");
  return parts.length ? ` · ${parts.join(" · ")}` : "";
}
