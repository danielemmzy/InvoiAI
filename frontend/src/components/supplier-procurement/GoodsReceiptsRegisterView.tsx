"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueries } from "@tanstack/react-query";
import type { MatchingReceipt } from "@/api/ap";
import { apApi } from "@/api/ap";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { receiptUnits, receiptValue, summariseReceiptValues } from "@/lib/goodsReceipts";
import { Icon, UNKNOWN_FIGURE, figure, fmtDate, fmtDateTime, money, moneyIn, titleCase } from "./ui";

interface RegisterReceipt extends MatchingReceipt {
  poId: string;
  poNumber: string;
  vendorName: string;
  currency: string;
  notes?: string | null;
  source?: string | null;
}

function extractDeliveryNote(notes?: string | null) {
  if (!notes) return "—";
  const match = notes.match(/Delivery note:\s*([^·]+)/i);
  if (match) return match[1].trim();
  const first = notes.split("·")[0]?.trim();
  return first && !/^Warehouse:/i.test(first) ? first : "—";
}
function extractWarehouse(notes?: string | null) {
  if (!notes) return "—";
  const match = notes.match(/Warehouse:\s*([^·]+)/i);
  return match ? match[1].trim() : "—";
}
export function GoodsReceiptsRegisterView({
  orders,
  ordersLoading,
  ordersError = false,
  onRecord,
  onViewOrders,
  onViewVariance,
  onRefresh,
}: {
  orders: PurchaseOrderRow[];
  ordersLoading: boolean;
  /** The purchase-order read failed, so "no receipts" is unknown, not zero. */
  ordersError?: boolean;
  onRecord: () => void;
  onViewOrders: () => void;
  onViewVariance: () => void;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "verified" | "pending">("all");
  const [selected, setSelected] = useState<RegisterReceipt | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [page, setPage] = useState(1);
  const SCOPE_PO_LIMIT = 10;
  const PAGE_SIZE = 10;

  const sourceOrders = useMemo(() => orders.slice(0, SCOPE_PO_LIMIT), [orders]);
  const receiptQueries = useQueries({
    queries: sourceOrders.map((po) => ({
      queryKey: ["grn-register", po.id, refreshTick],
      queryFn: () => apApi.listMatchingReceipts(po.id),
      enabled: Boolean(po.id),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const loadingReceipts = receiptQueries.some((q) => q.isLoading);
  // A receipt read that failed is not a receipt that does not exist. When every read
  // failed, the register is unreadable; when some did, the readable rows are shown and
  // the gap is stated. Neither case may become a confident "0 GRNs".
  const receiptsFailed = receiptQueries.filter((q) => q.isError).length;
  const receiptsError = sourceOrders.length > 0 && receiptsFailed >= sourceOrders.length;
  const receiptsPartial = !receiptsError && receiptsFailed > 0;

  const receipts: RegisterReceipt[] = useMemo(() => {
    const out: RegisterReceipt[] = [];
    receiptQueries.forEach((q, index) => {
      const po = sourceOrders[index];
      (q.data ?? []).forEach((receipt) => {
        out.push({
          ...receipt,
          poId: po.id,
          poNumber: po.po_number,
          vendorName: po.vendor_name || "Unassigned supplier",
          currency: po.currency,
          notes: (receipt as { notes?: string | null }).notes,
          source: (receipt as { source?: string | null }).source,
        });
      });
    });
    return out.sort((a, b) => new Date(b.received_at || 0).getTime() - new Date(a.received_at || 0).getTime());
  }, [receiptQueries, sourceOrders]);

  const verifiedCount = receipts.filter((r) => ["confirmed", "complete", "posted"].includes(String(r.status || "").toLowerCase())).length;
  const pendingReceipts = receipts.filter((r) => !["confirmed", "complete", "posted"].includes(String(r.status || "").toLowerCase()));
  // Totals are per currency and never across currencies, and a receipt the workspace
  // did not price is reported as unpriced rather than counted as zero.
  const pendingTotals = summariseReceiptValues(pendingReceipts);
  // Coverage: receipts are read per purchase order, for a bounded number of orders.
  // Anything short of every order is stated, never presented as an organisation-wide total.
  const scopeIncomplete = orders.length > sourceOrders.length;
  const coveragePartial = scopeIncomplete || receiptsPartial;
  const coverageLabel = ordersError || receiptsError
    ? "coverage unknown"
    : coveragePartial
      ? `partial: ${sourceOrders.length - receiptsFailed} of ${orders.length} purchase orders read`
      : "all loaded purchase orders read";

  function summaryAmount(summary: ReturnType<typeof summariseReceiptValues>): string {
    if (summary.count === 0) return "— (no receipts)";
    if (summary.totals.length === 0) return UNKNOWN_FIGURE;
    return summary.totals.map((t) => `${money(t.total, t.currency)}${t.unpriced ? " (partial)" : ""}`).join(" + ");
  }
  function summaryNote(summary: ReturnType<typeof summariseReceiptValues>): string {
    if (summary.count === 0) return "no unverified receipts";
    const parts = [`${summary.count} awaiting verification`];
    if (summary.mixedCurrencies) parts.push(`${summary.totals.length} currencies, not combined`);
    if (summary.unpriced) parts.push(`${summary.unpriced} unpriced`);
    if (summary.unknownCurrency) parts.push(`${summary.unknownCurrency} without a currency`);
    return parts.join(" · ");
  }

  const filtered = receipts.filter((receipt) => {
    const isVerified = ["confirmed", "complete", "posted"].includes(String(receipt.status || "").toLowerCase());
    if (statusFilter === "verified" && !isVerified) return false;
    if (statusFilter === "pending" && isVerified) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [receipt.receipt_number, receipt.poNumber, receipt.vendorName, extractDeliveryNote(receipt.notes), extractWarehouse(receipt.notes)]
      .some((v) => String(v || "").toLowerCase().includes(q));
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedReceipts = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const minDate = receipts.length ? receipts[receipts.length - 1].received_at : null;
  const maxDate = receipts.length ? receipts[0].received_at : null;

  function exportCsv() {
    // Values are exported with their own currency, and an unpriced receipt exports an
    // empty amount instead of a fabricated 0.00 that a spreadsheet would add up.
    const header = ["GRN Number", "Delivery Note Ref", "PO Number", "Supplier Name", "Date Received", "Warehouse Dock", "Currency", "Total Value", "Status"];
    const rows = filtered.map((r) => {
      const value = receiptValue(r);
      return [
        r.receipt_number || r.id, extractDeliveryNote(r.notes), r.poNumber, r.vendorName,
        r.received_at || "", extractWarehouse(r.notes), r.currency || "",
        value === null ? "" : value.toFixed(2), titleCase(String(r.status || "pending")),
      ];
    }).map((cells) => cells.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(","));
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "goods-receipts-register.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-label-sm text-[#5D6886] uppercase">
            <button type="button" onClick={onViewOrders} className="hover:text-[#151A32]">Operations</button>
            <Icon name="chevron_right" size={14} />
            <button type="button" onClick={onViewOrders} className="hover:text-[#151A32]">Purchase Orders &amp; Receipts</button>
            <Icon name="chevron_right" size={14} />
            <span className="text-[#0040DB] font-semibold">Goods Receipts Register</span>
          </nav>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <h1 className="sp-headline-lg text-[#151A32] tracking-tight font-bold">Goods Receipts Register (GRNs)</h1>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] text-[#0040DB] sp-label-md">
              <span className="w-2 h-2 rounded-full bg-[#315CF6]" />
              {ordersError || receiptsError
                ? "Receipt totals unavailable"
                : <>{coveragePartial ? "In scope: " : ""}{receipts.length} GRNs • {pendingReceipts.length} awaiting receipt verification</>}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FFF8E8] border border-[#8A5A00]/20 text-[#8A5A00] sp-label-sm" title="No organization-wide goods-receipt listing endpoint exists; receipts are fetched for the most recent purchase orders.">
              <Icon name="info" size={14} />{ordersError ? "PO scope unavailable" : receiptsPartial ? `${receiptsFailed} PO reads failed` : scopeIncomplete ? `Latest ${sourceOrders.length} of ${orders.length} POs` : `${sourceOrders.length} POs read`}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="min-h-[40px] px-3.5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm shadow-sm hover:bg-[#F3F2FF] flex items-center gap-2"><Icon name="refresh" size={18} className={loadingReceipts ? "sp-spin text-[#5D6886]" : "text-[#5D6886]"} />Refresh</button>
          <button type="button" onClick={exportCsv} className="min-h-[40px] px-3.5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm shadow-sm hover:bg-[#F3F2FF] flex items-center gap-2"><Icon name="download" size={18} className="text-[#5D6886]" />Export CSV</button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Kpi label="Receipts Recorded" icon="inventory_2" value={ordersError || receiptsError ? UNKNOWN_FIGURE : String(receipts.length)} suffix={coveragePartial ? "GRNs in scope" : "GRNs"} pill={ordersError || receiptsError ? UNKNOWN_FIGURE : coverageLabel} pillTone="good" loading={loadingReceipts || ordersLoading} />
        <Kpi label="Verified Receipts" icon="check_circle" value={ordersError || receiptsError ? UNKNOWN_FIGURE : String(verifiedCount)} suffix="GRNs" pill={ordersError || receiptsError ? UNKNOWN_FIGURE : receipts.length ? `${Math.round((verifiedCount / receipts.length) * 100)}% verified` : "no receipts in scope"} pillTone="good" iconTone="good" loading={loadingReceipts || ordersLoading} />
        <Kpi label="Awaiting Receipt Verification" icon="pending_actions" value={ordersError || receiptsError ? UNKNOWN_FIGURE : summaryAmount(pendingTotals)} pill={ordersError || receiptsError ? UNKNOWN_FIGURE : summaryNote(pendingTotals)} pillTone="warn" iconTone="warn" loading={loadingReceipts || ordersLoading} />
      </div>

      <div className="flex items-center justify-between bg-white rounded-xl px-4 shadow-sm border border-[#DCE3F7] overflow-x-auto">
        <div className="flex items-center gap-2 py-2">
          <button type="button" onClick={onViewOrders} className="min-h-[40px] px-4 rounded-lg sp-title-sm text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] flex items-center gap-2 shrink-0"><Icon name="receipt" size={18} />All Purchase Orders ({figure(orders.length, !ordersError)})</button>
          <span className="min-h-[40px] px-4 rounded-lg sp-title-sm bg-[#315CF6] text-white shadow-sm flex items-center gap-2 shrink-0"><Icon name="local_shipping" size={18} />Goods Receipts Register (GRNs) ({figure(receipts.length, !ordersError && !receiptsError)})</span>
          <button type="button" onClick={onViewVariance} className="min-h-[40px] px-4 rounded-lg sp-title-sm text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32] flex items-center gap-2 shrink-0"><Icon name="rule_settings" size={18} />Matching Variance Rules &amp; Tolerances</button>
        </div>
      </div>

      <div className="bg-white p-3 rounded-xl border border-[#DCE3F7] shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center min-w-[280px]">
            <Icon name="search" size={18} className="absolute left-3 text-[#5D6886] pointer-events-none" />
            <input aria-label="Filter goods receipts" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Filter by GRN, PO, supplier, delivery note…" className="w-full h-10 pl-9 pr-4 bg-[#F7F9FF] border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-sm focus:border-[#315CF6]" />
          </label>
          <div className="flex items-center gap-1 bg-[#F7F9FF] p-1 rounded-lg border border-[#DCE3F7]" role="group" aria-label="Receipt status filter">
            {([["all", "All"], ["verified", "Verified"], ["pending", "Pending Verification"]] as const).map(([value, label]) => (
              <button key={value} type="button" onClick={() => { setStatusFilter(value); setPage(1); }} aria-pressed={statusFilter === value} className={`px-3 min-h-[34px] rounded sp-title-sm ${statusFilter === value ? "bg-white text-[#0040DB] shadow-sm" : "text-[#5D6886] hover:text-[#151A32]"}`}>{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-2 px-3 h-10 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7] text-[#5D6886] sp-body-sm font-medium">
            <Icon name="calendar_today" size={18} />
            <span>{minDate ? fmtDate(minDate) : "No date"} - {maxDate ? fmtDate(maxDate) : "No date"}</span>
          </div>
        </div>
        <button type="button" onClick={onRecord} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-title-sm shadow-sm hover:bg-[#0040DB] flex items-center justify-center gap-2 shrink-0"><Icon name="add" size={20} />Record Goods Receipt</button>
      </div>

      {receiptsPartial && (
        <p role="status" className="sp-body-sm text-[#8A5A00] bg-[#FFF8E8] border border-[#8A5A00]/20 rounded-lg px-3 py-2">
          {receiptsFailed} of {sourceOrders.length} purchase-order receipt reads failed, so the rows and totals below are partial.
        </p>
      )}
      {scopeIncomplete && !ordersError && !receiptsError && (
        <p role="status" className="sp-body-sm text-[#8A5A00] bg-[#FFF8E8] border border-[#8A5A00]/20 rounded-lg px-3 py-2">
          Receipts were read for the {sourceOrders.length} most recent purchase orders of the {orders.length} loaded, so every count and total on this page is partial coverage — not an organisation-wide register.
        </p>
      )}
      <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
        <div className="px-4 py-3 bg-[#F3F2FF] border-b border-[#DCE3F7] flex items-center justify-between">
          <div className="flex items-center gap-2"><span className="sp-title-sm text-[#151A32] font-semibold">Goods Receipt Notes</span><span className="sp-label-sm text-[#5D6886] bg-white border border-[#DCE3F7] px-2 py-0.5 rounded-full">{ordersError || receiptsError ? "Receipt count unavailable" : `Showing ${filtered.length} of ${receipts.length}`}</span></div>
          <button type="button" aria-label="Refresh goods receipts" onClick={() => setRefreshTick((t) => t + 1)} className="p-1.5 rounded-lg border border-[#DCE3F7] bg-white text-[#5D6886] hover:text-[#151A32]"><Icon name="refresh" size={18} className={loadingReceipts ? "sp-spin" : ""} /></button>
        </div>
        {ordersLoading || loadingReceipts ? (
          <div className="p-10 text-center sp-body-md text-[#5D6886]" role="status">Loading goods receipts…</div>
        ) : ordersError ? (
          <div role="alert" className="p-6 flex items-center justify-between gap-3">
            <span className="sp-body-md text-[#B4232F]">The purchase orders behind this register could not be read, so receipts cannot be listed. This is not a confirmation that no receipts exist.</span>
            <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="min-h-[40px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md shrink-0">Retry</button>
          </div>
        ) : receiptsError ? (
          <div role="alert" className="p-6 flex items-center justify-between gap-3">
            <span className="sp-body-md text-[#B4232F]">The goods receipts for these purchase orders could not be read, so this register is incomplete. This is not a confirmation that no receipts exist.</span>
            <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="min-h-[40px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md shrink-0">Retry</button>
          </div>
        ) : receiptQueries.every((q) => q.isError) && !orders.length ? (
          <div className="p-10 text-center sp-body-md text-[#5D6886]">No purchase orders available to load receipt records.</div>
        ) : !filtered.length ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="inventory_2" size={24} /></div>
            <p className="sp-title-md text-[#151A32] mt-3">{search || statusFilter !== "all" ? "No goods receipts match" : "No goods receipts recorded"}</p>
            <p className="sp-body-sm text-[#5D6886] mt-1">{search || statusFilter !== "all" ? "Try another filter or search term." : "Record a goods receipt against an open purchase order to see it here."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE3F7] bg-[#F7F9FF] sp-label-sm text-[#5D6886] uppercase tracking-wider">
                  <th className="px-4 py-3 font-semibold">GRN Number</th>
                  <th className="px-4 py-3 font-semibold">Delivery Note Ref</th>
                  <th className="px-4 py-3 font-semibold">PO Number</th>
                  <th className="px-4 py-3 font-semibold">Supplier Name</th>
                  <th className="px-4 py-3 font-semibold">Date Received</th>
                  <th className="px-4 py-3 font-semibold">Warehouse Dock</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Value</th>
                  <th className="px-4 py-3 font-semibold">Receipt Status</th>
                  <th className="px-4 py-3 text-center font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                {pagedReceipts.map((receipt) => {
                  const status = String(receipt.status || "").toLowerCase();
                  const verified = ["confirmed", "complete", "posted"].includes(status);
                  const value = receiptValue(receipt);
                  return (
                    <tr key={receipt.id} className="hover:bg-[#F7F9FF] transition-colors">
                      <td className="px-4 py-3 sp-title-sm text-[#0040DB] font-bold">{receipt.receipt_number || `GRN-${receipt.id.slice(0, 6)}`}</td>
                      <td className="px-4 py-3 font-mono text-[#151A32] font-medium">{extractDeliveryNote(receipt.notes)}</td>
                      <td className="px-4 py-3"><Link href={`/dashboard/purchase-orders/${encodeURIComponent(receipt.poId)}?evidence=${encodeURIComponent(receipt.id)}`} className="font-mono text-[#0040DB] font-semibold hover:underline">{receipt.poNumber}</Link></td>
                      <td className="px-4 py-3 text-[#151A32] font-medium">{receipt.vendorName}</td>
                      <td className="px-4 py-3 text-[#5D6886]">{fmtDateTime(receipt.received_at || null)}</td>
                      <td className="px-4 py-3 text-[#151A32]">{extractWarehouse(receipt.notes)}</td>
                      <td className="px-4 py-3 text-right sp-financial-md text-[#151A32] tabular-nums">{value === null ? <span title="The workspace did not return a unit price for every line on this receipt.">Not priced</span> : value > 0 ? moneyIn(value, receipt.currency) : "—"}</td>
                      <td className="px-4 py-3">
                        {verified ? (
                          <span className="inline-flex items-center gap-1 sp-label-sm text-[#0F6B4A] bg-[#EFFAF4] px-2.5 py-0.5 rounded-full font-semibold"><Icon name="check_circle" size={13} />Verified</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 sp-label-sm text-[#8A5A00] bg-[#FFF6E0] px-2.5 py-0.5 rounded-full font-semibold"><Icon name="timelapse" size={13} />Pending Verification</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center"><button type="button" onClick={() => setSelected(receipt)} className="px-2.5 py-1 rounded-lg text-[#0040DB] hover:bg-[#F3F2FF] sp-title-sm border border-transparent hover:border-[#DCE3F7]">Inspect GRN</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loadingReceipts && !ordersLoading && filtered.length > 0 && (
          <div className="px-4 py-3 border-t border-[#DCE3F7] bg-[#F7F9FF] flex flex-col sm:flex-row items-center justify-between gap-3 sp-body-sm text-[#5D6886]">
            <div className="flex items-center gap-2"><span>Rows per page:</span><span className="h-8 px-2 flex items-center bg-white border border-[#DCE3F7] rounded text-[#151A32]">{PAGE_SIZE} rows</span><span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} filtered receipt{filtered.length === 1 ? "" : "s"} ({receipts.length} in scope)</span></div>
            <div className="flex items-center gap-1">
              <button type="button" disabled={currentPage <= 1} aria-label="Previous receipts page" onClick={() => setPage((p) => Math.max(1, p - 1))} className="w-8 h-8 rounded border border-[#DCE3F7] bg-white flex items-center justify-center disabled:opacity-40"><Icon name="chevron_left" size={18} /></button>
              <span className="px-3 h-8 rounded bg-[#315CF6] text-white sp-title-sm flex items-center justify-center tabular-nums">Page {currentPage} of {pageCount}</span>
              <button type="button" disabled={currentPage >= pageCount} aria-label="Next receipts page" onClick={() => setPage((p) => Math.min(pageCount, p + 1))} className="w-8 h-8 rounded border border-[#DCE3F7] bg-white flex items-center justify-center disabled:opacity-40"><Icon name="chevron_right" size={18} /></button>
            </div>
          </div>
        )}
      </div>
      <p className="sp-body-sm text-[#5D6886]"><strong>Limited register scope:</strong> receipts are fetched from GET /ap/matching/receipts/&#123;po&#125; for the {sourceOrders.length} most recent purchase order{sourceOrders.length === 1 ? "" : "s"} (of {orders.length} loaded). An organization-wide paginated goods-receipt listing endpoint is not in the approved backend contract; requesting it requires contract approval. Invoice-match status is not returned by this endpoint, so a confirmed receipt is shown as a verified receipt — receipt verification is not an invoice match, and nothing here claims an invoice matched.</p>

      {selected && (
        <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <aside role="dialog" aria-modal="true" aria-label={`Goods receipt ${selected.receipt_number || selected.id}`} className="fixed right-0 top-0 h-screen w-full max-w-[520px] bg-white shadow-2xl border-l border-[#DCE3F7] flex flex-col z-50">
            <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
              <div>
                <h2 className="sp-title-md text-[#151A32]">{selected.receipt_number || `GRN-${selected.id.slice(0, 6)}`}</h2>
                <p className="sp-body-sm text-[#5D6886]">{selected.vendorName} · {selected.poNumber}</p>
              </div>
              <button type="button" aria-label="Close receipt details" onClick={() => setSelected(null)} className="w-10 h-10 rounded-lg text-[#5D6886] hover:bg-[#F3F2FF] flex items-center justify-center"><Icon name="close" size={20} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-[#F7F9FF] border border-[#DCE3F7]">
                <div><span className="sp-label-sm text-[#5D6886] uppercase block">Received</span><span className="sp-title-sm text-[#151A32]">{fmtDateTime(selected.received_at || null)}</span></div>
                <div><span className="sp-label-sm text-[#5D6886] uppercase block">Status</span><span className="sp-title-sm text-[#151A32]">{titleCase(String(selected.status || "draft"))}</span></div>
                <div><span className="sp-label-sm text-[#5D6886] uppercase block">Delivery Note</span><span className="sp-title-sm text-[#151A32]">{extractDeliveryNote(selected.notes)}</span></div>
                <div><span className="sp-label-sm text-[#5D6886] uppercase block">Warehouse</span><span className="sp-title-sm text-[#151A32]">{extractWarehouse(selected.notes)}</span></div>
              </div>
              <div>
                <h3 className="sp-title-sm text-[#151A32] mb-2">Received Lines ({selected.lines?.length ?? 0})</h3>
                <div className="border border-[#DCE3F7] rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase"><th className="px-3 font-semibold">Item</th><th className="px-3 text-right font-semibold">Qty Recv.</th><th className="px-3 text-right font-semibold">Unit Price</th></tr></thead>
                    <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                      {(selected.lines || []).map((line) => (
                        <tr key={line.id}>
                          <td className="px-3 py-2.5"><div className="font-medium text-[#151A32]">{line.description || "Unlabeled line"}</div><div className="sp-label-sm text-[#5D6886]">{line.sku || "No SKU"}</div></td>
                          <td className="px-3 py-2.5 text-right sp-financial-md tabular-nums">{line.quantity_received}</td>
                          <td className="px-3 py-2.5 text-right sp-financial-md tabular-nums">{line.unit_price === null || line.unit_price === undefined || line.unit_price === "" ? "Not priced" : moneyIn(line.unit_price, selected.currency)}</td>
                        </tr>
                      ))}
                      {!selected.lines?.length && <tr><td colSpan={3} className="px-3 py-5 text-center sp-body-sm text-[#5D6886]">No lines returned for this receipt.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="sp-body-sm text-[#5D6886]">Total received units: {receiptUnits(selected)} · Total value: {(() => { const v = receiptValue(selected); return v === null ? "Not priced by the workspace" : v > 0 ? moneyIn(v, selected.currency) : "—"; })()}</p>
            </div>
            <div className="px-6 py-4 border-t border-[#DCE3F7] flex items-center justify-between gap-2">
              <button type="button" onClick={() => setSelected(null)} className="min-h-[42px] px-4 rounded-lg border border-[#DCE3F7] bg-white sp-label-md text-[#151A32]">Close</button>
              <Link href={`/dashboard/purchase-orders/${encodeURIComponent(selected.poId)}?evidence=${encodeURIComponent(selected.id)}`} className="min-h-[42px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md flex items-center gap-2"><Icon name="open_in_new" size={18} />Open in PO Evidence</Link>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, icon, value, suffix, pill, pillTone, iconTone, loading }: { label: string; icon: string; value: string; suffix?: string; pill: string; pillTone: "good" | "warn"; iconTone?: "good" | "warn"; loading?: boolean }) {
  return (
    <div className="bg-white p-4 rounded-xl border border-[#DCE3F7] shadow-sm">
      <div className="flex items-center justify-between">
        <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">{label}</span>
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${iconTone === "good" ? "bg-[#EFFAF4] text-[#0F6B4A]" : iconTone === "warn" ? "bg-[#FFF6E0] text-[#8A5A00]" : "bg-[#ECECFF] text-[#315CF6]"}`}><Icon name={icon} size={18} /></div>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="sp-headline-lg text-[#151A32] font-bold tabular-nums">{loading ? "—" : value}</span>
          {suffix && <span className="sp-body-sm text-[#5D6886] font-medium">{suffix}</span>}
        </div>
        <span className={`sp-label-sm px-2 py-0.5 rounded-full font-semibold ${pillTone === "good" ? "text-[#0F6B4A] bg-[#EFFAF4]" : "text-[#8A5A00] bg-[#FFF6E0]"}`}>{pill}</span>
      </div>
    </div>
  );
}
