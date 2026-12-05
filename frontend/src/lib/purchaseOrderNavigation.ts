export interface PurchaseOrderListContext {
  search?: string;
  isOpen?: boolean;
  vendorId?: string;
  returnTo?: string;
  limit?: number;
  offset?: number;
}

export function isSafePurchaseOrderReturnTo(value: string): boolean {
  return value === "/dashboard/purchase-orders"
    || value.startsWith("/dashboard/purchase-orders?")
    || /^\/dashboard\/vendors\/[^/?#]+(?:\?[^#]*)?$/.test(value);
}

export function buildPurchaseOrderDetailHref(id: string, context: PurchaseOrderListContext): string {
  const listParams = new URLSearchParams();
  if (context.search?.trim()) listParams.set("search", context.search.trim());
  if (context.isOpen !== undefined) listParams.set("is_open", String(context.isOpen));
  if (context.vendorId) listParams.set("vendor_id", context.vendorId);
  if (context.limit !== undefined) listParams.set("limit", String(context.limit));
  if (context.offset !== undefined) listParams.set("offset", String(context.offset));

  const returnTo = context.returnTo ?? `/dashboard/purchase-orders${listParams.size ? `?${listParams.toString()}` : ""}`;
  const query = new URLSearchParams({ returnTo, returnLabel: "Purchase orders" });
  return `/dashboard/purchase-orders/${encodeURIComponent(id)}?${query.toString()}`;
}
