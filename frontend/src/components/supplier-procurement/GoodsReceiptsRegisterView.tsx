"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueries } from "@tanstack/react-query";
import type { MatchingReceipt } from "@/api/ap";
import { apApi } from "@/api/ap";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { receiptValue } from "@/lib/goodsReceipts";
import { Icon, UNKNOWN_FIGURE, figure, titleCase } from "./ui";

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
  const [refreshTick, setRefreshTick] = useState(0);
  const [page, setPage] = useState(1);
  const [dateFilter, setDateFilter] = useState<"this_month" | "last_30" | "all">("this_month");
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

  // Coverage: receipts are read per purchase order, for a bounded number of orders.
  // Anything short of every order is stated, never presented as an organisation-wide total.
  const scopeIncomplete = orders.length > sourceOrders.length;
  const coveragePartial = scopeIncomplete || receiptsPartial;
  const coverageLabel = ordersError || receiptsError
    ? "coverage unknown"
    : coveragePartial
      ? `partial: ${sourceOrders.length - receiptsFailed} of ${orders.length} purchase orders read`
      : "all loaded purchase orders read";

  // "Receipt required" is the number of in-scope purchase orders with no receipt on record.
  const orderIdsWithReceipt = new Set(receipts.map((r) => r.poId));
  const ordersWithoutReceipt = sourceOrders.filter((po) => !orderIdsWithReceipt.has(po.id)).length;

  // Accepted units from receipt lines only (never from ordered or invoiced quantities).
  function acceptedUnitsFor(receipt: MatchingReceipt): number | null {
    const lines = receipt.lines ?? [];
    if (!lines.length) return null;
    let total = 0;
    for (const line of lines) {
      const accepted = line.quantity_accepted !== null && line.quantity_accepted !== undefined && line.quantity_accepted !== ""
        ? Number(line.quantity_accepted)
        : Number(line.quantity_received) - Number(line.quantity_rejected ?? 0);
      if (!Number.isFinite(accepted) || accepted < 0) return null;
      total += accepted;
    }
    return total;
  }
  const acceptedUnits = receipts.length
    ? receipts.reduce((sum, receipt) => sum + (acceptedUnitsFor(receipt) ?? 0), 0)
    : 0;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const inDateRange = (receivedAt: string | undefined) => {
    if (dateFilter === "all") return true;
    const t = receivedAt ? new Date(receivedAt).getTime() : NaN;
    if (!Number.isFinite(t)) return true;
    return t >= (dateFilter === "this_month" ? monthStart : thirtyDaysAgo);
  };

  const filtered = receipts.filter((receipt) => {
    const isVerified = ["confirmed", "complete", "posted"].includes(String(receipt.status || "").toLowerCase());
    if (statusFilter === "verified" && !isVerified) return false;
    if (statusFilter === "pending" && isVerified) return false;
    if (!inDateRange(receipt.received_at)) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [receipt.receipt_number, receipt.poNumber, receipt.vendorName, extractDeliveryNote(receipt.notes), extractWarehouse(receipt.notes)]
      .some((v) => String(v || "").toLowerCase().includes(q));
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedReceipts = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);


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
    <div className="space-y-5">
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="sp-headline-lg text-[#151A32] tracking-tight">Goods receipt register</h1>
          <p className="sp-body-md text-[#5D6886]">Track received goods and their linked purchase orders.</p>
        </div>
        <button type="button" onClick={onRecord} className="h-11 px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-title-sm flex items-center gap-2 shadow-sm shrink-0">
          <Icon name="inventory_2" size={18} />Record goods receipt
        </button>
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

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
        <label className="block">
          <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Search</span>
          <span className="relative block">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="search" size={18} /></span>
            <input aria-label="Filter goods receipts" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="GRN / PO / supplier" className="w-full h-11 pl-12 pr-3 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md placeholder:text-[#5D6886] focus:border-[#315CF6]" />
          </span>
        </label>
        <label className="block">
          <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Status</span>
          <span className="relative block">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="filter_list" size={18} /></span>
            <select aria-label="Receipt status filter" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as "all" | "verified" | "pending"); setPage(1); }} className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none">
              <option value="all">All</option>
              <option value="verified">Confirmed</option>
              <option value="pending">Not confirmed</option>
            </select>
            <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
          </span>
        </label>
        <label className="block">
          <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Receipt date</span>
          <span className="relative block">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="calendar_month" size={18} /></span>
            <select aria-label="Receipt date filter" value={dateFilter} onChange={(e) => { setDateFilter(e.target.value as "this_month" | "last_30" | "all"); setPage(1); }} className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none">
              <option value="this_month">This month</option>
              <option value="last_30">Last 30 days</option>
              <option value="all">All dates</option>
            </select>
            <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
          </span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-sm">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-lg bg-[#FFF4DE] text-[#B45309] flex items-center justify-center shrink-0"><Icon name="inventory_2" size={22} /></span>
            <span className="sp-title-sm text-[#5D6886] font-semibold">Receipt required</span>
          </div>
          <div className="sp-headline-lg mt-2 tabular-nums font-bold text-[#B45309]">
            {ordersError || receiptsError || loadingReceipts || ordersLoading
              ? UNKNOWN_FIGURE
              : `${ordersWithoutReceipt} POs`}
          </div>
          <div className="h-[3px] w-7 rounded-full mt-1 bg-[#F5D9A8]" />
          <div className="sp-body-sm text-[#5D6886] mt-2">{coverageLabel}</div>
        </div>
        <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-sm">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-lg bg-[#EAF0FF] text-[#315CF6] flex items-center justify-center shrink-0"><Icon name="check_circle" size={22} /></span>
            <span className="sp-title-sm text-[#5D6886] font-semibold">Unallocated accepted</span>
          </div>
          <div className="sp-headline-lg mt-2 tabular-nums font-bold text-[#2B55C8]">
            {ordersError || receiptsError || loadingReceipts || ordersLoading
              ? UNKNOWN_FIGURE
              : acceptedUnits === null
                ? UNKNOWN_FIGURE
                : `${acceptedUnits} units`}
          </div>
          <div className="h-[3px] w-7 rounded-full mt-1 bg-[#C9D8FF]" />
          <div className="sp-body-sm text-[#5D6886] mt-2">(not cross-item total) · {figure(receipts.length, !ordersError && !receiptsError)} GRNs in scope</div>
        </div>
      </div>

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
                <tr className="border-b border-[#DCE3F7] bg-[#F3F2FF] sp-label-sm text-[#5D6886] uppercase tracking-wider">
                  <th className="px-4 py-2.5 font-semibold">Receipt</th>
                  <th className="px-4 py-2.5 font-semibold">Purchase order</th>
                  <th className="px-4 py-2.5 font-semibold">Quantity</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                {pagedReceipts.map((receipt) => {
                  const status = String(receipt.status || "").toLowerCase();
                  const verified = ["confirmed", "complete", "posted"].includes(status);
                  const units = acceptedUnitsFor(receipt);
                  return (
                    <tr key={receipt.id} className="hover:bg-[#F7F9FF] transition-colors">
                      <td className="px-4 py-3 sp-title-sm text-[#151A32] font-semibold">{receipt.receipt_number || `GRN-${receipt.id.slice(0, 6)}`}</td>
                      <td className="px-4 py-3 font-mono text-[#4A5568]">{receipt.poNumber}</td>
                      <td className="px-4 py-3 text-[#4A5568]">
                        {units === null ? "Not returned" : verified ? `${units} accepted` : "Draft"}
                      </td>
                      <td className="px-4 py-3">
                        {verified ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm font-semibold">Confirmed</span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#FFF6E0] text-[#8A5A00] sp-label-sm font-semibold">Not confirmed</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link href={`/dashboard/purchase-orders/${encodeURIComponent(receipt.poId)}?evidence=${encodeURIComponent(receipt.id)}`} className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-[#EEF2FC] text-[#2B55C8] sp-label-sm font-semibold hover:bg-[#E1E9FB]">
                          Open<span aria-hidden="true">›</span>
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loadingReceipts && !ordersLoading && filtered.length > 0 && (
          <div className="border-t border-[#DCE3F7] h-11 px-4 flex items-center justify-between gap-4 sp-body-sm">
            <div className="flex items-center gap-3">
              <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">‹ Previous</button>
              <span className="text-[#151A32] font-semibold">Page {currentPage} of {pageCount}</span>
              <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">Next ›</button>
            </div>
            <span className="sp-body-sm text-[#5D6886]">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} receipts ({receipts.length} in scope)
            </span>
          </div>
        )}
      </div>
      <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm px-5 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-4 sp-body-sm">
          <button type="button" onClick={onViewOrders} className="text-[#5D6886] hover:text-[#151A32] font-semibold">‹ Back to PO</button>
          <button type="button" onClick={onViewVariance} className="text-[#5D6886] hover:text-[#151A32] font-semibold">Matching variance rules</button>
          <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="text-[#5D6886] hover:text-[#151A32] font-semibold flex items-center gap-1.5"><Icon name="refresh" size={16} className={loadingReceipts ? "sp-spin" : ""} />Refresh</button>
        </div>
        <button type="button" onClick={exportCsv} className="sp-title-sm text-[#2B55C8] font-semibold hover:underline flex items-center gap-1.5"><Icon name="file_download" size={18} />Export CSV</button>
      </div>
    </div>
  );

}
