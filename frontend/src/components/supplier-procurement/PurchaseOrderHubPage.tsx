"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { usePurchaseOrder, usePurchaseOrderReceipts, useWorkspacePurchaseOrders } from "@/hooks/useApprovalsInsightsPO";
import { useAPActionAccess } from "@/hooks/useAP";
import { GoodsReceiptsRegisterView } from "./GoodsReceiptsRegisterView";
import { buildReceiptLines } from "./GoodsReceiptForm";
import { MatchingVarianceView } from "./MatchingVarianceView";
import { RecordGoodsReceiptModal } from "./RecordGoodsReceiptModal";
import { CreatePurchaseOrderModal } from "./CreatePurchaseOrderModal";
import { Icon, UNKNOWN_FIGURE, errorDetail, figure, fmtDate, fmtDateTime, moneyIn, titleCase } from "./ui";
import { aggregateScopeLabel, currencyScopeLabel, poCompletenessLabel, summarizePurchaseOrderTotals } from "@/lib/purchaseOrderTotals";

type StatusFilter = "all" | "open" | "partial" | "matched" | "closed";

function derivedStatus(row: PurchaseOrderRow): Exclude<StatusFilter, "all"> {
  if (!row.is_open) return "closed";
  const amount = Number(row.amount || 0);
  const matched = Number(row.matched_amount || 0);
  if (matched <= 0) return "open";
  if (amount > 0 && matched >= amount) return "matched";
  return "partial";
}

function statusMeta(status: Exclude<StatusFilter, "all">) {
  switch (status) {
    case "closed": return { label: "Closed", cls: "bg-[#ECEEF4] text-[#3E4863]", icon: "lock" };
    case "matched": return { label: "Matched", cls: "bg-[#EFFAF4] text-[#0F6B4A]", icon: "check_circle" };
    case "partial": return { label: "Partially Matched", cls: "bg-[#FFF6E0] text-[#8A5A00]", icon: "hourglass_top" };
    default: return { label: "Open", cls: "bg-[#ECECFF] text-[#0040DB]", icon: "schedule" };
  }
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
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("po"));
  const [recordOpen, setRecordOpen] = useState(searchParams.get("state") === "record-modal");
  const [createOpen, setCreateOpen] = useState(false);
  const [recordPoId, setRecordPoId] = useState<string | null>(searchParams.get("po"));
  const [notice, setNotice] = useState<string | null>(null);

  const selectedRow = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;
  const selectedReceipts = usePurchaseOrderReceipts(selectedRow?.id ?? null, Boolean(selectedRow?.id));
  const selectedOrderDetail = usePurchaseOrder(selectedRow?.id ?? null);
  const selectedLines = selectedOrderDetail.data ? buildReceiptLines(selectedOrderDetail.data, selectedReceipts.data ?? []) : [];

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

  const openOrders = orders.filter((o) => o.is_open);
  // POs keep their own transaction currency, so totals are summed per currency (see helper).
  const totals = useMemo(() => summarizePurchaseOrderTotals(orders), [orders]);
  const { currency, unbilled, billedPct, unbilledPct } = totals;
  const committedValue = totals.totals.committed;
  const totalMatched = totals.totals.matched;
  const totalCount = ordersQuery.data?.total ?? orders.length;
  const aggregatesComplete = ordersQuery.data?.complete ?? true;
  const aggregateScope = aggregateScopeLabel(orders.length, totalCount, aggregatesComplete, ordersQuery.data?.rawRows ?? orders.length);
  const currencyScope = currencyScopeLabel(totals.otherCurrencies);
  // A total that left rows out says so, and an unknown currency carries no symbol.
  const completenessScope = poCompletenessLabel(totals);
  const partialMatched = totals.matchedIncomplete ? " (partial)" : "";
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

  return (
    <div className="sp-root">
      <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
        <div className="flex flex-col w-full">
          <div className="px-6 py-3 bg-white flex flex-col gap-1.5 shadow-[0_1px_2px_rgba(16,21,45,0.04)]">
            <div className="flex items-center justify-between flex-wrap gap-3 py-1">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="sp-headline-sm text-[#151A32]">Purchase Orders &amp; Receipts Evidence</h1>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#315CF6] animate-pulse" />
                    {/* An unreadable register is not "0 active POs / $0.00 committed". */}
                    {ordersQuery.isError
                      ? "Purchase order totals unavailable"
                      : <>{openOrders.length} Active POs • {moneyIn(committedValue, currency)} Committed Value</>}
                  </span>
                </div>
                <span className="sp-body-sm text-[#5D6886]">Real-time purchase order commitments, goods receipt milestones (GRN), and 3-way matching tolerances</span>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void ordersQuery.refetch()} className="min-h-[40px] px-3.5 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] flex items-center gap-2 sp-title-sm shadow-sm"><Icon name="sync" size={18} className={`text-[#5D6886] ${ordersQuery.isFetching ? "sp-spin" : ""}`} />Refresh</button>
                <button type="button" onClick={() => setNotice("CSV purchase-order import is handled by your connected ERP integration and is not available from this screen.")} className="min-h-[40px] px-3.5 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] flex items-center gap-2 sp-title-sm shadow-sm"><Icon name="upload_file" size={18} className="text-[#5D6886]" />Import (CSV)</button>
              </div>
            </div>
          </div>

          {notice && (
            <div role="status" className="mx-6 mt-4 p-3 rounded-xl bg-[#ECECFF] border border-[#BFCBFF] flex items-center justify-between gap-3 sp-body-sm text-[#151A32]">
              <span className="flex items-center gap-2"><Icon name="info" size={18} className="text-[#0040DB]" />{notice}</span>
              <button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button>
            </div>
          )}

          <div className="px-6 pt-4 pb-2 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.04)]">
              <div className="flex items-center justify-between"><span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Committed PO Balance</span><div className="w-8 h-8 rounded-lg bg-[#F3F2FF] flex items-center justify-center text-[#315CF6]"><Icon name="account_balance_wallet" size={18} /></div></div>
              <div className="mt-3">
                <div className="sp-financial-lg text-[#151A32] tabular-nums">{ordersQuery.data ? moneyIn(committedValue, currency) : "—"}</div>
                <div className="flex items-center gap-1.5 mt-1 sp-body-sm text-[#5D6886]"><span className="sp-title-sm text-[#315CF6]">{figure(totalCount, Boolean(ordersQuery.data))} Total POs</span><span>{aggregateScope}{currencyScope}{completenessScope}</span></div>
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.04)]">
              <div className="flex items-center justify-between"><span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Matched to Invoices</span><div className="w-8 h-8 rounded-lg bg-[#EFFAF4] flex items-center justify-center text-[#0F6B4A]"><Icon name="receipt_long" size={18} /></div></div>
              <div className="mt-3">
                <div className="sp-financial-lg text-[#151A32] tabular-nums">{ordersQuery.data ? moneyIn(totalMatched, currency) : "—"}</div>
                <div className="flex items-center gap-1.5 mt-1 sp-body-sm text-[#5D6886]"><span className="sp-title-sm text-[#0F6B4A]">{ordersQuery.data ? `${billedPct.toFixed(1)}%${partialMatched}` : UNKNOWN_FIGURE}</span><span>matched to approved invoices</span></div>
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.04)]">
              <div className="flex items-center justify-between"><span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Open Unbilled Commitments</span><div className="w-8 h-8 rounded-lg bg-[#FFF6E0] flex items-center justify-center text-[#8A5A00]"><Icon name="pending_actions" size={18} /></div></div>
              <div className="mt-3">
                <div className="sp-financial-lg text-[#151A32] tabular-nums">{ordersQuery.data ? moneyIn(unbilled, currency) : "—"}</div>
                <div className="flex items-center gap-1.5 mt-1 sp-body-sm text-[#5D6886]"><span className="sp-title-sm text-[#8A5A00]">{ordersQuery.data ? `${unbilledPct.toFixed(1)}%${partialMatched}` : UNKNOWN_FIGURE}</span><span>awaiting invoice reconciliation</span></div>
              </div>
            </div>
          </div>

          <div className="px-6 pb-8 grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <section className="xl:col-span-8 flex flex-col gap-4 min-w-0">
              <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.04)] flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3 flex-wrap lg:flex-nowrap">
                  <label className="relative flex-1 min-w-[220px]">
                    <Icon name="search" size={20} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
                    <input aria-label="Search purchase orders" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search PO #, supplier, requester, GRN..." className="w-full h-11 pl-11 pr-4 bg-[#F7F9FF] text-[#151A32] placeholder:text-[#5D6886] rounded-lg sp-body-md border border-[#DCE3F7] focus:bg-white focus:border-[#315CF6]" />
                  </label>
                  <button type="button" onClick={() => setCreateOpen(true)} disabled={!canRecord} className="min-h-[44px] px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] transition-colors flex items-center gap-2 sp-title-sm shadow-sm shrink-0 disabled:opacity-55"><Icon name="add" size={18} />New purchase order</button>
                  <button type="button" onClick={() => openRecord()} disabled={!canRecord} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white transition-colors flex items-center gap-2 sp-title-sm shadow-sm shrink-0 disabled:opacity-55"><Icon name="add_circle" size={18} />Record Goods Receipt (GRN)</button>
                </div>
                <div className="flex items-center justify-between gap-3 flex-wrap border-t border-[#DCE3F7] pt-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Purchase order status filter">
                    {([
                      ["all", "All"], ["open", "Open"], ["partial", "Partially Matched"], ["matched", "Matched"], ["closed", "Closed"],
                    ] as const).map(([value, label]) => {
                      const count = value === "all" ? orders.length : orders.filter((o) => derivedStatus(o) === value).length;
                      return <button key={value} type="button" onClick={() => { setStatusFilter(value); setPage(1); }} aria-pressed={statusFilter === value} className={`px-3 min-h-[28px] rounded-full sp-label-sm font-semibold transition-colors ${statusFilter === value ? "bg-[#315CF6] text-white" : "bg-[#F3F2FF] hover:bg-[#E6E9FF] text-[#3E4863]"}`}>{label} ({figure(count, !ordersQuery.isError)})</button>;
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Sort:</span>
                    <select aria-label="Sort purchase orders" value={sort} onChange={(e) => setSort(e.target.value)} className="h-8 pl-2 pr-3 rounded-md bg-[#F3F2FF] text-[#151A32] sp-label-md border border-[#DCE3F7] cursor-pointer">
                      <option value="date_desc">Commitment Date (Newest)</option>
                      <option value="amount_desc">Amount (High to Low)</option>
                      <option value="unbilled_desc">Unbilled Delta</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-white border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.04)] overflow-hidden">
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
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#F7F9FF]">
                          <tr className="h-10 sp-label-sm text-[#5D6886] uppercase tracking-wider border-b border-[#DCE3F7]">
                            <th className="px-2.5 font-semibold">PO Number</th>
                            <th className="px-2.5 font-semibold">Supplier / Date</th>
                            <th className="px-2 text-right font-semibold">Total Amount</th>
                            <th className="px-2 font-semibold">Matched Progress</th>
                            <th className="px-2 font-semibold">Status</th>
                            <th className="px-2 text-right font-semibold">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                          {pagedOrders.map((row) => {
                            const status = derivedStatus(row);
                            const meta = statusMeta(status);
                            const pct = Number(row.amount) > 0 ? Math.min(150, (Number(row.matched_amount) / Number(row.amount)) * 100) : 0;
                            const selected = selectedRow?.id === row.id;
                            return (
                              <tr key={row.id} onClick={() => setSelectedId(row.id)} className={`cursor-pointer transition-colors border-l-4 ${selected ? "bg-[#F3F2FF] border-l-[#315CF6]" : "border-l-transparent hover:bg-[#F7F9FF]"}`}>
                                <td className="px-2.5 py-2.5">
                                  <div className="flex items-center gap-1 text-[12px] font-semibold text-[#0040DB] whitespace-nowrap">
                                    <span>{row.po_number}</span>
                                    {pct > 100 && <span className="w-2 h-2 rounded-full bg-[#B4232F] shrink-0" title="Over-billed against PO" />}
                                  </div>
                                </td>
                                <td className="px-2.5 py-2.5"><div className="flex flex-col min-w-0"><span className="text-[12px] font-semibold text-[#151A32] truncate max-w-[145px]">{row.vendor_name || "Unassigned supplier"}</span><span className="text-[10px] text-[#5D6886] truncate max-w-[145px]">{fmtDate(row.issued_date)}{row.description ? ` · ${row.description}` : ""}</span></div></td>
                                <td className="px-2 py-2.5 text-right sp-financial-md text-[#151A32] tabular-nums whitespace-nowrap">{moneyIn(row.amount, row.currency)}</td>
                                <td className="px-2 py-2.5 min-w-[105px]">
                                  <div className="flex flex-col gap-1">
                                    <div className="flex items-center justify-between gap-1 text-[10px]">
                                      <span className={`font-semibold whitespace-nowrap ${pct >= 100 ? "text-[#B4232F]" : pct > 0 ? "text-[#8A5A00]" : "text-[#5D6886]"}`}>{pct.toFixed(1)}% Billed</span>
                                    </div>
                                    <div className="w-full h-1.5 rounded-full bg-[#E6E9F5] overflow-hidden">
                                      <div className={`h-full ${pct >= 100 ? "bg-[#0F6B4A]" : pct > 0 ? "bg-[#D99B00]" : "bg-[#9AA5C4]"}`} style={{ width: `${Math.min(100, pct)}%` }} />
                                    </div>
                                  </div>
                                </td>
                                <td className="px-2 py-2.5 whitespace-nowrap">
                                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full sp-label-sm font-semibold ${meta.cls}`}><Icon name={meta.icon} size={12} />{meta.label.replace("Partially ", "P.")}</span>
                                </td>
                                <td className="px-2 py-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <Link onClick={(e) => e.stopPropagation()} href={`/dashboard/purchase-orders/${encodeURIComponent(row.id)}`} className="px-1.5 py-1 rounded bg-white border border-[#DCE3F7] text-[#0040DB] hover:bg-[#F3F2FF] text-[10px] font-semibold">Inspect PO</Link>
                                    <Link onClick={(e) => e.stopPropagation()} href={`/dashboard/purchase-orders/${encodeURIComponent(row.id)}?tab=receipts`} className="px-1.5 py-1 rounded border border-[#DCE3F7] bg-white text-[#5D6886] hover:text-[#151A32] text-[10px] font-semibold">Receipts</Link>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-4 py-3 border-t border-[#DCE3F7] bg-[#F7F9FF] flex flex-col sm:flex-row items-center justify-between gap-3 sp-body-sm text-[#5D6886]">
                      <span>Showing {displayedCount ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, displayedCount)} of {displayedCount} purchase orders{totalCount > orders.length ? ` (${totalCount} total in workspace)` : ""}</span>
                      <div className="flex items-center gap-1">
                        <button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="w-8 h-8 rounded border border-[#DCE3F7] bg-white flex items-center justify-center disabled:opacity-40"><Icon name="chevron_left" size={18} /></button>
                        <span className="px-3 sp-title-sm text-[#151A32]">Page {currentPage} of {pageCount}</span>
                        <button type="button" aria-label="Next page" disabled={currentPage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))} className="w-8 h-8 rounded border border-[#DCE3F7] bg-white flex items-center justify-center disabled:opacity-40"><Icon name="chevron_right" size={18} /></button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </section>

            <aside className="xl:col-span-4 flex flex-col gap-4 min-w-0">
              {selectedRow ? (
                <>
                  <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden">
                    <div className="px-5 py-4 border-b border-[#DCE3F7] flex items-center justify-between gap-3">
                      <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Reconciling · Workspace Records</span>
                      <div className="flex items-center gap-1">
                        <button type="button" title="Print purchase order" aria-label="Print purchase order" onClick={() => window.print()} className="w-9 h-9 rounded-lg border border-[#DCE3F7] text-[#5D6886] hover:text-[#151A32] flex items-center justify-center"><Icon name="print" size={18} /></button>
                        <Link title="Open purchase order" aria-label="Open purchase order" href={`/dashboard/purchase-orders/${encodeURIComponent(selectedRow.id)}`} className="w-9 h-9 rounded-lg border border-[#DCE3F7] text-[#5D6886] hover:text-[#151A32] flex items-center justify-center"><Icon name="open_in_new" size={18} /></Link>
                      </div>
                    </div>
                    <div className="p-5 space-y-5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="sp-headline-sm text-[#151A32]">{selectedRow.po_number}</h2>
                          <p className="sp-body-sm text-[#5D6886] mt-0.5">{selectedRow.vendor_name || "Unassigned supplier"}{selectedRow.description ? ` · ${selectedRow.description}` : ""}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="sp-financial-lg text-[#151A32] tabular-nums">{moneyIn(selectedRow.amount, selectedRow.currency)}</div>
                          <div className="sp-label-sm text-[#5D6886] uppercase">Committed Total</div>
                        </div>
                      </div>
                      {selectedRow.vendor_id && (
                        <Link href={`/dashboard/vendors/${encodeURIComponent(selectedRow.vendor_id)}`} className="inline-flex items-center gap-1.5 sp-label-sm text-[#0040DB] hover:underline"><Icon name="link" size={14} />Linked supplier profile</Link>
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]"><span className="sp-label-sm text-[#5D6886] uppercase block">PO Date</span><span className="sp-title-sm text-[#151A32]">{fmtDate(selectedRow.issued_date)}</span></div>
                        <div className="p-3 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7]"><span className="sp-label-sm text-[#5D6886] uppercase block">Expiry / Expected</span><span className="sp-title-sm text-[#151A32]">{fmtDate(selectedRow.expiry_date)}</span></div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Line Item Audit &amp; Receipt Status</span>
                          <span className="sp-label-sm text-[#5D6886]">{selectedLines.length} Line Item{selectedLines.length === 1 ? "" : "s"}</span>
                        </div>
                        {selectedOrderDetail.isLoading ? (
                          <p className="sp-body-sm text-[#5D6886]">Loading line items…</p>
                        ) : selectedLines.length ? (
                          <div className="space-y-2">
                            {selectedLines.map((line, idx) => {
                              const remaining = line.quantityOrdered > 0 ? Math.max(0, line.quantityOrdered - line.quantityReceived) : 0;
                              const complete = line.quantityOrdered > 0 && remaining <= 0;
                              return (
                                <div key={line.key} className="p-2.5 rounded-lg border border-[#DCE3F7] bg-[#F7F9FF] space-y-1.5">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="sp-label-sm text-[#5D6886] uppercase">Line {idx + 1}</div>
                                      <div className="sp-title-sm text-[#151A32] truncate">{line.description}</div>
                                      <div className="sp-body-sm text-[#5D6886]">{line.sku || "No SKU"} · {line.quantityOrdered} @ {moneyIn(line.unitPrice, selectedRow.currency)}</div>
                                    </div>
                                    <span className="sp-financial-md text-[#151A32] tabular-nums shrink-0">{moneyIn(line.lineTotal ?? line.quantityOrdered * line.unitPrice, selectedRow.currency)}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className={`inline-flex items-center gap-1 sp-label-sm ${complete ? "text-[#0F6B4A]" : "text-[#8A5A00]"}`}>
                                      <Icon name={complete ? "check_circle" : "inventory_2"} size={13} />{line.quantityReceived}/{line.quantityOrdered} {complete ? "Received" : "Partially received"}
                                    </span>
                                    <span className="sp-label-sm text-[#5D6886]">· {moneyIn(line.quantityReceived * line.unitPrice, selectedRow.currency)} received value</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="sp-body-sm text-[#5D6886] p-3 rounded-lg border border-dashed border-[#DCE3F7] bg-[#F7F9FF]">Line items are not returned by the purchase-order detail endpoint for this order.</p>
                        )}
                      </div>
                      <div>
                        <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider block mb-2">Goods Receipts (GRN) Milestones</span>
                        {selectedReceipts.isLoading ? (
                          <p className="sp-body-sm text-[#5D6886]">Loading linked receipts…</p>
                        ) : selectedReceipts.isError ? (
                          <div className="p-3 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/20 flex items-center justify-between gap-2"><span className="sp-body-sm text-[#B4232F]">Receipt evidence could not be loaded.</span><button type="button" onClick={() => void selectedReceipts.refetch()} className="sp-label-sm px-2 py-1 rounded bg-white border border-[#DCE3F7]">Retry</button></div>
                        ) : (selectedReceipts.data ?? []).length ? (
                          <div className="space-y-2">
                            {(selectedReceipts.data ?? []).slice(0, 4).map((receipt) => {
                              const units = (receipt.lines || []).reduce((s, l) => s + Number(l.quantity_received || 0), 0);
                              return (
                                <Link key={receipt.id} href={`/dashboard/purchase-orders/${encodeURIComponent(selectedRow.id)}?evidence=${encodeURIComponent(receipt.id)}`} className="block p-3 rounded-lg border border-[#DCE3F7] bg-[#F7F9FF] hover:border-[#315CF6] transition-colors">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="sp-title-sm text-[#151A32] flex items-center gap-1.5"><Icon name="inventory_2" size={16} className="text-[#315CF6]" />{receipt.receipt_number || `GRN-${receipt.id.slice(0, 4)}`}</span>
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm"><Icon name="check_circle" size={12} />{titleCase(String(receipt.status || "verified"))}</span>
                                  </div>
                                  <div className="mt-1.5 flex items-center justify-between sp-body-sm text-[#5D6886]"><span>{fmtDateTime(receipt.received_at || null)}</span><span className="sp-financial-md text-[#151A32] tabular-nums">{units} units</span></div>
                                </Link>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="p-4 rounded-lg border border-dashed border-[#DCE3F7] bg-[#F7F9FF] text-center">
                            <p className="sp-title-sm text-[#151A32]">No goods receipts recorded</p>
                            <p className="sp-body-sm text-[#5D6886] mt-0.5">Record a goods receipt to provide matching evidence for incoming supplier invoices.</p>
                            <button type="button" onClick={() => openRecord(selectedRow.id)} disabled={!selectedRow.is_open} className="mt-3 min-h-[38px] px-3 rounded-lg bg-[#315CF6] text-white sp-label-sm disabled:opacity-50 inline-flex items-center gap-1.5"><Icon name="add" size={16} />Record Goods Receipt</button>
                          </div>
                        )}
                      </div>
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        <Link href={`/dashboard/purchase-orders/${encodeURIComponent(selectedRow.id)}`} className="min-h-[42px] px-4 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md flex items-center gap-2"><Icon name="fact_check" size={18} />Inspect Match</Link>
                        <Link href={`/dashboard/purchase-orders/${encodeURIComponent(selectedRow.id)}?tab=receipts`} className="min-h-[42px] px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-label-md hover:bg-[#F3F2FF] flex items-center gap-2"><Icon name="local_shipping" size={18} />View Receipts</Link>
                      </div>
                    </div>
                  </div>
                  <div className="bg-white rounded-xl border border-[#DCE3F7] p-4 flex items-center justify-between gap-3">
                    <div>
                      <span className="sp-label-sm text-[#5D6886] uppercase block">Matching Protocol</span>
                      <span className="sp-title-sm text-[#151A32]">3-Way Match • Controlled by workspace tolerances</span>
                    </div>
                    <button type="button" onClick={() => changeView("variance")} className="min-h-[38px] px-3 rounded-lg border border-[#DCE3F7] bg-white sp-title-sm text-[#0040DB] hover:bg-[#F3F2FF] shrink-0">Rules</button>
                  </div>
                </>
              ) : (
                <div className="bg-white rounded-xl border border-[#DCE3F7] p-6 text-center sp-body-sm text-[#5D6886]">Select a purchase order to inspect its receipt evidence.</div>
              )}
            </aside>
          </div>
        </div>
      </main>

      {recordOpen && (
        <RecordGoodsReceiptModal
          orderId={effectiveRecordPoId}
          onClose={() => setRecordOpen(false)}
          onRecorded={(message) => { setRecordOpen(false); setNotice(message); void ordersQuery.refetch(); void selectedReceipts.refetch(); }}
        />
      )}
    </div>
  );
}
