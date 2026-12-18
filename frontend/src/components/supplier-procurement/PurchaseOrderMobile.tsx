"use client";

import Link from "next/link";
import type { MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail } from "@/api/purchase-orders";
import type { ReceiptLineDraft } from "./GoodsReceiptForm";
import { Icon, fmtDate, money } from "./ui";

export function PurchaseOrderMobile({
  order,
  vendorName,
  receipts,
  lines,
  status,
  onRecord,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  receipts: MatchingReceipt[];
  lines: ReceiptLineDraft[];
  status: "open" | "partial" | "matched" | "closed";
  onRecord: () => void;
}) {
  const statusConfig = {
    open: { label: "Open", cls: "bg-[#ECECFF] text-[#0040DB]", icon: "schedule" },
    partial: { label: "Partially Matched", cls: "bg-[#FFF6E0] text-[#8A5A00]", icon: "schedule" },
    matched: { label: "Matched", cls: "bg-[#EFFAF4] text-[#0F6B4A]", icon: "check_circle" },
    closed: { label: "Closed", cls: "bg-[#ECEEF4] text-[#3E4863]", icon: "lock" },
  }[status];
  const lineByKey = new Map(lines.map((l) => [l.key, l]));
  return (
    <div className="w-full max-w-[390px] mx-auto min-h-screen bg-[#F7F9FF] flex flex-col">
      <header className="sticky top-0 z-30 bg-white shadow-sm flex justify-between items-center w-full px-2 h-14">
        <div className="flex items-center gap-1">
          <Link aria-label="Back to Purchase Orders" href="/dashboard/purchase-orders" className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#151A32] hover:bg-[#F3F2FF]">
            <Icon name="arrow_back" size={22} />
          </Link>
          <h1 className="sp-title-md font-bold tracking-tight text-[#151A32]">Purchase Order</h1>
        </div>
        <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm mr-2">Workspace data</span>
      </header>

      <main className="flex-1 px-4 py-4 space-y-5">
        <section aria-label="Purchase Order Summary" className="bg-white border border-[#DCE3F7] rounded-xl p-4 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <h2 className="sp-headline-sm font-bold text-[#151A32] tracking-tight tabular-nums">{order.po_number}</h2>
            <span className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full sp-label-sm shrink-0 ${statusConfig.cls}`}><Icon name={statusConfig.icon} size={14} />{statusConfig.label}</span>
          </div>
          <p className="sp-body-md text-[#5D6886] mt-1">{vendorName}</p>
          <div className="mt-3 pt-3 border-t border-[#DCE3F7] flex items-baseline justify-between gap-3">
            <span className="sp-label-sm text-[#5D6886] uppercase">Original Amount</span>
            <span className="sp-financial-lg text-[#151A32] tabular-nums">{money(Number(order.amount), order.currency)} {order.currency}</span>
          </div>
          <div className="mt-2 flex items-center justify-between sp-body-sm text-[#5D6886]"><span>PO Date: {fmtDate(order.issued_date)}</span><span>Expected: {fmtDate(order.expiry_date)}</span></div>
        </section>

        <section aria-label="Receipt Evidence" className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="sp-title-md text-[#151A32]">Receipt Evidence</h2>
            <span className="sp-label-md text-[#5D6886] tabular-nums">{receipts.length} receipt{receipts.length === 1 ? "" : "s"}</span>
          </div>
          {receipts.map((receipt) => (
            <article key={receipt.id} className="bg-white border border-[#DCE3F7] rounded-xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="sp-title-sm text-[#151A32] tabular-nums">{receipt.receipt_number || `GRN-${receipt.id.slice(0, 4)}`}</span>
                  <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm"><Icon name="check_circle" size={14} />Posted</span>
                </div>
                <Link aria-label={`Open receipt ${receipt.receipt_number || receipt.id}`} href={`/dashboard/purchase-orders/${encodeURIComponent(order.id)}?evidence=${encodeURIComponent(receipt.id)}`} className="text-[#5D6886]"><Icon name="chevron_right" size={18} /></Link>
              </div>
              <div className="sp-body-sm text-[#5D6886] tabular-nums">Received: {fmtDate(receipt.received_at || null)}</div>
              <ul className="space-y-2 pt-2 border-t border-[#DCE3F7]">
                {(receipt.lines || []).map((line) => {
                  const poLine = line.purchase_order_line_id ? lineByKey.get(line.purchase_order_line_id) : undefined;
                  return (
                    <li key={line.id} className="flex items-start justify-between gap-3 sp-body-md text-[#151A32]">
                      <span>{line.description || poLine?.description || "Received item"}</span>
                      <span className="sp-financial-md text-[#151A32] tabular-nums shrink-0">Qty: {line.quantity_received} {line.unit_of_measure || "EA"}</span>
                    </li>
                  );
                })}
                {!receipt.lines?.length && <li className="sp-body-sm text-[#5D6886]">No receipt line details returned.</li>}
              </ul>
            </article>
          ))}
          {!receipts.length && (
            <div className="bg-white border border-dashed border-[#DCE3F7] rounded-xl p-6 text-center">
              <div className="w-11 h-11 mx-auto rounded-full bg-[#ECECFF] text-[#0040DB] flex items-center justify-center"><Icon name="inventory_2" size={22} /></div>
              <p className="sp-title-sm text-[#151A32] mt-3">No goods receipts recorded</p>
              <p className="sp-body-sm text-[#5D6886] mt-1">Record a goods receipt to provide matching evidence for incoming supplier invoices.</p>
            </div>
          )}
        </section>

        {status !== "closed" && (
          <button type="button" onClick={onRecord} className="w-full min-h-[44px] rounded-lg bg-[#315CF6] text-white sp-title-sm flex items-center justify-center gap-2"><Icon name="add_box" size={18} />Record Goods Receipt</button>
        )}
      </main>
    </div>
  );
}
