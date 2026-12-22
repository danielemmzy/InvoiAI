import { client } from "./client";
import { asList, asRecord, UnreadablePayloadError } from "@/lib/apiShape";

export type PurchaseOrderStatus = "open" | "partially_matched" | "matched";

export interface PurchaseOrderRow {
  id: string;
  po_number: string;
  vendor_id: string | null;
  vendor_name: string | null;
  description?: string | null;
  amount: number;
  matched_amount: number;
  currency: string;
  is_open: boolean;
  issued_date: string | null;
  expiry_date: string | null;
  status: PurchaseOrderStatus;
}

/** Header returned by GET /purchase-orders/{id}; unlike list rows it has no joined vendor name or calculated match status. */
export interface PurchaseOrderLine {
  id?: string;
  line_number?: number | string | null;
  description?: string | null;
  sku?: string | null;
  quantity_ordered?: number | string | null;
  quantity_received?: number | string | null;
  unit_price?: number | string | null;
  line_total?: number | string | null;
  gl_account_code?: string | null;
  gl_account?: string | null;
}

export interface PurchaseOrderDetail {
  id: string;
  org_id: string;
  vendor_id: string | null;
  po_number: string;
  description: string | null;
  amount: number;
  matched_amount: number;
  currency: string;
  is_open: boolean;
  issued_date: string | null;
  expiry_date: string | null;
  status?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  updated_at?: string | null;
  lines?: PurchaseOrderLine[] | null;
}

export interface PurchaseOrderList {
  items: PurchaseOrderRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface PurchaseOrderFilters {
  vendor_id?: string;
  is_open?: boolean;
  search?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

function toQuery(filters?: PurchaseOrderFilters) {
  if (!filters) return "";
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  });
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** A page envelope whose `items` is not a list is unreadable, not an empty register. */
function asPurchaseOrderList(value: unknown): PurchaseOrderList {
  const page = asRecord<PurchaseOrderList>(value);
  if (!Array.isArray(page.items)) throw new UnreadablePayloadError("a purchase order page");
  return { ...page, items: asList<PurchaseOrderRow>(page.items) };
}

function asPurchaseOrderDetail(value: unknown): PurchaseOrderDetail {
  const order = asRecord<PurchaseOrderDetail>(value);
  if (order.lines !== undefined && order.lines !== null && !Array.isArray(order.lines)) {
    throw new UnreadablePayloadError("purchase order lines");
  }
  return order;
}

// Backed by app/routers/purchase_orders.py.
export const purchaseOrdersApi = {
  /** `signal` lets a workspace switch abort an in-flight page instead of letting it land. */
  list: async (filters?: PurchaseOrderFilters, signal?: AbortSignal) =>
    asPurchaseOrderList((await client.get(`/purchase-orders${toQuery(filters)}`, { signal })).data),
  get: async (id: string) => asPurchaseOrderDetail((await client.get(`/purchase-orders/${id}`)).data),
  create: async (input: Partial<PurchaseOrderRow>) =>
    (await client.post<PurchaseOrderRow>("/purchase-orders", input)).data,
};
