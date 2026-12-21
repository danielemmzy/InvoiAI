"use client";

import Link from "next/link";
import type { MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail } from "@/api/purchase-orders";
import type { ReceiptLineDraft } from "./GoodsReceiptForm";
import { Icon, fmtDate, fmtDateTime, money, titleCase } from "./ui";
import { LinkedInvoicesCard } from "./LinkedInvoicesCard";
import { activeReceipts, isReceiptVoided, receiptStatusMeta, receiptUnits, receiptValue, type ReceiptStatusMeta } from "@/lib/goodsReceipts";

const RECEIPT_STATUS_STYLE: Record<ReceiptStatusMeta["tone"], { cls: string; icon: string }> = {
  success: { cls: "bg-[#EFFAF4] text-[#0F6B4A]", icon: "verified" },
  warning: { cls: "bg-[#FFF6E0] text-[#8A5A00]", icon: "schedule" },
  danger: { cls: "bg-[#FDF1F2] text-[#B4232F]", icon: "block" },
  neutral: { cls: "bg-[#ECEEF4] text-[#3E4863]", icon: "schedule" },
};

/** Authoritative receipt status. Never a hardcoded "Verified". */
export function ReceiptStatusBadge({ status, icon: iconOverride }: { status: string | null | undefined; icon?: string }) {
  const meta = receiptStatusMeta(status);
  const style = RECEIPT_STATUS_STYLE[meta.tone];
  return (
    <span className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full sp-label-sm uppercase ${style.cls}`}>
      <Icon name={iconOverride ?? style.icon} size={14} />{meta.label}
    </span>
  );
}

export interface PoMetrics {
  amount: number;
  receivedValue: number;
  remaining: number;
  receivedPct: number;
  unitsOrdered: number;
  unitsReceived: number;
  billed: number;
}

export function computePoMetrics(order: PurchaseOrderDetail, lines: ReceiptLineDraft[], receipts: MatchingReceipt[]): PoMetrics {
  const amount = Number(order.amount || 0);
  let receivedValue = 0;
  let unitsOrdered = 0;
  let unitsReceived = 0;
  lines.forEach((l) => {
    unitsOrdered += l.quantityOrdered;
    const r = Number(l.quantityReceived || 0);
    unitsReceived += r;
    receivedValue += r * Number(l.unitPrice || 0);
  });
  if (receivedValue === 0 && receipts.length) {
    // `receiptUnits` returns zero for a voided receipt: retired evidence never
    // moves a received-value figure.
    const receiptQty = receipts.reduce((sum, r) => sum + receiptUnits(r), 0);
    const linePrice = lines.find((l) => l.unitPrice > 0)?.unitPrice ?? 0;
    receivedValue = receiptQty * linePrice;
  }
  if (receivedValue === 0 && Number(order.matched_amount || 0) > 0) receivedValue = Number(order.matched_amount);
  const remaining = Math.max(0, amount - receivedValue);
  const receivedPct = amount > 0 ? Math.min(100, (receivedValue / amount) * 100) : 0;
  return {
    amount,
    receivedValue,
    remaining,
    receivedPct,
    unitsOrdered,
    unitsReceived,
    billed: Number(order.matched_amount || 0),
  };
}

export function PoStatusPill({ status }: { status: "open" | "partial" | "closed" | "matched" }) {
  const config = {
    open: { label: "Open", cls: "bg-[#ECECFF] text-[#0040DB]", icon: "schedule" },
    partial: { label: "Partially Received", cls: "bg-[#FFF6E0] text-[#8A5A00]", icon: "schedule" },
    closed: { label: "Closed", cls: "bg-[#ECEEF4] text-[#3E4863] border border-[#DCE3F7]", icon: "lock" },
    matched: { label: "Matched", cls: "bg-[#EFFAF4] text-[#0F6B4A]", icon: "check_circle" },
  }[status];
  return <span className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full sp-label-sm font-semibold uppercase ${config.cls}`}><Icon name={config.icon} size={14} />{config.label}</span>;
}

export function PoHeader({
  order,
  vendorName,
  vendorCode,
  status,
  hasReceipts,
  canRecord,
  onRecord,
  onExport,
  onAudit,
  closed,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  vendorCode?: string;
  status: "open" | "partial" | "closed" | "matched";
  hasReceipts: boolean;
  canRecord: boolean;
  onRecord: () => void;
  onExport: () => void;
  onAudit?: () => void;
  closed?: boolean;
}) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
        <Link href="/dashboard/purchase-orders" className="hover:text-[#0040DB] transition-colors">Purchase Orders &amp; Receipts</Link>
        <Icon name="chevron_right" size={16} />
        <span className="text-[#151A32] font-medium">{order.po_number}</span>
      </nav>
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="sp-headline-lg text-[#151A32]">{order.po_number}</h1>
            <PoStatusPill status={status} />
          </div>
          <p className="sp-body-md text-[#5D6886]">
            <Link href={order.vendor_id ? `/dashboard/vendors/${encodeURIComponent(order.vendor_id)}` : "/dashboard/vendors"} className="hover:text-[#0040DB] font-medium text-[#151A32]">{vendorName}</Link>
            {vendorCode ? ` (${vendorCode})` : ""}
            <span className="mx-2">·</span>Issued {fmtDate(order.issued_date)}
            {order.expiry_date ? <><span className="mx-2">·</span>Expected {fmtDate(order.expiry_date)}</> : null}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {closed && onAudit && (
            <button type="button" onClick={onAudit} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="history" size={18} />Audit Log</button>
          )}
          <button type="button" onClick={onExport} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="download" size={18} />Export PDF</button>
          {!closed && (
            <button
              type="button"
              onClick={onRecord}
              disabled={!canRecord}
              title={canRecord ? undefined : "Your role can view this purchase order but cannot record goods receipts in this workspace."}
              aria-describedby={canRecord ? undefined : "record-receipt-denied-reason"}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md disabled:opacity-60"
            >
              <Icon name={hasReceipts ? "add" : "add_box"} size={18} />Record Goods Receipt
            </button>
          )}
          {!closed && !canRecord && (
            <span id="record-receipt-denied-reason" className="sp-body-sm text-[#5D6886]">Record Goods Receipt needs the finance-manage permission in this workspace.</span>
          )}
        </div>
      </div>
    </>
  );
}

export function PoLineItemsTable({
  order,
  lines,
  compact,
  title = "PO Line Items",
}: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  compact?: boolean;
  title?: string;
}) {
  return (
    <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <h2 className="sp-title-md text-[#151A32]">{title}</h2>
          <span className="inline-flex items-center justify-center px-2 h-5 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm">{lines.length} Item{lines.length === 1 ? "" : "s"}</span>
        </div>
        <span className="sp-body-sm text-[#5D6886]">{compact ? `All amounts in ${order.currency}` : `All amounts in ${order.currency}`}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase">
              <th className="px-6 py-2.5 font-semibold">Description</th>
              <th className="px-4 py-2.5 text-right font-semibold">Qty Ordered</th>
              {!compact && <th className="px-4 py-2.5 text-right font-semibold">Qty Received</th>}
              <th className="px-4 py-2.5 text-right font-semibold">Unit Price</th>
              <th className="px-6 py-2.5 text-right font-semibold">Line Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
            {lines.map((line, index) => {
              const remaining = line.quantityOrdered > 0 ? line.quantityOrdered - line.quantityReceived : 0;
              const receivedTone = remaining <= 0 && line.quantityOrdered > 0 ? "text-[#0F6B4A]" : line.quantityReceived > 0 ? "text-[#8A5A00]" : "text-[#5D6886]";
              const total = line.lineTotal || line.quantityOrdered * line.unitPrice;
              return (
                <tr key={line.key} className="h-12 hover:bg-[#F7F9FF] transition-colors">
                  <td className="px-6 py-3">
                    <div className="sp-title-sm text-[#151A32]">{line.description}</div>
                    <div className="sp-body-sm text-[#5D6886]">{line.sku ? `SKU: ${line.sku}` : `Line ${String(index + 1).padStart(2, "0")}`}</div>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums sp-financial-md">{line.quantityOrdered || "—"}</td>
                  {!compact && <td className={`px-4 py-3 text-right tabular-nums sp-financial-md font-medium ${receivedTone}`}>{line.quantityReceived}</td>}
                  <td className="px-4 py-3 text-right tabular-nums sp-financial-md">{money(line.unitPrice, order.currency)}</td>
                  <td className="px-6 py-3 text-right tabular-nums sp-financial-md text-[#151A32]">{money(total, order.currency)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="h-12 bg-[#F7F9FF] border-t border-[#DCE3F7]">
              <td className="px-6 sp-title-sm text-[#5D6886] text-right" colSpan={compact ? 3 : 4}>Total Purchase Order Value</td>
              <td className="px-6 text-right sp-financial-md text-[#151A32] tabular-nums">{money(Number(order.amount), order.currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export function PoLinkedReceiptsCard({
  order,
  receipts,
  metrics,
  onInspect,
  onViewAll,
}: {
  order: PurchaseOrderDetail;
  receipts: MatchingReceipt[];
  metrics: PoMetrics;
  onInspect: (receipt: MatchingReceipt) => void;
  onViewAll: () => void;
}) {
  const active = activeReceipts(receipts);
  const latest = active[0];
  return (
    <aside className="xl:col-span-4 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-sm space-y-5">
      <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
        <h2 className="sp-title-md text-[#151A32]">Linked Goods Receipts</h2>
        <span className="inline-flex items-center justify-center px-2.5 h-6 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm">{active.length} Receipt{active.length === 1 ? "" : "s"}</span>
      </div>
      {latest ? (
        <div className="p-4 rounded-xl border border-[#DCE3F7] bg-[#F7F9FF] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Icon name="inventory_2" size={20} className="text-[#315CF6]" />
              <span className="sp-title-md text-[#151A32]">{latest.receipt_number || `GRN-${latest.id.slice(0, 4)}`}</span>
            </div>
            <ReceiptStatusBadge status={latest.status} icon="check_circle" />
          </div>
          <div className="space-y-2 pt-1 sp-body-md">
            <div className="flex items-center justify-between"><span className="text-[#5D6886]">Receipt Date</span><span className="text-[#151A32] font-medium">{fmtDate(latest.received_at || null)}</span></div>
            <div className="flex items-center justify-between"><span className="text-[#5D6886]">Received Amount</span><span className="sp-financial-md text-[#151A32] tabular-nums">{money(metrics.receivedValue, order.currency)}</span></div>
            <div className="flex items-center justify-between"><span className="text-[#5D6886]">Remaining Balance</span><span className="sp-financial-md text-[#8A5A00] tabular-nums">{money(metrics.remaining, order.currency)}</span></div>
          </div>
          <div className="pt-2 space-y-1.5">
            <div className="flex items-center justify-between sp-label-sm text-[#5D6886]"><span>Receipt Progress</span><span className="tabular-nums">{metrics.receivedPct.toFixed(1)}%</span></div>
            <div className="w-full h-2 rounded-full bg-[#E6E9F5] overflow-hidden"><div className="h-full bg-[#315CF6] rounded-full" style={{ width: `${metrics.receivedPct}%` }} /></div>
          </div>
          <button type="button" onClick={() => onInspect(latest)} className="w-full mt-1 min-h-[38px] rounded-lg bg-white border border-[#DCE3F7] sp-label-sm text-[#0040DB] hover:bg-[#F3F2FF]">Inspect Receipt Evidence</button>
        </div>
      ) : (
        <div className="p-4 rounded-xl border border-dashed border-[#DCE3F7] bg-[#F7F9FF] text-center space-y-2">
          <Icon name="inventory_2" size={26} className="text-[#5D6886]" />
          <p className="sp-title-sm text-[#151A32]">No goods receipts recorded</p>
          <p className="sp-body-sm text-[#5D6886]">Record a goods receipt to provide matching evidence for incoming supplier invoices.</p>
        </div>
      )}
      {active.length > 1 && (
        <button type="button" onClick={onViewAll} className="w-full min-h-[40px] rounded-lg border border-[#DCE3F7] bg-white sp-title-sm text-[#151A32] hover:bg-[#F3F2FF]">View all {active.length} linked receipts</button>
      )}
      <div className="pt-1 flex items-center gap-2 text-[#5D6886] sp-body-sm">
        <Icon name="verified_user" size={16} />
        <span>{active.length ? "Receipt evidence available for matching." : "Awaiting first receipt."}</span>
      </div>
    </aside>
  );
}

export function PoReceiptsTable({ receipts, onInspect }: { receipts: MatchingReceipt[]; onInspect: (r: MatchingReceipt) => void }) {
  return (
    <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
        <h2 className="sp-title-md text-[#151A32]">Goods Receipt Notes (GRNs)</h2>
        <span className="sp-body-sm text-[#5D6886]">Select a receipt to inspect evidence</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase">
              <th className="px-5 font-semibold">GRN ID</th>
              <th className="px-4 font-semibold">Received Date</th>
              <th className="px-4 font-semibold text-right">Units Recv.</th>
              <th className="px-4 font-semibold">Status</th>
              <th className="px-4 font-semibold text-right">Evidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
            {!receipts.length && <tr><td colSpan={5} className="px-5 py-8 text-center sp-body-sm text-[#5D6886]">No goods receipts recorded for this purchase order.</td></tr>}
            {receipts.map((receipt) => {
              const units = receiptUnits(receipt);
              return (
                <tr key={receipt.id} className={`h-12 hover:bg-[#F7F9FF]${isReceiptVoided(receipt.status) ? " text-[#5D6886]" : ""}`}>
                  <td className={`px-5 font-semibold ${isReceiptVoided(receipt.status) ? "text-[#5D6886] line-through" : "text-[#0040DB]"}`}>{receipt.receipt_number || `GRN-${receipt.id.slice(0, 4)}`}</td>
                  <td className="px-4 text-[#5D6886]">{fmtDateTime(receipt.received_at || null)}</td>
                  <td className="px-4 text-right sp-financial-md tabular-nums">{isReceiptVoided(receipt.status) ? "—" : units}</td>
                  <td className="px-4"><ReceiptStatusBadge status={receipt.status} /></td>
                  <td className="px-4 text-right"><button type="button" onClick={() => onInspect(receipt)} className="px-2.5 py-1 rounded-lg text-[#0040DB] hover:bg-[#F3F2FF] sp-title-sm">Inspect GRN</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function PoOverview({
  order,
  lines,
  receipts,
  metrics,
  vendorName,
  vendorCode,
  onInspect,
  vendorRisk,
}: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  receipts: MatchingReceipt[];
  metrics: PoMetrics;
  vendorName: string;
  vendorCode?: string;
  onInspect: (r: MatchingReceipt) => void;
  vendorRisk?: { score?: number | null; level?: string | null; fraudFlags?: number | null; anomalyCount?: number | null };
}) {
  const meta = (order.metadata ?? {}) as Record<string, unknown>;
  const metaText = (key: string) => (typeof meta[key] === "string" ? meta[key] as string : null);
  return (
    <div className="space-y-6">
      <section className="bg-white rounded-2xl border border-[#DCE3F7] p-6 shadow-sm">
        <div className="flex items-center justify-between pb-4 mb-5 border-b border-[#DCE3F7]">
          <div className="flex items-center gap-2.5"><Icon name="description" size={20} className="text-[#315CF6]" /><h2 className="sp-title-md text-[#151A32]">PO Header Information</h2></div>
          <span className="sp-body-sm text-[#5D6886]">Synced from workspace records</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          <Field label="PO Reference" value={order.po_number} strong />
          <Field label="Supplier" value={`${vendorName}${vendorCode ? ` (${vendorCode})` : ""}`} strong />
          <Field label="PO Date" value={fmtDate(order.issued_date)} />
          <Field label="Currency" value={order.currency} />
          <Field label="Total Amount" value={money(metrics.amount, order.currency)} financial />
          <Field label="Status" value={titleCase(String(order.status || (order.is_open ? "open" : "closed")))} />
        </div>
        <div className="mt-6 pt-5 border-t border-[#DCE3F7] grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Field label="Payment Terms" value={metaText("payment_terms") || "—"} small />
          <Field label="Cost Center" value={metaText("cost_center") || "—"} small />
          <Field label="Requester" value={metaText("requester") || "—"} small />
          <div className="flex flex-col gap-0.5">
            <span className="sp-body-sm text-[#5D6886]">Received to Date</span>
            <span className="sp-title-sm text-[#0F6B4A] tabular-nums">{money(metrics.receivedValue, order.currency)} ({metrics.receivedPct.toFixed(1)}%)</span>
          </div>
        </div>
      </section>
      <PoLineItemsTable order={order} lines={lines} title="Authorized Line Items" />
      <PoReceiptsTable receipts={receipts} onInspect={onInspect} />
      <LinkedInvoicesCard purchaseOrderId={order.id} currency={order.currency} risk={vendorRisk} />
    </div>
  );
}

function Field({ label, value, strong, financial, small }: { label: string; value: string; strong?: boolean; financial?: boolean; small?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="sp-label-sm text-[#5D6886] uppercase">{label}</span>
      <span className={`${financial ? "sp-financial-lg" : small ? "sp-body-sm text-[#5D6886]" : strong ? "sp-title-md" : "sp-body-lg"} text-[#151A32] tabular-nums`}>{value}</span>
    </div>
  );
}

export function PoNoReceipts({
  order,
  lines,
  vendorName,
  metrics,
  onRecord,
}: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  vendorName: string;
  metrics: PoMetrics;
  onRecord: () => void;
}) {
  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Ordered Amount" value={money(metrics.amount, order.currency)} />
        <StatCard label="Received Amount" value={money(0, order.currency)} />
        <StatCard label="Invoiced Amount" value={money(metrics.billed, order.currency)} />
        <StatCard label="Remaining to Receive" value={money(metrics.remaining || metrics.amount, order.currency)} />
      </section>
      <PoLineItemsTable order={order} lines={lines} />
      <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm p-10 text-center">
        <div className="w-14 h-14 mx-auto rounded-full bg-[#ECECFF] text-[#0040DB] flex items-center justify-center"><Icon name="inventory_2" size={28} /></div>
        <h2 className="sp-title-md text-[#151A32] mt-4">No goods receipts recorded</h2>
        <p className="sp-body-md text-[#5D6886] mt-1 max-w-md mx-auto">Record a goods receipt to provide matching evidence for incoming supplier invoices for {vendorName}.</p>
        <button type="button" onClick={onRecord} className="mt-5 inline-flex items-center gap-2 min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md"><Icon name="add" size={18} />Record Goods Receipt</button>
      </section>
    </div>
  );
}

function StatCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" }) {
  return (
    <div className="bg-white rounded-xl border border-[#DCE3F7] p-5 shadow-sm flex flex-col gap-1">
      <span className="sp-label-sm text-[#5D6886] uppercase">{label}</span>
      <span className={`sp-financial-lg tabular-nums ${tone === "good" ? "text-[#0F6B4A]" : "text-[#151A32]"}`}>{value}</span>
      {sub && <span className="sp-body-sm text-[#5D6886]">{sub}</span>}
    </div>
  );
}

export function PoLinkedLayout({
  order,
  lines,
  receipts,
  metrics,
  vendorName,
  onRecord,
  onInspect,
}: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  receipts: MatchingReceipt[];
  metrics: PoMetrics;
  vendorName: string;
  onRecord: () => void;
  onInspect: (r: MatchingReceipt) => void;
}) {
  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total PO Value" value={money(metrics.amount, order.currency)} sub={`${lines.length} line items`} />
        <StatCard label="Received to Date" value={money(metrics.receivedValue, order.currency)} sub={`${metrics.receivedPct.toFixed(1)}% of total order`} tone="good" />
        <StatCard label="Remaining Open" value={money(metrics.remaining, order.currency)} sub={`${Math.max(0, metrics.unitsOrdered - metrics.unitsReceived)} units pending delivery`} />
        <StatCard label="Linked Receipts" value={`${activeReceipts(receipts).length} Verified`} sub={receipts[0]?.received_at ? `Last received ${fmtDate(receipts[0].received_at)}` : "No receipts"} />
      </section>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-6">
          <PoReceiptsTable receipts={receipts} onInspect={onInspect} />
          <PoLineItemsTable order={order} lines={lines} />
        </div>
        <aside className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-[#DCE3F7] rounded-xl p-5 shadow-sm space-y-3">
            <h2 className="sp-title-md text-[#151A32]">Receipt Coverage</h2>
            <div className="space-y-2 sp-body-sm">
              <div className="flex justify-between"><span className="text-[#5D6886]">Supplier</span><span className="text-[#151A32] font-medium">{vendorName}</span></div>
              <div className="flex justify-between"><span className="text-[#5D6886]">Original Amount</span><span className="sp-financial-md text-[#151A32]">{money(metrics.amount, order.currency)}</span></div>
              <div className="flex justify-between"><span className="text-[#5D6886]">Invoiced / Matched</span><span className="sp-financial-md text-[#151A32]">{money(metrics.billed, order.currency)}</span></div>
              <div className="pt-2">
                <div className="flex justify-between sp-label-sm text-[#5D6886] mb-1"><span>Receipt progress</span><span>{metrics.receivedPct.toFixed(1)}%</span></div>
                <div className="h-2 rounded-full bg-[#E6E9F5] overflow-hidden"><div className="h-full bg-[#315CF6]" style={{ width: `${metrics.receivedPct}%` }} /></div>
              </div>
            </div>
            <button type="button" onClick={onRecord} className="w-full min-h-[42px] rounded-lg bg-[#315CF6] text-white sp-label-md hover:bg-[#0040DB] flex items-center justify-center gap-2"><Icon name="add_box" size={18} />Record Goods Receipt</button>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function PoEvidencePanel({
  order,
  receipt,
  lines,
  onClose,
  vendorRisk,
}: {
  order: PurchaseOrderDetail;
  receipt: MatchingReceipt;
  lines: ReceiptLineDraft[];
  onClose: () => void;
  vendorRisk?: { score?: number | null; level?: string | null; fraudFlags?: number | null; anomalyCount?: number | null };
}) {
  const receiptLines = receipt.lines || [];
  // Accepted quantity is only ever shown when the workspace actually returned it.
  const acceptedValues = receiptLines
    .map((l) => l.quantity_accepted)
    .filter((v): v is number | string => v !== null && v !== undefined && Number.isFinite(Number(v)))
    .map((v) => Number(v));
  const acceptedTotal = acceptedValues.reduce((sum, v) => sum + v, 0);
  const receivedTotal = receiptLines.reduce((sum, l) => sum + Number(l.quantity_received || 0), 0);
  const acceptedSummary = acceptedValues.length === 0
    ? null
    : acceptedTotal === receivedTotal
      ? `Accepted quantity: ${acceptedTotal} of ${receivedTotal} received units accepted by the workspace.`
      : `Accepted quantity: ${acceptedTotal} of ${receivedTotal} received units. The difference is not accepted and remains outstanding.`;
  return (
    <aside className="w-full xl:w-[560px] shrink-0 bg-white border-l border-[#DCE3F7] shadow-[0_10px_26px_rgba(16,21,45,0.07)] flex flex-col overflow-hidden">
      <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between gap-3 bg-white shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#ECECFF] text-[#0040DB] flex items-center justify-center shrink-0"><Icon name="inventory_2" size={20} /></div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="sp-title-md text-[#151A32] truncate">Receipt Evidence: {receipt.receipt_number || `GRN-${receipt.id.slice(0, 4)}`}</h2>
              <ReceiptStatusBadge status={receipt.status} />
            </div>
            <p className="sp-body-sm text-[#5D6886]">Against Purchase Order <span className="text-[#151A32] font-medium">{order.po_number}</span></p>
          </div>
        </div>
        <button type="button" aria-label="Close panel" onClick={onClose} className="w-11 h-11 rounded-lg text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] flex items-center justify-center shrink-0"><Icon name="close" size={20} /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {isReceiptVoided(receipt.status) && (
          <div role="status" className="flex items-start gap-2 p-3 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 sp-body-sm text-[#B4232F]">
            <Icon name="block" size={18} className="shrink-0 mt-0.5" />
            <span>This receipt has been voided by the workspace. Its lines are shown for audit only and are excluded from received, remaining and fulfilment figures.</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7]">
          <Meta label="Receipt Reference" value={receipt.receipt_number || receipt.id.slice(0, 8)} />
          <Meta label="Received Date" value={fmtDateTime(receipt.received_at || null)} />
          <Meta label="Status" value={receiptStatusMeta(receipt.status).label} />
          <Meta label="Source" value={titleCase(String((receipt as { source?: string }).source || "manual"))} />
        </div>
        {acceptedSummary && (
          <p className="sp-body-sm text-[#5D6886]" data-testid="receipt-accepted-summary">{acceptedSummary}</p>
        )}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="sp-title-sm text-[#151A32]">Line-by-Line Quantities Received</h3>
            <span className="sp-body-sm text-[#5D6886]">{receiptLines.length} line{receiptLines.length === 1 ? "" : "s"}</span>
          </div>
          <div className="border border-[#DCE3F7] rounded-xl overflow-hidden bg-white">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase">
                  <th className="px-4 font-semibold">Item / SKU</th>
                  <th className="px-3 font-semibold text-right">Ordered</th>
                  <th className="px-3 font-semibold text-right">Recv.</th>
                  <th className="px-4 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                {receiptLines.map((line) => {
                  const poLine = lines.find((l) => l.key === line.purchase_order_line_id) || lines.find((l) => l.description === line.description);
                  const ordered = line.quantity_ordered ?? poLine?.quantityOrdered ?? "—";
                  const received = Number(line.quantity_received || 0);
                  const complete = Number(ordered) > 0 && received >= Number(ordered);
                  return (
                    <tr key={line.id} className="min-h-12">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#151A32]">{line.description || "Unlabeled line"}</div>
                        <div className="text-[#5D6886] text-[11px]">{line.sku || "No SKU"}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right sp-financial-md text-[#5D6886] tabular-nums">{ordered}</td>
                      <td className="px-3 py-2.5 text-right sp-financial-md text-[#151A32] tabular-nums">{received}</td>
                      <td className="px-4 py-2.5 text-right"><span className={`inline-flex items-center h-6 px-2 rounded-full sp-label-sm uppercase ${complete ? "bg-[#EFFAF4] text-[#0F6B4A]" : "bg-[#FFF6E0] text-[#8A5A00]"}`}>{complete ? "Complete" : "Partial"}</span></td>
                    </tr>
                  );
                })}
                {!receiptLines.length && <tr><td colSpan={4} className="px-4 py-6 text-center sp-body-sm text-[#5D6886]">No receipt line details were returned by the API.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <LinkedInvoicesCard purchaseOrderId={order.id} currency={order.currency} risk={vendorRisk} />
        <div className="p-4 rounded-xl border border-[#DCE3F7] bg-[#F7F9FF] flex items-start gap-2 sp-body-sm text-[#5D6886]">
          <Icon name="info" size={18} className="shrink-0 mt-0.5" />
          <span>Receipt quantities are recorded against this purchase order. Receipt attachment previews are not returned by the goods-receipt API; no packing-slip image is fabricated.</span>
        </div>
      </div>
      <div className="px-6 py-4 border-t border-[#DCE3F7] bg-[#F7F9FF] flex items-center justify-between shrink-0">
        <span className="sp-body-sm text-[#5D6886]">Receipt evidence &amp; linked AP records</span>
        <button type="button" onClick={onClose} className="min-h-[40px] px-4 rounded-lg border border-[#DCE3F7] bg-white sp-title-sm text-[#151A32] hover:bg-[#F3F2FF]">Close Evidence</button>
      </div>
    </aside>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="sp-label-sm text-[#5D6886] uppercase">{label}</span>
      <span className="sp-title-sm text-[#151A32]">{value}</span>
    </div>
  );
}

export function PoClosedLayout({
  order,
  lines,
  receipts,
  metrics,
  vendorName,
  onExport,
  onAudit,
}: {
  order: PurchaseOrderDetail;
  lines: ReceiptLineDraft[];
  receipts: MatchingReceipt[];
  metrics: PoMetrics;
  vendorName: string;
  onExport: () => void;
  onAudit?: () => void;
}) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
        <Link href="/dashboard/purchase-orders" className="flex items-center gap-1 hover:text-[#0040DB]"><Icon name="arrow_back" size={16} />Purchase Orders &amp; Receipts</Link>
        <span>/</span><span className="text-[#151A32] font-medium">{order.po_number}</span>
      </div>
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><h1 className="sp-headline-lg text-[#151A32]">{order.po_number}</h1><PoStatusPill status="closed" /></div>
          <p className="sp-body-md text-[#5D6886]">{vendorName} • Issued {fmtDate(order.issued_date)}{order.expiry_date ? ` • Closed ${fmtDate(order.expiry_date)}` : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          {onAudit && (
            <button type="button" onClick={onAudit} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="history" size={18} />Audit Log</button>
          )}
          <button type="button" onClick={onExport} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="download" size={18} />Export PDF</button>
        </div>
      </div>
      <div role="status" className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#F3F2FF] border border-[#DCE3F7] text-[#3E4863]">
        <Icon name="info" size={20} className="text-[#5D6886] shrink-0" />
        <p className="sp-body-md">This purchase order is closed. New goods receipts cannot be recorded.</p>
      </div>
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total PO Amount" value={money(metrics.amount, order.currency)} sub={`${order.currency} • ${lines.length} Line Items`} />
        <StatCard label="Total Received" value={money(metrics.receivedValue, order.currency)} sub={`${Math.round(metrics.receivedPct)}% Fulfilled`} />
        <StatCard label="Total Invoiced" value={money(metrics.billed, order.currency)} sub="Matched to this order" />
        <StatCard label="Remaining Open" value={money(metrics.remaining, order.currency)} sub={metrics.remaining <= 0 ? "No open balance" : "Balance remaining"} />
      </section>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          <PoLineItemsTable order={order} lines={lines} title="Line Items" />
          <section className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between"><h2 className="sp-title-md text-[#151A32]">Recorded Goods Receipts &amp; Invoices</h2><span className="sp-body-sm text-[#5D6886]">Historical records</span></div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase"><th className="px-6 font-semibold">Document ID</th><th className="px-4 font-semibold">Type</th><th className="px-4 font-semibold">Date</th><th className="px-4 font-semibold">Status</th><th className="px-6 text-right font-semibold">Amount</th></tr></thead>
                <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
                  {receipts.map((r) => {
                    const value = receiptValue(r);
                    return (
                      <tr key={r.id} className="h-12">
                        <td className={`px-6 font-medium ${isReceiptVoided(r.status) ? "text-[#5D6886] line-through" : "text-[#0040DB]"}`}>{r.receipt_number || `GRN-${r.id.slice(0, 4)}`}</td>
                        <td className="px-4 text-[#5D6886]">Goods Receipt</td>
                        <td className="px-4 text-[#5D6886]">{fmtDate(r.received_at || null)}</td>
                        <td className="px-4"><ReceiptStatusBadge status={r.status} icon="check_circle" /></td>
                        <td className="px-6 text-right sp-financial-md">{value === null ? "—" : money(value, order.currency)}</td>
                      </tr>
                    );
                  })}
                  {!receipts.length && <tr><td colSpan={5} className="px-6 py-6 text-center sp-body-sm text-[#5D6886]">No recorded goods receipts returned for this order.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <aside className="lg:col-span-4 bg-white rounded-xl border border-[#DCE3F7] p-5 shadow-sm space-y-3">
          <h2 className="sp-title-md text-[#151A32]">Order Snapshot</h2>
          <div className="space-y-2 sp-body-sm">
            <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Supplier</span><span className="text-[#151A32] font-medium text-right">{vendorName}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[#5D6886]">PO ID</span><span className="font-mono text-xs text-[#151A32] text-right">{order.id}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Description</span><span className="text-[#151A32] font-medium text-right">{order.description || "—"}</span></div>
            <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Line items</span><span className="text-[#151A32] font-medium">{lines.length}</span></div>
          </div>
        </aside>
      </div>
    </div>
  );
}
