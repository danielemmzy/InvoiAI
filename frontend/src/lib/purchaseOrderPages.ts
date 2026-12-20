import type { PurchaseOrderRow } from "@/api/purchase-orders";

/** One offset page exactly as the backend reports it. */
export interface PurchaseOrderPage {
  items: PurchaseOrderRow[];
  /** Workspace-wide count the backend reported with this page (`count="exact"`). */
  total: number;
}

export type PurchaseOrderPageFetcher = (offset: number, limit: number) => Promise<PurchaseOrderPage>;

export type IncompleteReason =
  /** Page budget reached before the workspace was covered. */
  | "page-cap"
  /** The backend reported a different workspace total mid-collection: the underlying set moved. */
  | "total-changed"
  /** A page came back shorter/empty, so offset paging can no longer be trusted to have covered the set. */
  | "short-page"
  | "empty-page"
  /** Everything was read but the unique count still does not equal the reported total. */
  | "count-mismatch";

export interface PurchaseOrderCollection {
  /** Unique purchase orders, de-duplicated by authoritative `id`. */
  items: PurchaseOrderRow[];
  /** Workspace total last reported by the backend. */
  total: number;
  /** Rows the backend returned across all requests, before de-duplication. */
  rawRows: number;
  /** Pages actually requested (bounded by `maxPages`). */
  pages: number;
  /** True only when the backend reported one unchanged total and we returned exactly that many unique POs. */
  complete: boolean;
  /** Why coverage is not complete; `null` when it is. */
  incompleteReason: IncompleteReason | null;
}

/**
 * Reads every page of workspace purchase orders behind a bounded offset loop.
 *
 * `GET /purchase-orders` is ordered by `issued_date DESC` only, so it is not a total order: rows
 * sharing an issue date can be returned in a different order per request, and any insert, edit or
 * delete shifts every later offset. That makes raw row counts unsafe for financial aggregation, so:
 *
 * - rows are de-duplicated by authoritative `id` before anything is summed;
 * - a change in the reported total marks the collection incomplete (pages are no longer consistent);
 * - a page cap or a short page is reported as partial coverage instead of being presented as the
 *   whole workspace, because duplicates do not prove that no record was skipped.
 */
export async function collectPurchaseOrderPages(
  fetchPage: PurchaseOrderPageFetcher,
  options: { pageSize?: number; maxPages?: number } = {},
): Promise<PurchaseOrderCollection> {
  const pageSize = Math.max(1, options.pageSize ?? 200);
  const maxPages = Math.max(1, options.maxPages ?? 10);

  const byId = new Map<string, PurchaseOrderRow>();
  let total = 0;
  let rawRows = 0;
  let pages = 0;
  let stable = true;
  let reason: IncompleteReason | null = null;

  while (pages < maxPages) {
    const page = await fetchPage(pages * pageSize, pageSize);
    pages += 1;
    rawRows += page.items.length;

    for (const row of page.items) {
      if (!row || !row.id) continue;
      if (!byId.has(row.id)) byId.set(row.id, row);
    }

    if (pages === 1) {
      total = page.total;
    } else if (page.total !== total) {
      // The set moved under offset paging. Later offsets are no longer comparable with earlier
      // ones, so stop requesting, report the freshest authoritative total and refuse to claim
      // whole-workspace coverage.
      stable = false;
      total = page.total;
      reason = "total-changed";
      break;
    }

    if (!page.items.length) {
      reason = "empty-page";
      break;
    }
    if (page.items.length < pageSize) {
      // A short page normally ends the dataset; it only proves coverage when the unique count
      // matches the reported total.
      reason = byId.size >= total ? null : "short-page";
      break;
    }
    if (byId.size >= total) break;
  }

  const items = [...byId.values()];
  if (stable && reason === null && items.length !== total) {
    reason = pages >= maxPages ? "page-cap" : "count-mismatch";
  }

  const complete = stable && items.length === total;

  return {
    items,
    total,
    rawRows,
    pages,
    complete,
    incompleteReason: complete ? null : (reason ?? "count-mismatch"),
  };
}
