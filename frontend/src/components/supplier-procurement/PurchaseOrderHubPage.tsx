"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { usePurchaseOrderDetails, usePurchaseOrderReceiptLists, usePurchaseOrderReceipts, useWorkspacePurchaseOrders } from "@/hooks/useApprovalsInsightsPO";
import { useAPActionAccess } from "@/hooks/useAP";
import { GoodsReceiptsRegisterView } from "./GoodsReceiptsRegisterView";
import { MatchingVarianceView } from "./MatchingVarianceView";
import { RecordGoodsReceiptModal } from "./RecordGoodsReceiptModal";
import { CreatePurchaseOrderModal } from "./CreatePurchaseOrderModal";
import { Icon, UNKNOWN_FIGURE, errorDetail, figure, fmtDate, moneyIn } from "./ui";
import { aggregateScopeLabel, currencyScopeLabel, poCompletenessLabel, summarizePurchaseOrderTotals } from "@/lib/purchaseOrderTotals";
import { goodsReceiptSummary } from "@/lib/purchaseOrderReceived";
import { toCsv, type CsvValue } from "@/lib/csv";

type StatusFilter = "all" | "open" | "partial" | "matched" | "closed";

function derivedStatus(row: PurchaseOrderRow): Exclude<StatusFilter, "all"> {
  if (!row.is_open) return "closed";
  const amount = Number(row.amount || 0);
  const matched = Number(row.matched_amount || 0);
  if (matched <= 0) return "open";
  if (amount > 0 && matched >= amount) return "matched";
  return "partial";
}

export function PurchaseOrderHubPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = searchParams.get("view") === "receipts" ? "receipts" : searchParams.get("view") === "variance" ? "variance" : "orders";

  const ordersQuery = useWorkspacePurchaseOrders();
  const access = useAPActionAccess();
  const canRecord = access.isLoading || access.isError ? false : access.canManage;
  const orders = useMemo(() => ordersQuery.data?.items ?? [], [ordersQuery.data]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState("date_desc");
  const [page, setPage] = useState(1);
  const [selectedId] = useState<string | null>(searchParams.get("po"));
  const [recordOpen, setRecordOpen] = useState(searchParams.get("state") === "record-modal");
  const [createOpen, setCreateOpen] = useState(false);
  const [recordPoId, setRecordPoId] = useState<string | null>(searchParams.get("po"));
  const [notice, setNotice] = useState<string | null>(null);

  const selectedRow = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;
  const selectedReceipts = usePurchaseOrderReceipts(selectedRow?.id ?? null, Boolean(selectedRow?.id));

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = orders.filter((row) => {
      if (statusFilter !== "all" && derivedStatus(row) !== statusFilter) return false;
      if (!q) return true;
      return [row.po_number, row.vendor_name, row.description].some((v) => String(v || "").toLowerCase().includes(q));
    });
    return result.sort((a, b) => {
      if (sort === "amount_desc") return Number(b.amount) - Number(a.amount);
      if (sort === "unbilled_desc") return (Number(b.amount) - Number(b.matched_amount)) - (Number(a.amount) - Number(a.matched_amount));
      return new Date(b.issued_date || 0).getTime() - new Date(a.issued_date || 0).getTime();
    });
  }, [orders, search, statusFilter, sort]);

  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedOrders = filteredOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Received progress comes from goods-receipt evidence only. A matched invoice is not a
  // delivery, so this register asks the receipt endpoint for each row it shows, and shows
  // "Unavailable" where that evidence did not answer.
  const evidenceIds = view === "orders" ? pagedOrders.map((o) => o.id) : [];
  const detailQueries = usePurchaseOrderDetails(evidenceIds);
  const receiptQueries = usePurchaseOrderReceiptLists(evidenceIds);
  const received = pagedOrders.map((_, i) => {
    const dq = detailQueries[i];
    const rq = receiptQueries[i];
    if (!dq || !rq) return { pending: true, failed: false, summary: null };
    if (dq.isPending || rq.isPending) return { pending: true, failed: false, summary: null };
    if (dq.isError || rq.isError) return { pending: false, failed: true, summary: null };
    return { pending: false, failed: false, summary: goodsReceiptSummary(dq.data, rq.data) };
  });
  const partialReceived = received.filter((r) => r.summary?.state === "partial").length;
  const receiptEvidenceUnavailable = received.filter((r) => r.failed || r.summary?.state === "unavailable").length;
  const receivedChecking = received.some((r) => r.pending);

  const openOrders = orders.filter((o) => o.is_open);
  // POs keep their own transaction currency, so totals are summed per currency (see helper).
  const totals = useMemo(() => summarizePurchaseOrderTotals(orders), [orders]);
  const { currency } = totals;
  const committedValue = totals.totals.committed;
  const totalCount = ordersQuery.data?.total ?? orders.length;
  const aggregatesComplete = ordersQuery.data?.complete ?? true;
  const aggregateScope = aggregateScopeLabel(orders.length, totalCount, aggregatesComplete, ordersQuery.data?.rawRows ?? orders.length);
  const currencyScope = currencyScopeLabel(totals.otherCurrencies);
  // A total that left rows out says so, and an unknown currency carries no symbol.
  const completenessScope = poCompletenessLabel(totals);
  const displayedCount = filteredOrders.length;

  function changeView(next: "orders" | "receipts" | "variance") {
    if (next === "orders") router.replace("/dashboard/purchase-orders");
    else router.replace(`/dashboard/purchase-orders?view=${next}`);
  }

  const effectiveRecordPoId = recordPoId || selectedRow?.id || openOrders[0]?.id || null;

  function openRecord(preferredId?: string) {
    if (!canRecord) {
      setNotice("You do not have permission to record goods receipts in this workspace.");
      return;
    }
    const target = preferredId || selectedRow?.id || openOrders[0]?.id || null;
    setRecordPoId(target);
    setRecordOpen(true);
  }

  if (view === "receipts") {
    return (
      <div className="sp-root">
        <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
          <div className="p-6 max-w-[1720px] mx-auto">
            <GoodsReceiptsRegisterView
              orders={orders}
              ordersLoading={ordersQuery.isLoading}
              ordersError={ordersQuery.isError}
              onRecord={() => openRecord()}
              onViewOrders={() => changeView("orders")}
              onViewVariance={() => changeView("variance")}
              onRefresh={() => void ordersQuery.refetch()}
            />
          </div>
        </main>
        {createOpen && canRecord && (
          <CreatePurchaseOrderModal onClose={() => setCreateOpen(false)} onCreated={(message) => { setCreateOpen(false); setNotice(message); void ordersQuery.refetch(); }} />
        )}
        {recordOpen && canRecord && (
          <RecordGoodsReceiptModal
            orderId={effectiveRecordPoId}
            onClose={() => setRecordOpen(false)}
            onRecorded={(message) => { setRecordOpen(false); setNotice(message); void ordersQuery.refetch(); }}
          />
        )}
        {notice && <div role="status" className="fixed bottom-5 right-5 z-50 max-w-sm p-4 rounded-xl bg-[#EFFAF4] border border-[#0F6B4A]/25 shadow-lg flex items-start justify-between gap-3 sp-body-sm text-[#0F6B4A]"><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button></div>}
      </div>
    );
  }

  if (view === "variance") {
    return (
      <div className="sp-root">
        <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
          <div className="p-6 max-w-[1720px] mx-auto">
            <MatchingVarianceView
              onViewOrders={() => changeView("orders")}
              onViewReceipts={() => changeView("receipts")}
              orderCount={orders.length}
              receiptCount={selectedReceipts.data?.length ?? 0}
            />
          </div>
        </main>
      </div>
    );
  }

  const openCommitmentLabel = ordersQuery.data ? moneyIn(committedValue, currency) : UNKNOWN_FIGURE;

  function exportCsv() {
    const header = ["Purchase order", "Supplier", "Issued", "Total", "Currency", "Matched", "Status"];
    const rows: CsvValue[][] = filteredOrders.map((r) => [
      r.po_number, r.vendor_name ?? "", r.issued_date ?? "", r.amount, r.currency ?? "", r.matched_amount, derivedStatus(r),
    ]);
    const blob = new Blob([toCsv([header, ...rows])], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "purchase-orders.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="sp-root">
      <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
        <div className="px-6 lg:pl-12 lg:pr-[68px] py-6 space-y-5 w-full">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1.5">
              <h1 className="sp-headline-lg text-[#151A32] tracking-tight">Purchase order hub</h1>
              <p className="sp-body-md text-[#5D6886]">Track orders, deliveries and outstanding commitments.</p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button type="button" onClick={() => openRecord()} disabled={!canRecord} className="h-11 px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] sp-title-sm flex items-center gap-2 shadow-sm disabled:opacity-55"><Icon name="inventory_2" size={18} />Record Goods Receipt (GRN)</button>
              <button type="button" onClick={() => router.push("/dashboard/purchase-orders/new")} disabled={!canRecord} className="h-11 px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-title-sm flex items-center gap-2 shadow-sm disabled:opacity-55"><Icon name="add" size={20} />New purchase order</button>
            </div>
          </div>

          {notice && (
            <div role="status" className="p-3 rounded-xl bg-[#ECECFF] border border-[#BFCBFF] flex items-center justify-between gap-3 sp-body-sm text-[#151A32]">
              <span className="flex items-center gap-2"><Icon name="info" size={18} className="text-[#0040DB]" />{notice}</span>
              <button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Search</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="search" size={18} /></span>
                <input aria-label="Search purchase orders" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="PO number or supplier" className="w-full h-11 pl-12 pr-3 bg-white text-[#151A32] placeholder:text-[#5D6886] rounded-lg sp-body-md border border-[#DCE3F7] focus:border-[#315CF6]" />
              </span>
            </label>
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Status</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="filter_list" size={18} /></span>
                <select aria-label="Filter purchase orders by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as StatusFilter); setPage(1); }} className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none">
                  <option value="all">All</option>
                  <option value="open">Open</option>
                  <option value="partial">Partially matched</option>
                  <option value="matched">Matched</option>
                  <option value="closed">Closed</option>
                </select>
                <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </span>
            </label>
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Sort</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none"><Icon name="calendar_month" size={18} /></span>
                <select aria-label="Sort purchase orders" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none">
                  <option value="date_desc">Commitment date</option>
                  <option value="amount_desc">Amount</option>
                  <option value="unbilled_desc">Unbilled delta</option>
                </select>
                <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-sm">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-lg bg-[#EAF0FF] text-[#315CF6] flex items-center justify-center shrink-0"><Icon name="receipt_long" size={22} /></span>
                <span className="sp-title-sm text-[#5D6886] font-semibold">Open commitments</span>
              </div>
              <div className="sp-headline-lg mt-2 tabular-nums font-bold text-[#2B55C8]">{openCommitmentLabel}</div>
              <div className="h-[3px] w-7 rounded-full mt-1 bg-[#C9D8FF]" />
              <div className="sp-body-sm text-[#5D6886] mt-2">
                {ordersQuery.isError ? "Purchase order totals unavailable" : <>{figure(totalCount, Boolean(ordersQuery.data))} purchase orders{aggregateScope}{currencyScope}{completenessScope}</>}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-sm">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-lg bg-[#FFF4DE] text-[#B45309] flex items-center justify-center shrink-0"><Icon name="hourglass_top" size={22} /></span>
                <span className="sp-title-sm text-[#5D6886] font-semibold">Partially received</span>
              </div>
              <div className="sp-headline-lg mt-2 tabular-nums font-bold text-[#B45309]">
                {ordersQuery.isError ? UNKNOWN_FIGURE : receivedChecking ? "…" : `${partialReceived} orders`}
              </div>
              <div className="h-[3px] w-7 rounded-full mt-1 bg-[#F5D9A8]" />
              <div className="sp-body-sm text-[#5D6886] mt-2">
                {ordersQuery.isError
                  ? "Receipt evidence unavailable"
                  : receivedChecking
                    ? "Reading goods-receipt evidence…"
                    : receiptEvidenceUnavailable
                      ? `Partial deliveries on this page · ${receiptEvidenceUnavailable} row${receiptEvidenceUnavailable === 1 ? "" : "s"} could not be checked`
                      : `Of ${pagedOrders.length} purchase orders on this page`}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white border border-[#DCE3F7] shadow-sm overflow-hidden">
            {ordersQuery.isLoading ? (
              <div className="p-10 text-center sp-body-md text-[#5D6886]" role="status">Loading purchase orders…</div>
            ) : ordersQuery.isError ? (
              <div role="alert" className="p-6 flex items-center justify-between gap-3">
                <span className="sp-body-md text-[#B4232F]">{errorDetail(ordersQuery.error, "Could not load purchase orders.")}</span>
                <button type="button" onClick={() => void ordersQuery.refetch()} className="min-h-[40px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
              </div>
            ) : !pagedOrders.length ? (
              <div className="p-10 text-center">
                <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="receipt_long" size={24} /></div>
                <p className="sp-title-md text-[#151A32] mt-3">{search || statusFilter !== "all" ? "No purchase orders match" : "No purchase orders yet"}</p>
                <p className="sp-body-sm text-[#5D6886] mt-1">{search || statusFilter !== "all" ? "Try another search or status filter." : "Purchase orders synced from your ERP or created through the workspace API appear here."}</p>
              </div>
            ) : (
              <>
                <div className="bg-[#F3F2FF] border-b border-[#DCE3F7] h-9 px-4 grid grid-cols-[1fr_1.4fr_1fr_1.2fr_0.7fr] items-center gap-3 sp-label-sm uppercase tracking-wider text-[#5D6886] font-semibold">
                  <span>Order</span>
                  <span>Supplier</span>
                  <span className="text-right">Total</span>
                  <span>Received</span>
                  <span className="sr-only">Actions</span>
                </div>
                <ul className="divide-y divide-[#DCE3F7]">
                  {pagedOrders.map((row, i) => {
                    const status = derivedStatus(row);
                    const evidence = received[i];
                    return (
                      <li key={row.id} className="px-4 min-h-[56px] py-3 grid grid-cols-[1fr_1.4fr_1fr_1.2fr_0.7fr] items-center gap-3 sp-body-sm">
                        <span className="sp-title-sm text-[#151A32] font-semibold whitespace-nowrap">{row.po_number}</span>
                        <span className="min-w-0">
                          <span className="block text-[#151A32] font-medium truncate">{row.vendor_name || "Unassigned supplier"}</span>
                          <span className="block text-[#5D6886] text-[11px] truncate">{fmtDate(row.issued_date)}{row.description ? ` · ${row.description}` : ""}</span>
                        </span>
                        <span className="text-right sp-financial-md text-[#151A32] tabular-nums whitespace-nowrap">{moneyIn(row.amount, row.currency)}</span>
                        <span
                          className={
                            evidence?.pending
                              ? "text-[#5D6886]"
                              : evidence?.failed || !evidence?.summary || evidence.summary.state === "unavailable"
                                ? "text-[#5D6886]"
                                : evidence.summary.state === "received"
                                  ? "text-[#0F6B4A] font-semibold"
                                  : evidence.summary.state === "partial"
                                    ? "text-[#8A5A00] font-semibold"
                                    : "text-[#4A5568]"
                          }
                        >
                          {evidence?.pending
                            ? "Checking receipt evidence…"
                            : status === "closed" && evidence?.summary?.state === "not_received"
                              ? "Closed"
                              : evidence?.failed
                                ? "Unavailable"
                                : evidence?.summary?.state === "unavailable"
                                  ? "Unavailable"
                                  : evidence?.summary?.label ?? "Unavailable"}
                        </span>
                        <span className="text-right">
                          <Link href={`/dashboard/purchase-orders/${encodeURIComponent(row.id)}`} className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-[#EEF2FC] text-[#2B55C8] sp-label-sm font-semibold hover:bg-[#E1E9FB]">
                            Open<span aria-hidden="true">›</span>
                          </Link>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <div className="border-t border-[#DCE3F7] h-11 px-4 flex items-center justify-between gap-4 sp-body-sm">
                  <div className="flex items-center gap-3">
                    <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">‹ Previous</button>
                    <span className="text-[#151A32] font-semibold">Page {currentPage} of {pageCount}</span>
                    <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">Next ›</button>
                  </div>
                  <span className="sp-body-sm text-[#5D6886]">
                    Showing {displayedCount ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, displayedCount)} of {displayedCount} purchase orders{totalCount > orders.length ? ` (${totalCount} total in workspace)` : ""}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-4 sp-body-sm">
              <button type="button" onClick={() => void ordersQuery.refetch()} className="text-[#5D6886] hover:text-[#151A32] font-semibold flex items-center gap-1.5"><Icon name="sync" size={16} className={ordersQuery.isFetching ? "sp-spin" : ""} />Refresh</button>
              <button type="button" onClick={() => setNotice("CSV purchase-order import is handled by your connected ERP integration and is not available from this screen.")} className="text-[#5D6886] hover:text-[#151A32] font-semibold flex items-center gap-1.5"><Icon name="upload_file" size={16} />Import (CSV)</button>
            </div>
            <button type="button" onClick={exportCsv} className="sp-title-sm text-[#2B55C8] font-semibold hover:underline flex items-center gap-1.5"><Icon name="file_download" size={18} />Export CSV</button>
          </div>
        </div>
      </main>

      {createOpen && canRecord && (
        <CreatePurchaseOrderModal onClose={() => setCreateOpen(false)} onCreated={(message) => { setCreateOpen(false); setNotice(message); void ordersQuery.refetch(); }} />
      )}

      {recordOpen && (
        <RecordGoodsReceiptModal
          orderId={effectiveRecordPoId}
          onClose={() => setRecordOpen(false)}
          onRecorded={(message) => { setRecordOpen(false); setNotice(message); void ordersQuery.refetch(); }}
        />
      )}
    </div>
  );
}
