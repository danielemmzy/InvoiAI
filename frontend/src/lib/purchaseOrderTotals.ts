import type { PurchaseOrderRow } from "@/api/purchase-orders";

export interface CurrencyTotals {
  amount: number;
  matched: number;
  committed: number;
}

export interface PurchaseOrderTotals {
  /** Currency the headline aggregates are reported in (the first row's, as the design shows). */
  currency: string;
  totals: CurrencyTotals;
  /** Further currencies present in the workspace; their POs are never added to `totals`. */
  otherCurrencies: string[];
  billedPct: number;
  unbilledPct: number;
  unbilled: number;
}

const EMPTY: CurrencyTotals = { amount: 0, matched: 0, committed: 0 };

/**
 * Sums purchase-order amounts per currency. Each PO keeps its own transaction currency, so
 * cross-currency totals would be a fabricated financial figure and are deliberately not produced.
 */
export function summarizePurchaseOrderTotals(orders: PurchaseOrderRow[]): PurchaseOrderTotals {
  const byCurrency = new Map<string, CurrencyTotals>();
  for (const order of orders) {
    const code = (order.currency || "USD").toUpperCase();
    const entry = byCurrency.get(code) ?? { ...EMPTY };
    entry.amount += Number(order.amount || 0);
    entry.matched += Number(order.matched_amount || 0);
    if (order.is_open) entry.committed += Number(order.amount || 0);
    byCurrency.set(code, entry);
  }

  const currency = (orders[0]?.currency || "USD").toUpperCase();
  const totals = byCurrency.get(currency) ?? { ...EMPTY };
  const unbilled = Math.max(0, totals.amount - totals.matched);
  return {
    currency,
    totals,
    otherCurrencies: [...byCurrency.keys()].filter((code) => code !== currency),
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
