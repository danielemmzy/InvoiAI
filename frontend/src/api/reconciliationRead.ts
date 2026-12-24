import client from "./client";

/**
 * Reconciliation read contract v1 — the summary only.
 *
 * Source: `backend-reconciliation-read-v1` (backend checkpoint e94c802).
 * Every response is `Cache-Control: no-store`, read-only and scoped to the
 * caller's organization; the projection in `@/lib/reconciliationOverview` owns
 * the truthful rendering rules.
 *
 * Only `overview` is consumed here. The case, evidence, statement and close
 * screens are FreePi 2's family and are not duplicated in this module.
 */
export interface ReconciliationOverviewScope {
  currency?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  as_of?: string | null;
  supplier_id?: string | null;
  purchase_order_id?: string | null;
}

export const reconciliationReadApi = {
  /** `GET /api/v2/ap/reconciliation/overview` — non-additive per-currency buckets. */
  overview: async (scope: ReconciliationOverviewScope = {}) =>
    (
      await client.get<unknown>("/ap/reconciliation/overview", {
        params: {
          ...(scope.currency ? { currency: scope.currency } : {}),
          ...(scope.period_start ? { period_start: scope.period_start } : {}),
          ...(scope.period_end ? { period_end: scope.period_end } : {}),
          ...(scope.as_of ? { as_of: scope.as_of } : {}),
          ...(scope.supplier_id ? { supplier_id: scope.supplier_id } : {}),
          ...(scope.purchase_order_id ? { purchase_order_id: scope.purchase_order_id } : {}),
        },
      })
    ).data,
};
