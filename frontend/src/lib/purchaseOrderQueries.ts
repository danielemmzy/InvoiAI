/**
 * Purchase-order query identity.
 *
 * Every purchase-order cache entry is workspace scoped, so a receipt, a match or an approval that
 * changes a purchase order's amount, receipt status, received/outstanding quantity or status must
 * refresh the whole family in that workspace — including the `purchase-orders-all` collector, whose
 * key does not prefix-match `purchase-orders`.
 */
export const PURCHASE_ORDER_QUERY_KINDS = [
  "purchase-orders",
  "purchase-orders-all",
  "purchase-order-detail",
  "purchase-order-receipts",
] as const;

export function isPurchaseOrderQuery(key: readonly unknown[], workspace: string | undefined): boolean {
  if (!workspace) return false;
  if (!PURCHASE_ORDER_QUERY_KINDS.includes(key[0] as (typeof PURCHASE_ORDER_QUERY_KINDS)[number])) return false;
  return key.includes(workspace);
}
