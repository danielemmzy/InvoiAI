"use client";

import { Suspense, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import type { MatchingReceipt } from "@/api/ap";
import { useAPActionAccess } from "@/hooks/useAP";
import { usePurchaseOrder, usePurchaseOrderReceipts } from "@/hooks/useApprovalsInsightsPO";
import { useVendorDetail } from "@/hooks/useAP";
import { GoodsReceiptForm, buildReceiptLines } from "./GoodsReceiptForm";
import { PurchaseOrderMobile } from "./PurchaseOrderMobile";
import {
  PoClosedLayout,
  PoEvidencePanel,
  PoHeader,
  PoLinkedLayout,
  PoLinkedReceiptsCard,
  PoLineItemsTable,
  PoNoReceipts,
  PoOverview,
  PoStatusPill,
  ReceiptStatusBadge,
  computePoMetrics,
} from "./PurchaseOrderDetailViews";
import { activeReceipts, receiptUnits } from "@/lib/goodsReceipts";
import {
  PurchaseOrderDeniedState,
  PurchaseOrderLoadFailureState,
  PurchaseOrderLoadingState,
  PurchaseOrderNotFoundState,
} from "./PurchaseOrderStates";
import { Icon, errorStatus, fmtDateTime, isDenied, money } from "./ui";

function PurchaseOrderDetailInner() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const poId = String(params?.id || "");
  const stateParam = searchParams.get("state") || "";
  const order = usePurchaseOrder(poId);
  const receiptsQuery = usePurchaseOrderReceipts(order.data?.id ?? (poId || null), Boolean(poId));
  const vendor = useVendorDetail(order.data?.vendor_id ?? null);
  const access = useAPActionAccess();

  const initialTab = stateParam === "linked" || searchParams.get("tab") === "receipts" ? "receipts" : "overview";
  const [tab, setTab] = useState<"overview" | "receipts">(initialTab);
  const [evidenceId, setEvidenceId] = useState<string | null>(() => searchParams.get("evidence") || (stateParam === "evidence" ? "__first__" : null));
  const [formOpen, setFormOpen] = useState<boolean>(() => stateParam === "form" || searchParams.get("receipt") === "new");
  // Success is only ever set from the authoritative POST response, never from a URL parameter.
  const [successInfo, setSuccessInfo] = useState<{ grn: string; po: string } | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const orderData = order.data;
  // Every returned receipt stays visible (a voided one for audit); only active
  // receipts may move received / remaining / fulfilment figures.
  const receipts: MatchingReceipt[] = useMemo(() => receiptsQuery.data ?? [], [receiptsQuery.data]);
  const activeReceiptList = useMemo(() => activeReceipts(receipts), [receipts]);
  const lines = useMemo(() => buildReceiptLines(orderData, receipts), [orderData, receipts]);
  const metrics = useMemo(() => orderData ? computePoMetrics(orderData, lines, receipts) : null, [orderData, lines, receipts]);

  if (order.isLoading || (orderData && receiptsQuery.isLoading)) {
    return <div className="sp-root"><PurchaseOrderLoadingState /></div>;
  }
  if (order.isError && isDenied(order.error)) {
    return <div className="sp-root"><PurchaseOrderDeniedState /></div>;
  }
  if (order.isError) {
    if (errorStatus(order.error) === 404) {
      return <div className="sp-root"><PurchaseOrderNotFoundState /></div>;
    }
    return <div className="sp-root"><PurchaseOrderLoadFailureState onRetry={() => { void order.refetch(); void receiptsQuery.refetch(); }} /></div>;
  }
  if (!orderData) {
    return <div className="sp-root"><PurchaseOrderNotFoundState /></div>;
  }
  if (receiptsQuery.isError) {
    return <div className="sp-root"><PurchaseOrderLoadFailureState onRetry={() => void receiptsQuery.refetch()} /></div>;
  }
  if (!metrics) return null;

  const currentPoNumber = orderData.po_number;
  const meta = (orderData.metadata ?? {}) as Record<string, unknown>;
  const vendorName = vendor.data?.name || (typeof meta.vendor_name === "string" ? meta.vendor_name : null) || "Supplier";
  const vendorCode = (typeof meta.supplier_code === "string" ? meta.supplier_code : null) || (orderData.vendor_id ? `SUP-${orderData.vendor_id.slice(0, 4).toUpperCase()}` : undefined);
  const vendorRisk = vendor.data
    ? { score: vendor.data.risk_score, level: vendor.data.risk_level, fraudFlags: vendor.data.fraud_flags, anomalyCount: vendor.data.anomaly_count }
    : undefined;
  const isClosed = !orderData.is_open || ["closed", "cancelled", "void"].includes(String(orderData.status || "").toLowerCase());
  const status = isClosed ? "closed" : activeReceiptList.length === 0 ? "open" : metrics.receivedPct >= 99.9 ? "matched" : "partial";
  const canRecord = access.isLoading || access.isError ? false : access.canManage;
  const effectiveReceipts = activeReceiptList;
  const firstReceipt = effectiveReceipts[0];
  // Evidence lookup searches every returned receipt so a voided record stays inspectable.
  const selectedEvidence = evidenceId ? (evidenceId === "__first__" ? firstReceipt : receipts.find((r) => r.id === evidenceId) || firstReceipt) : null;

  function openRecord() {
    if (isClosed || !canRecord) return;
    setFormOpen(true);
  }
  function closeForm() {
    setFormOpen(false);
    if (stateParam === "form") {
      const next = new URLSearchParams(searchParams.toString());
      next.delete("state");
      next.delete("receipt");
      const qs = next.toString();
      router.replace(`/dashboard/purchase-orders/${encodeURIComponent(poId)}${qs ? `?${qs}` : ""}`);
    }
  }
  function handleSuccess(receipt: { receipt_number?: string | null }, grn: string) {
    setFormOpen(false);
    setSuccessInfo({ grn: receipt.receipt_number || grn, po: currentPoNumber });
    setTab("overview");
    setEvidenceId(null);
    void receiptsQuery.refetch();
    if (stateParam) {
      const next = new URLSearchParams(searchParams.toString());
      next.delete("state");
      next.delete("receipt");
      const qs = next.toString();
      router.replace(`/dashboard/purchase-orders/${encodeURIComponent(poId)}${qs ? `?${qs}` : ""}`);
    }
  }
  function handleExport() {
    try {
      window.print();
    } catch {
      setExportNote("Use your browser's print dialog to save this purchase order as PDF.");
    }
  }
  function changeTab(next: "overview" | "receipts") {
    setTab(next);
    setEvidenceId(null);
    if (stateParam && stateParam !== "overview" && stateParam !== "linked") {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("state");
      const qs = nextParams.toString();
      router.replace(`/dashboard/purchase-orders/${encodeURIComponent(poId)}${qs ? `?${qs}` : ""}`);
    }
  }
  function closeEvidence() {
    setEvidenceId(null);
    if (stateParam === "evidence" || searchParams.get("evidence")) {
      const next = new URLSearchParams(searchParams.toString());
      next.delete("state");
      next.delete("evidence");
      const qs = next.toString();
      router.replace(`/dashboard/purchase-orders/${encodeURIComponent(poId)}${qs ? `?${qs}` : ""}`);
    }
  }

  const backgroundSplit = stateParam === "populated" || stateParam === "form";

  return (
    <div className="sp-root">
        <div className="md:hidden">
          <PurchaseOrderMobile order={orderData} vendorName={vendorName} receipts={receipts} lines={lines} status={isClosed ? "closed" : status === "matched" ? "matched" : status === "partial" ? "partial" : "open"} />
        </div>
        <div className="hidden md:flex min-h-[calc(100vh-64px)] bg-[#F7F9FF]">
          {selectedEvidence ? (
            <div className="flex-1 flex flex-col xl:flex-row min-w-0">
              <section className="flex-1 min-w-0 p-6 space-y-6 overflow-y-auto">
                <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
                  <button type="button" onClick={closeEvidence} className="hover:text-[#0040DB]">Purchase Orders &amp; Receipts</button>
                  <Icon name="chevron_right" size={16} />
                  <span className="text-[#151A32] font-medium">{orderData.po_number}</span>
                </nav>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-3">
                      <h1 className="sp-headline-md text-[#151A32]">{orderData.po_number}</h1>
                      <PoStatusPill status={status === "closed" ? "closed" : status} />
                    </div>
                    <p className="sp-body-md text-[#5D6886]">Supplier: <span className="text-[#151A32] font-medium">{vendorName}</span> · Issued {orderData.issued_date || "—"}</p>
                  </div>
                  <button type="button" onClick={handleExport} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="download" size={18} />Export PO</button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-[#DCE3F7] rounded-2xl p-4"><span className="sp-label-sm text-[#5D6886] uppercase">PO Total Amount</span><div className="sp-financial-lg text-[#151A32] mt-1 tabular-nums">{money(metrics.amount, orderData.currency)}</div><span className="sp-body-sm text-[#5D6886]">{lines.length} line items · {metrics.unitsOrdered} units</span></div>
                  <div className="bg-white border border-[#DCE3F7] rounded-2xl p-4"><span className="sp-label-sm text-[#5D6886] uppercase">Received to Date</span><div className="sp-financial-lg text-[#0F6B4A] mt-1 tabular-nums">{money(metrics.receivedValue, orderData.currency)}</div><span className="sp-body-sm text-[#5D6886]">{metrics.receivedPct.toFixed(1)}% fulfilled ({metrics.unitsReceived} / {metrics.unitsOrdered} units)</span></div>
                  <div className="bg-white border border-[#DCE3F7] rounded-2xl p-4"><span className="sp-label-sm text-[#5D6886] uppercase">Open Balance</span><div className="sp-financial-lg text-[#151A32] mt-1 tabular-nums">{money(metrics.remaining, orderData.currency)}</div><span className="sp-body-sm text-[#5D6886]">{Math.max(0, metrics.unitsOrdered - metrics.unitsReceived)} units pending</span></div>
                </div>
                <section className="bg-white border border-[#DCE3F7] rounded-2xl shadow-sm overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#DCE3F7] flex items-center justify-between"><h2 className="sp-title-md text-[#151A32]">Goods Receipt Notes (GRNs)</h2><span className="sp-body-sm text-[#5D6886]">Select a receipt to inspect evidence</span></div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase"><th className="px-5 font-semibold">GRN ID</th><th className="px-4 font-semibold">Received Date</th><th className="px-4 font-semibold text-right">Units Recv.</th><th className="px-4 font-semibold">Status</th></tr></thead>
                      <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
                        {receipts.map((receipt) => {
                          const units = receiptUnits(receipt);
                          const active = selectedEvidence?.id === receipt.id;
                          return (
                            <tr key={receipt.id} onClick={() => setEvidenceId(receipt.id)} className={`h-12 cursor-pointer border-l-4 ${active ? "bg-[#F3F2FF] border-l-[#315CF6]" : "border-l-transparent hover:bg-[#F7F9FF]"}`}>
                              <td className="px-5 font-semibold text-[#0040DB]">{receipt.receipt_number || `GRN-${receipt.id.slice(0, 4)}`}</td>
                              <td className="px-4 text-[#5D6886]">{fmtDateTime(receipt.received_at || null)}</td>
                              <td className="px-4 text-right sp-financial-md tabular-nums">{units}</td>
                              <td className="px-4"><ReceiptStatusBadge status={receipt.status} icon="fact_check" /></td>
                            </tr>
                          );
                        })}
                        {!receipts.length && <tr><td colSpan={4} className="px-5 py-6 text-center sp-body-sm text-[#5D6886]">No goods receipts recorded for this order.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </section>
                <PoLineItemsTable order={orderData} lines={lines} compact />
              </section>
              {selectedEvidence && <PoEvidencePanel order={orderData} receipt={selectedEvidence} lines={lines} onClose={closeEvidence} vendorRisk={vendorRisk} />}
            </div>
          ) : (
            <main className="flex-1 overflow-y-auto p-6">
              <div className="max-w-[1440px] w-full mx-auto space-y-6">
                {isClosed ? (
                  <PoClosedLayout order={orderData} lines={lines} receipts={receipts} metrics={metrics} vendorName={vendorName} onExport={handleExport} onAudit={() => setShowAudit(true)} />
                ) : (
                  <>
                    {!backgroundSplit && stateParam !== "no-receipts" && (
                      <div className="space-y-6">
                        <PoHeader order={orderData} vendorName={vendorName} vendorCode={vendorCode} status={status === "matched" ? "partial" : status} hasReceipts={effectiveReceipts.length > 0} canRecord={canRecord} onRecord={openRecord} onExport={handleExport} />
                        {successInfo && (
                          <div role="status" className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#EFFAF4] border border-[#0F6B4A]/20">
                            <div className="flex items-start gap-3">
                              <Icon name="check_circle" size={22} className="text-[#0F6B4A] shrink-0" />
                              <div>
                                <p className="sp-title-sm text-[#0F6B4A]">Goods receipt {successInfo.grn} recorded successfully.</p>
                                <p className="sp-body-sm text-[#3E4863]">Recorded quantities for {successInfo.po} now reflect the saved receipt.</p>
                              </div>
                            </div>
                            <button type="button" aria-label="Dismiss success message" onClick={() => setSuccessInfo(null)} className="text-[#3E4863] hover:text-[#151A32]"><Icon name="close" size={18} /></button>
                          </div>
                        )}
                        {exportNote && <div role="status" className="p-3 rounded-lg bg-[#F3F2FF] border border-[#DCE3F7] sp-body-sm text-[#3E4863]">{exportNote}</div>}
                      </div>
                    )}
                    {stateParam === "form" ? (
                      <div className="space-y-6">
                        <PoHeader order={orderData} vendorName={vendorName} vendorCode={vendorCode} status={status === "matched" ? "partial" : status} hasReceipts={effectiveReceipts.length > 0} canRecord={canRecord} onRecord={openRecord} onExport={handleExport} />
                        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                          <div className="bg-white border border-[#DCE3F7] rounded-xl p-4"><p className="sp-label-sm text-[#5D6886] uppercase">Supplier</p><p className="sp-title-md text-[#151A32] mt-1">{vendorName}</p><p className="sp-body-sm text-[#5D6886] mt-0.5">Vendor ID: {vendorCode || "—"}</p></div>
                          <div className="bg-white border border-[#DCE3F7] rounded-xl p-4"><p className="sp-label-sm text-[#5D6886] uppercase">PO Total Amount</p><p className="sp-financial-lg text-[#151A32] tabular-nums mt-1">{money(metrics.amount, orderData.currency)}</p><p className="sp-body-sm text-[#5D6886] mt-0.5">{orderData.currency} • Net 30</p></div>
                          <div className="bg-white border border-[#DCE3F7] rounded-xl p-4"><p className="sp-label-sm text-[#5D6886] uppercase">Received Value</p><p className="sp-financial-lg text-[#0F6B4A] tabular-nums mt-1">{money(metrics.receivedValue, orderData.currency)}</p><p className="sp-body-sm text-[#5D6886] mt-0.5">{metrics.receivedPct.toFixed(1)}% fulfilled</p></div>
                          <div className="bg-white border border-[#DCE3F7] rounded-xl p-4"><p className="sp-label-sm text-[#5D6886] uppercase">Expected Delivery</p><p className="sp-title-md text-[#151A32] mt-1">{orderData.expiry_date || "—"}</p><p className="sp-body-sm text-[#5D6886] mt-0.5">HQ Warehouse — Dock B</p></div>
                        </section>
                        <PoLineItemsTable order={orderData} lines={lines} />
                      </div>
                    ) : backgroundSplit ? (
                      <div className="space-y-6">
                        <PoHeader order={orderData} vendorName={vendorName} vendorCode={vendorCode} status={status === "matched" ? "partial" : status} hasReceipts={effectiveReceipts.length > 0} canRecord={canRecord} onRecord={openRecord} onExport={handleExport} />
                        {successInfo && (
                          <div role="status" className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#EFFAF4] border border-[#0F6B4A]/20">
                            <div className="flex items-start gap-3"><Icon name="check_circle" size={22} className="text-[#0F6B4A] shrink-0" /><div><p className="sp-title-sm text-[#0F6B4A]">Goods receipt {successInfo.grn} recorded successfully.</p><p className="sp-body-sm text-[#3E4863]">Recorded quantities for {successInfo.po} now reflect the saved receipt.</p></div></div>
                            <button type="button" aria-label="Dismiss success message" onClick={() => setSuccessInfo(null)} className="text-[#3E4863] hover:text-[#151A32]"><Icon name="close" size={18} /></button>
                          </div>
                        )}
                        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                          <div className="xl:col-span-8"><PoLineItemsTable order={orderData} lines={lines} /></div>
                          <PoLinkedReceiptsCard order={orderData} receipts={effectiveReceipts} metrics={metrics} onInspect={(r) => setEvidenceId(r.id)} onViewAll={() => changeTab("receipts")} />
                        </div>
                      </div>
                    ) : effectiveReceipts.length === 0 ? (
                      <div className="space-y-6">
                        <PoHeader order={orderData} vendorName={vendorName} vendorCode={vendorCode} status="open" hasReceipts={false} canRecord={canRecord} onRecord={openRecord} onExport={handleExport} />
                        {/* Static section labels, not a tablist: none of these has its own panel here,
                            so they must not advertise ARIA tabs or accept keyboard focus. */}
                        <div className="border-b border-[#DCE3F7] flex items-center gap-6" aria-label="Purchase Order sections summary">
                          <span className="min-h-[44px] px-1 pb-3 pt-2 sp-title-sm text-[#0040DB] border-b-2 border-[#315CF6] inline-flex items-center">Line Items ({lines.length})</span>
                          <span className="min-h-[44px] px-1 pb-3 pt-2 sp-title-sm text-[#5D6886] border-b-2 border-transparent inline-flex items-center gap-2">Goods Receipts <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-[#F3F2FF] sp-label-sm tabular-nums">0</span></span>
                          <span className="min-h-[44px] px-1 pb-3 pt-2 sp-title-sm text-[#5D6886] border-b-2 border-transparent inline-flex items-center">Matched Invoices (0)</span>
                          <span className="min-h-[44px] px-1 pb-3 pt-2 sp-title-sm text-[#5D6886] border-b-2 border-transparent inline-flex items-center">Activity &amp; Audit Log</span>
                        </div>
                        <PoNoReceipts order={orderData} lines={lines} vendorName={vendorName} metrics={metrics} onRecord={openRecord} />
                      </div>
                    ) : (
                      <>
                        <PoHeader order={orderData} vendorName={vendorName} vendorCode={vendorCode} status={status === "matched" ? "partial" : status} hasReceipts={effectiveReceipts.length > 0} canRecord={canRecord} onRecord={openRecord} onExport={handleExport} />
                        {successInfo && (
                          <div role="status" className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#EFFAF4] border border-[#0F6B4A]/20">
                            <div className="flex items-start gap-3"><Icon name="check_circle" size={22} className="text-[#0F6B4A] shrink-0" /><div><p className="sp-title-sm text-[#0F6B4A]">Goods receipt {successInfo.grn} recorded successfully.</p><p className="sp-body-sm text-[#3E4863]">Recorded quantities for {successInfo.po} now reflect the saved receipt.</p></div></div>
                            <button type="button" aria-label="Dismiss success message" onClick={() => setSuccessInfo(null)} className="text-[#3E4863] hover:text-[#151A32]"><Icon name="close" size={18} /></button>
                          </div>
                        )}
                        {stateParam !== "form" && (
                          <div role="tablist" aria-label="Purchase Order Sections" className="border-b border-[#DCE3F7] flex items-center gap-6">
                            <button type="button" role="tab" aria-selected={tab === "overview"} onClick={() => changeTab("overview")} className={`min-h-[44px] px-1 pb-3 pt-2 sp-title-sm border-b-2 flex items-center gap-2 ${tab === "overview" ? "text-[#0040DB] border-[#315CF6]" : "text-[#5D6886] border-transparent hover:text-[#151A32]"}`}>Overview</button>
                            <button type="button" role="tab" aria-selected={tab === "receipts"} onClick={() => changeTab("receipts")} className={`min-h-[44px] px-1 pb-3 pt-2 sp-title-sm border-b-2 flex items-center gap-2 ${tab === "receipts" ? "text-[#0040DB] border-[#315CF6]" : "text-[#5D6886] border-transparent hover:text-[#151A32]"}`}>Goods Receipts <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#3E4863] sp-label-sm tabular-nums">{effectiveReceipts.length}</span></button>
                          </div>
                        )}
                        {tab === "receipts" ? (
                          effectiveReceipts.length ? (
                            <PoLinkedLayout order={orderData} lines={lines} receipts={effectiveReceipts} metrics={metrics} vendorName={vendorName} onRecord={openRecord} onInspect={(r) => setEvidenceId(r.id)} />
                          ) : (
                            <PoNoReceipts order={orderData} lines={lines} vendorName={vendorName} metrics={metrics} onRecord={openRecord} />
                          )
                        ) : (
                          <PoOverview order={orderData} lines={lines} receipts={effectiveReceipts} metrics={metrics} vendorName={vendorName} vendorCode={vendorCode} onInspect={(r) => setEvidenceId(r.id)} vendorRisk={vendorRisk} />
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </main>
          )}
        </div>

        {formOpen && !isClosed && canRecord && (
          <GoodsReceiptForm
            key={orderData.id}
            order={orderData}
            vendorName={vendorName}
            receipts={effectiveReceipts}
            onClose={closeForm}
            onSuccess={handleSuccess}
          />
        )}

        {showAudit && (
          <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAudit(false); }}>
            <div role="dialog" aria-modal="true" aria-label="Audit log" className="sp-modal" style={{ maxWidth: 560 }}>
              <div className="px-5 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
                <h2 className="sp-title-md text-[#151A32]">Purchase Order Audit Log</h2>
                <button type="button" aria-label="Close audit log" onClick={() => setShowAudit(false)} className="w-9 h-9 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF]"><Icon name="close" size={20} /></button>
              </div>
              <div className="p-5 space-y-3 sp-body-sm">
                <div className="flex justify-between gap-3"><span className="text-[#5D6886]">PO reference</span><span className="text-[#151A32] font-medium">{orderData.po_number}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Created</span><span className="text-[#151A32]">{fmtDateTime(orderData.created_at || null)}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Last updated</span><span className="text-[#151A32]">{fmtDateTime(orderData.updated_at || null)}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Status</span><span className="text-[#151A32]">{orderData.status || (orderData.is_open ? "open" : "closed")}</span></div>
                <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Recorded goods receipts</span><span className="text-[#151A32]">{effectiveReceipts.length}</span></div>
                <p className="pt-2 text-[#5D6886]">Full per-field audit history is not returned by the purchase-order API; this summary reflects available workspace record metadata.</p>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

export function PurchaseOrderDetailPage() {
  return (
    <Suspense fallback={<div className="sp-root"><PurchaseOrderLoadingState /></div>}>
      <PurchaseOrderDetailInner />
    </Suspense>
  );
}
