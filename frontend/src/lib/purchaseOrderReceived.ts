/**
 * Goods-receipt progress for a purchase order, from receipt evidence only.
 *
 * Invoice matching is not proof of physical delivery: `matched_amount` says how much
 * of the order has been invoiced, and an invoice can be matched to a PO long before
 * (or without) any goods arriving. This module therefore never reads the matched
 * amount, and a PO with matched invoices but no receipt evidence is "Not received".
 *
 * Rules:
 *   - no receipt evidence (query not loaded, or the order detail has no usable lines)
 *     -> the received state is *unavailable*, never zero and never a percentage;
 *   - receipt rows exist but none of them carry a received quantity -> "Not received"
 *     only when the workspace authoritatively returned an empty receipt list;
 *   - voided receipts do not count (see `receivedByPoLine`);
 *   - a non-numeric ordered quantity makes the comparison unknown, not zero.
 */

import type { MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail } from "@/api/purchase-orders";
import { receivedByPoLine, strictNumeric } from "./goodsReceipts.ts";

export type GoodsReceiptState = "unavailable" | "not_received" | "partial" | "received";

export interface GoodsReceiptSummary {
  state: GoodsReceiptState;
  /** Text for the RECEIVED cell. Never a fabricated percentage. */
  label: string;
  unitsReceived: number | null;
  unitsOrdered: number | null;
}

const VOID_STATUSES = new Set(["void", "voided", "cancelled", "canceled", "reversed", "deleted"]);

const UNAVAILABLE: GoodsReceiptSummary = {
  state: "unavailable",
  label: "Unavailable",
  unitsReceived: null,
  unitsOrdered: null,
};

/**
 * @param detail   the purchase-order detail (its lines carry `quantity_ordered`)
 * @param receipts the workspace receipt list for that order; `undefined` means the
 *                 read has not answered yet, `null` or a non-array means unreadable
 */
export function goodsReceiptSummary(
  detail: PurchaseOrderDetail | null | undefined,
  receipts: MatchingReceipt[] | null | undefined,
): GoodsReceiptSummary {
  if (!detail || !Array.isArray(detail.lines)) return UNAVAILABLE;
  if (!Array.isArray(receipts)) return UNAVAILABLE;

  const lines = detail.lines;
  if (lines.length === 0) return UNAVAILABLE;

  let unitsOrdered = 0;
  for (const line of lines) {
    const ordered = strictNumeric(line.quantity_ordered);
    if (ordered === null || ordered < 0) return UNAVAILABLE;
    unitsOrdered += ordered;
  }

  const byLine = receivedByPoLine(receipts);
  let unitsReceived = 0;
  let attributed = 0;
  for (const line of lines) {
    if (!line.id) continue;
    const qty = byLine.get(line.id);
    if (qty !== undefined) {
      attributed += 1;
      unitsReceived += qty;
    }
  }

  // An empty receipt list is the workspace saying "no receipt recorded for this order".
  const live = receipts.filter((receipt) => !VOID_STATUSES.has(String(receipt.status ?? "").trim().toLowerCase()));
  if (live.length === 0) {
    return { state: "not_received", label: "Not received", unitsReceived: 0, unitsOrdered };
  }

  // Receipts exist but none of their lines answer to this order's lines: the received
  // quantity is unknown, not zero and not a percentage.
  if (attributed === 0) return UNAVAILABLE;

  if (unitsOrdered === 0) {
    return { state: "received", label: `${unitsReceived} received`, unitsReceived, unitsOrdered };
  }
  if (unitsReceived >= unitsOrdered) {
    return { state: "received", label: `${unitsReceived} / ${unitsOrdered} received`, unitsReceived, unitsOrdered };
  }
  return { state: "partial", label: `${unitsReceived} / ${unitsOrdered} received`, unitsReceived, unitsOrdered };
}

/** True only when the receipt evidence positively says the order has not been received. */
export function isAuthoritativelyNotReceived(summary: GoodsReceiptSummary): boolean {
  return summary.state === "not_received";
}
