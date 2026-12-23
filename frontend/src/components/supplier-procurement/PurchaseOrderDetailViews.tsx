"use client";

import type { MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail } from "@/api/purchase-orders";
import type { ReceiptLineDraft } from "./GoodsReceiptForm";
import { receiptUnits } from "@/lib/goodsReceipts";
import { moneyIn } from "./ui";
import { numberOrNull } from "@/lib/financialValues";

/**
 * Purchase-order line quantities and the derived received figures.
 *
 * Kept out of the page so the arithmetic that feeds "Received", "still open"
 * and the per-line comparison has one implementation. Voided receipts never
 * contribute (see `receiptUnits`).
 */

export interface PoMetrics {
  /** The order amount, or null when the workspace returned no readable one (never zero). */
  amount: number | null;
  receivedValue: number;
  /** False when a received line had no readable unit price, so `receivedValue` is a floor. */
  receivedPriced: boolean;
  remaining: number | null;
  receivedPct: number | null;
  unitsOrdered: number;
  unitsReceived: number;
  /** The matched/billed amount, or null when it was not returned. */
  billed: number | null;
}

export function computePoMetrics(order: PurchaseOrderDetail, lines: ReceiptLineDraft[], receipts: MatchingReceipt[]): PoMetrics {
  // Financial correctness gate: `Number(x || 0)` turned a missing amount or price into 0 and
  // understated every derived figure. Unreadable values stay null and are excluded.
  const amount = numberOrNull(order.amount);
  const billed = numberOrNull(order.matched_amount);
  let receivedValue = 0;
  let receivedPriced = true;
  let unitsOrdered = 0;
  let unitsReceived = 0;
  lines.forEach((l) => {
    unitsOrdered += numberOrNull(l.quantityOrdered) ?? 0;
    const r = numberOrNull(l.quantityReceived) ?? 0;
    unitsReceived += r;
    const price = numberOrNull(l.unitPrice);
    if (price === null) {
      if (r > 0) receivedPriced = false;
    } else {
      receivedValue += r * price;
    }
  });
  if (receivedValue === 0 && receipts.length) {
    // `receiptUnits` returns zero for a voided receipt: retired evidence never
    // moves a received-value figure.
    const receiptQty = receipts.reduce((sum, r) => sum + receiptUnits(r), 0);
    const linePrice = lines.map((l) => numberOrNull(l.unitPrice)).find((p): p is number => p !== null && p > 0) ?? null;
    if (linePrice === null) {
      if (receiptQty > 0) receivedPriced = false;
    } else {
      receivedValue = receiptQty * linePrice;
    }
  }
  if (receivedValue === 0 && billed !== null && billed > 0) receivedValue = billed;
  const remaining = amount === null || !receivedPriced ? null : Math.max(0, amount - receivedValue);
  const receivedPct = amount === null || amount <= 0 ? null : Math.min(100, (receivedValue / amount) * 100);
  return {
    amount,
    receivedValue,
    receivedPriced,
    remaining,
    receivedPct,
    unitsOrdered,
    unitsReceived,
    billed,
  };
}

/** Ordered / previously received / remaining per line (design page 36 "Order lines"). */
export function PoLineItemsTable({ order, lines, title = "Order lines" }: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  title?: string;
}) {
  return (
    <section className="bg-white rounded-2xl border border-[#E9EEF7] overflow-hidden">
      <div className="px-4 py-3.5 flex items-center justify-between gap-3 border-b border-[#E9EEF7]">
        <h2 className="sp-title-md text-[#151A32]">{title}</h2>
        <span className="sp-body-sm text-[#5D6886]">All amounts in {order.currency}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="h-10 bg-[#F7FAFF] border-b border-[#E9EEF7] sp-label-sm uppercase text-[#5D6886]">
              <th className="px-4 font-semibold">Item</th>
              <th className="px-3 font-semibold text-right">Ordered</th>
              <th className="px-3 font-semibold text-right">Received</th>
              <th className="px-3 font-semibold text-right">Remaining</th>
              <th className="px-4 font-semibold text-right">Line total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E9EEF7] sp-body-md">
            {lines.map((line, index) => {
              const remaining = line.quantityOrdered > 0 ? line.quantityOrdered - line.quantityReceived : 0;
              const receivedTone = remaining <= 0 && line.quantityOrdered > 0 ? "text-[#0F6B4A]" : line.quantityReceived > 0 ? "text-[#8A5A00]" : "text-[#5D6886]";
              const total = line.lineTotal || line.quantityOrdered * line.unitPrice;
              return (
                <tr key={line.key} className="hover:bg-[#F7FAFF]">
                  <td className="px-4 py-3">
                    <div className="sp-title-sm text-[#151A32]">{line.description}</div>
                    <div className="sp-body-sm text-[#5D6886]">{line.sku ? `SKU: ${line.sku}` : `Line ${String(index + 1).padStart(2, "0")}`}</div>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{line.quantityOrdered || "—"}</td>
                  <td className={`px-3 py-3 text-right tabular-nums ${receivedTone}`}>{line.quantityReceived}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{Math.max(0, remaining)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#151A32]">{moneyIn(total, order.currency)}</td>
                </tr>
              );
            })}
            {!lines.length && (
              <tr><td colSpan={5} className="px-4 py-6 text-center sp-body-sm text-[#5D6886]">No order lines were returned for this purchase order.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
