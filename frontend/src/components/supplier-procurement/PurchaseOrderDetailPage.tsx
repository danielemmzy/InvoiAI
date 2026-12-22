"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { apApi } from "@/api/ap";
import type { MatchingReceipt } from "@/api/ap";
import { useAPActionAccess, useVendorDetail } from "@/hooks/useAP";
import { usePurchaseOrder, usePurchaseOrderReceipts } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import {
  activeReceipts,
  assessCreatedReceipt,
  findReceiptByReference,
  describeReceiptAttemptAge,
  isReceiptVoided,
  poStatusMeta,
  receiptUnits,
  receiptValue,
} from "@/lib/goodsReceipts";
import { clearReceiptAttempt } from "@/lib/receiptAttemptStore";
import { useReceiptAttempt } from "@/hooks/useReceiptAttempt";
import { GoodsReceiptForm, buildReceiptLines } from "./GoodsReceiptForm";
import { PurchaseOrderMobile } from "./PurchaseOrderMobile";
import { PoLineItemsTable, computePoMetrics } from "./PurchaseOrderDetailViews";
import {
  PoActivityCard,
  PoActivityRow,
  PoBackButton,
  PoEmptyEvidenceState,
  PoMetricCard,
  PoPageHeader,
  PoPrimaryButton,
  PoRowAction,
  PoSecondaryButton,
  PoStatusPill,
  ReceiptStatusPill,
} from "./PoApprovedViews";
import {
  PurchaseOrderDeniedState,
  PurchaseOrderLoadFailureState,
  PurchaseOrderLoadingState,
  PurchaseOrderNotFoundState,
} from "./PurchaseOrderStates";
import { Icon, errorStatus, fmtDateTime, isDenied, money } from "./ui";

/**
 * Purchase order detail + receipt evidence, per the approved Batch 1 frames:
 * page 36 (detail), page 38 (PO receipt evidence), page 39 (record goods
 * receipt) and page 42 (no receipts recorded).
 *
 * Frame selectors kept for the capture harness and deep links:
 *   ?state=form       → opens the record-receipt dialog
 *   ?state=evidence   → first recorded receipt
 *   ?evidence=<id>    → a specific receipt, or the page-42 empty state when none
 */

const EYEBROW = "SUPPLIERS AND PURCHASING";

function PurchaseOrderDetailInner() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);

  const poId = String(params?.id || "");
  const stateParam = searchParams.get("state") || "";
  const evidenceParam = searchParams.get("evidence");
  const order = usePurchaseOrder(poId);
  const receiptsQuery = usePurchaseOrderReceipts(order.data?.id ?? (poId || null), Boolean(poId));
  const vendor = useVendorDetail(order.data?.vendor_id ?? null);
  const access = useAPActionAccess();

  const [linesOpen, setLinesOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(stateParam === "form");
  // Success is only ever set from an authoritative answer, never from a URL parameter.
  const [successInfo, setSuccessInfo] = useState<{ grn: string; po: string } | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  // The store, not component state, owns the unresolved attempt: a reload, a
  // reopened tab or a workspace switch cannot lose it.
  const attempt = useReceiptAttempt(workspaceId, order.data?.id ?? null);
  const [attemptCheckState, setAttemptCheckState] = useState<{ id: string; check: "checking" | "absent" | "unavailable" } | null>(null);
  const [attemptDetail, setAttemptDetail] = useState<string | null>(null);
  const attemptCheck = attempt && attemptCheckState?.id === attempt.id ? attemptCheckState.check : "idle";

  const orderData = order.data;
  // Every returned receipt stays visible (a voided one for audit); only active
  // receipts may move received / remaining / fulfilment figures.
  const receipts: MatchingReceipt[] = useMemo(() => receiptsQuery.data ?? [], [receiptsQuery.data]);
  const active = useMemo(() => activeReceipts(receipts), [receipts]);
  const lines = useMemo(() => buildReceiptLines(orderData, receipts), [orderData, receipts]);
  const metrics = useMemo(() => (orderData ? computePoMetrics(orderData, lines, receipts) : null), [orderData, lines, receipts]);

  const go = useCallback((query: string) => {
    router.replace(`/dashboard/purchase-orders/${encodeURIComponent(poId)}${query}`);
  }, [poId, router]);

  // ── Unresolved attempt recovery ───────────────────────────────────────────
  // An attempt is remembered before it is dispatched. Whenever this purchase
  // order's receipts are read, the stored attempt is resolved from that
  // authoritative read rather than replayed. State is only written from the
  // async reconciliation, never synchronously on mount.
  const reconcileAttempt = useCallback(async (): Promise<"found" | "absent" | "unavailable"> => {
    if (!attempt) return "absent";
    setAttemptCheckState({ id: attempt.id, check: "checking" });
    try {
      const stored = await apApi.listMatchingReceipts(attempt.purchaseOrderId);
      const match = findReceiptByReference(stored, attempt.reference);
      if (match) {
        // A receipt that carries this reference is not yet a recorded delivery: the
        // same completeness rule the form applies decides it here too, so a header
        // without its lines stays unresolved instead of becoming a success banner.
        const submitted = (attempt.request as { lines?: Array<{ purchase_order_line_id?: string | null; quantity_received?: unknown }> })?.lines;
        const verdict = assessCreatedReceipt(match as unknown as { id?: unknown; lines?: unknown }, submitted);
        if (!verdict.authoritative) {
          setAttemptCheckState({ id: attempt.id, check: "absent" });
          setAttemptDetail(verdict.detail ?? null);
          return "absent";
        }
        if (workspaceId) clearReceiptAttempt(workspaceId, attempt.purchaseOrderId, attempt.id);
        setAttemptDetail(null);
        setSuccessInfo({ grn: match.receipt_number || attempt.reference, po: attempt.purchaseOrderId });
        void receiptsQuery.refetch();
        return "found";
      }
      setAttemptCheckState({ id: attempt.id, check: "absent" });
      return "absent";
    } catch {
      setAttemptCheckState({ id: attempt.id, check: "unavailable" });
      return "unavailable";
    }
  }, [attempt, workspaceId, receiptsQuery]);

  useEffect(() => {
    if (!attempt || !receiptsQuery.isSuccess) return;
    const stored = findReceiptByReference(receipts, attempt.reference);
    if (!stored) return;
    // The workspace already holds this receipt: resolve it and stop showing it as
    // unresolved. The read is scheduled off the effect body so the effect never
    // writes state synchronously on mount.
    let active = true;
    Promise.resolve()
      .then(() => (active ? reconcileAttempt() : undefined))
      .catch(() => {});
    return () => { active = false; };
  }, [attempt, receipts, receiptsQuery.isSuccess, reconcileAttempt]);

  const canRecord = !(access.isLoading || access.isError) && access.canManage;

  if (order.isLoading || (orderData && receiptsQuery.isLoading)) {
    return <div className="sp-root"><PurchaseOrderLoadingState /></div>;
  }
  if (order.isError && isDenied(order.error)) {
    return <div className="sp-root"><PurchaseOrderDeniedState /></div>;
  }
  if (order.isError) {
    if (errorStatus(order.error) === 404) return <div className="sp-root"><PurchaseOrderNotFoundState /></div>;
    return <div className="sp-root"><PurchaseOrderLoadFailureState onRetry={() => { void order.refetch(); void receiptsQuery.refetch(); }} /></div>;
  }
  if (!orderData) return <div className="sp-root"><PurchaseOrderNotFoundState /></div>;
  if (receiptsQuery.isError) {
    return <div className="sp-root"><PurchaseOrderLoadFailureState onRetry={() => void receiptsQuery.refetch()} /></div>;
  }
  if (!metrics) return null;

  const vendorName = vendor.data?.name
    || (typeof (orderData.metadata as Record<string, unknown> | null)?.vendor_name === "string" ? String((orderData.metadata as Record<string, unknown>).vendor_name) : null)
    || "Supplier";
  const isClosed = !orderData.is_open || ["closed", "cancelled", "void"].includes(String(orderData.status || "").toLowerCase());
  const status = poStatusMeta(isClosed, orderData.status, metrics.receivedPct);
  const remainingUnits = Math.max(0, metrics.unitsOrdered - metrics.unitsReceived);
  const orderValue = `${money(metrics.amount, orderData.currency)} ${orderData.currency}`;

  function handleExport() {
    try {
      window.print();
    } catch {
      setExportNote("Use your browser's print dialog to save this purchase order as PDF.");
    }
  }

  function handleSuccess(receipt: { receipt_number?: string | null }, grn: string) {
    if (workspaceId && orderData) clearReceiptAttempt(workspaceId, orderData.id);
    setFormOpen(false);
    setSuccessInfo({ grn: receipt.receipt_number || grn, po: orderData?.po_number || "" });
    void receiptsQuery.refetch();
    if (stateParam) go("");
  }

  function openEvidence(receiptId?: string) {
    if (!receipts.length) { go("?state=no-receipts"); return; }
    go(`?evidence=${encodeURIComponent(receiptId || active[0]?.id || receipts[0].id)}`);
  }

  const showEmptyEvidence = stateParam === "no-receipts";
  const showEvidence = !showEmptyEvidence && evidenceParam !== null;
  const selectedReceipt = showEvidence
    ? receipts.find((r) => r.id === evidenceParam) || active[0] || receipts[0] || null
    : null;

  const unresolvedBanner = attempt ? (
    <section role="status" aria-live="polite" className="rounded-2xl border border-[#8A5A00]/25 bg-[#FFF6E0] p-4 flex items-start gap-3">
      <Icon name="help" size={20} className="text-[#8A5A00] shrink-0 mt-0.5" />
      <div className="min-w-0 space-y-1">
        <p className="sp-title-sm text-[#8A5A00]">An earlier receipt attempt is still unresolved</p>
        <p className="sp-body-sm text-[#3E4863]">
          Receipt <span className="font-semibold tabular-nums">{attempt.reference}</span> was sent but its answer never arrived.
          Nothing has been re-sent. Check the workspace before recording another receipt.
        </p>
        <p className="sp-body-sm text-[#5D6886]">
          Sent {describeReceiptAttemptAge(attempt.createdAt) ?? "earlier"}. This purchase order stays closed to another
          receipt until the workspace confirms what happened to this one.
        </p>
        {attemptCheck === "absent" && (
          <p className="sp-body-sm text-[#5D6886]">
            {attemptDetail
              ? `${attemptDetail} This is not a recorded delivery, so the attempt stays open and is not re-sent from here.`
              : "No receipt with this reference is listed, but an empty read is not proof that nothing was admitted. The attempt stays open and is not re-sent from here."}
          </p>
        )}
        {attemptCheck === "unavailable" && (
          <p className="sp-body-sm text-[#5D6886]">This purchase order could not be read to confirm the outcome. Keep the attempt unresolved and check again later.</p>
        )}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => void reconcileAttempt()}
            disabled={attemptCheck === "checking"}
            aria-busy={attemptCheck === "checking"}
            className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-white border border-[#DCE3F7] sp-title-sm text-[#151A32] hover:bg-[#F7FAFF] disabled:opacity-60"
          >
            <Icon name={attemptCheck === "checking" ? "progress_activity" : "refresh"} size={16} className={attemptCheck === "checking" ? "sp-spin" : undefined} />
            {attemptCheck === "checking" ? "Checking…" : attemptCheck === "idle" ? "Check receipt status" : "Check again"}
          </button>
        </div>
      </div>
    </section>
  ) : null;

  const successBanner = successInfo ? (
    <section role="status" className="rounded-2xl border border-[#0F6B4A]/20 bg-[#E4F5ED] p-4 flex items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <Icon name="check_circle" size={20} className="text-[#0F6B4A] shrink-0 mt-0.5" />
        <div>
          <p className="sp-title-sm text-[#0F6B4A]">Goods receipt {successInfo.grn} recorded</p>
          <p className="sp-body-sm text-[#3E4863]">Recorded quantities for {successInfo.po} now reflect the saved receipt.</p>
        </div>
      </div>
      <button type="button" aria-label="Dismiss confirmation" onClick={() => setSuccessInfo(null)} className="text-[#3E4863] hover:text-[#151A32]">
        <Icon name="close" size={18} />
      </button>
    </section>
  ) : null;

  function requestRecord() {
    // An unresolved attempt closes this purchase order to another receipt, whatever
    // the readback says: the only supported next step is a read, never a second form.
    if (attempt) { void reconcileAttempt(); return; }
    setFormOpen(true);
  }

  const recordAction = !isClosed ? (
    <>
      <PoSecondaryButton onClick={handleExport}>Export PDF</PoSecondaryButton>
      <PoPrimaryButton
        onClick={requestRecord}
        // While an attempt is unresolved this action becomes a read of the workspace's
        // own receipts — the only thing that can resolve it — so it stays available.
        disabled={!canRecord}
        title={!canRecord ? "Recording a goods receipt needs the finance-manage permission in this workspace." : attempt ? "An earlier receipt attempt is unresolved, so this order is closed to another receipt. This checks the register instead." : undefined}
        describedBy={!canRecord ? "record-receipt-denied-reason" : attempt ? "record-receipt-held-reason" : undefined}
      >
        <Icon name={attempt ? "refresh" : "add"} size={18} />{attempt ? "Check receipt status" : "Record receipt"}
      </PoPrimaryButton>
    </>
  ) : (
    <PoSecondaryButton onClick={handleExport}>Export PDF</PoSecondaryButton>
  );

  const denialNote = !isClosed && !canRecord ? (
    <p id="record-receipt-denied-reason" className="sp-body-sm text-[#5D6886]">
      Recording a goods receipt needs the finance-manage permission in this workspace.
    </p>
  ) : !isClosed && attempt ? (
    <p id="record-receipt-held-reason" className="sp-body-sm text-[#5D6886]">
      An earlier receipt attempt for this purchase order has no confirmed outcome, so this order accepts no further receipt
      until the workspace shows what happened to it.
    </p>
  ) : null;

  // ── Page 38 / page 42: receipt evidence ───────────────────────────────────
  if (showEvidence || showEmptyEvidence) {
    return (
      <div className="sp-root">
        <div className="hidden md:block min-h-[calc(100vh-64px)] bg-[#F3F6FC] px-6 py-6">
          <div className="mx-auto w-full max-w-[980px] space-y-5">
            <PoPageHeader
              eyebrow={EYEBROW}
              title={showEmptyEvidence ? "No receipts recorded" : "PO receipt evidence"}
              subtitle={showEmptyEvidence
                ? "An empty evidence list does not say the order is unreceived elsewhere."
                : "Show the relationship between a receipt, each PO line and its supporting record."}
              actions={<PoBackButton label={showEmptyEvidence ? "Back to purchase order" : "Close"} onClick={() => go("")} />}
            />
            {unresolvedBanner}
            {showEmptyEvidence || !selectedReceipt ? (
              <PoEmptyEvidenceState
                title="No receipts in this view"
                message="Only records returned for this purchase order appear here."
              />
            ) : (
              <EvidenceBody
                receipt={selectedReceipt}
                receipts={receipts}
                lines={lines}
                onSelect={(id) => go(`?evidence=${encodeURIComponent(id)}`)}
              />
            )}
          </div>
        </div>
        <div className="md:hidden">
          <div className="px-4 pt-4 space-y-3 empty:hidden">{unresolvedBanner}{successBanner}</div>
          <PurchaseOrderMobile
            order={orderData}
            vendorName={vendorName}
            receipts={receipts}
            lines={lines}
            canRecord={canRecord}
            status={status.label}
            onRecord={requestRecord}
            onEvidence={(id) => go(`?evidence=${encodeURIComponent(id ?? "")}`)}
            onAudit={() => setShowAudit(true)}
            evidenceId={selectedReceipt?.id}
            onBack={() => go("")}
          />
        </div>
        {formOpen && !isClosed && canRecord && (
          <GoodsReceiptForm key={orderData.id} order={orderData} vendorName={vendorName} receipts={receipts} resumeAttempt={attempt} onClose={() => setFormOpen(false)} onSuccess={handleSuccess} />
        )}
      </div>
    );
  }

  // ── Page 36: purchase order detail ────────────────────────────────────────
  return (
    <div className="sp-root">
      <div className="hidden md:block min-h-[calc(100vh-64px)] bg-[#F3F6FC] px-6 py-6">
        <div className="mx-auto w-full max-w-[980px] space-y-5">
          <PoPageHeader
            eyebrow={EYEBROW}
            title="Purchase order detail"
            subtitle="Keep order identity and received quantities visible before receipt actions."
            actions={recordAction}
          />
          {denialNote}
          {unresolvedBanner}
          {successBanner}
          {exportNote && <p role="status" className="sp-body-sm text-[#3E4863]">{exportNote}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <PoMetricCard icon="inventory_2" label="Ordered" value={`${metrics.unitsOrdered} units`} sub={`Across ${lines.length} line${lines.length === 1 ? "" : "s"}`} />
            <PoMetricCard icon="check_circle" label="Received" value={`${metrics.unitsReceived} units`} sub={`${remainingUnits} still open`} />
          </div>

          <PoActivityCard title="Record and activity">
            <PoActivityRow
              title={orderData.po_number}
              subtitle={`${vendorName} · ${orderValue}`}
              trailing={<PoStatusPill label={status.label} tone={status.tone} />}
            />
            <PoActivityRow
              title="Order lines"
              subtitle={`${lines.length} line${lines.length === 1 ? "" : "s"} · compare receipt quantities`}
              trailing={<PoRowAction onClick={() => setLinesOpen((v) => !v)} expanded={linesOpen} controls="po-order-lines" />}
            />
            <PoActivityRow
              title="Receipt evidence"
              subtitle={`${active.length} recorded receipt${active.length === 1 ? "" : "s"}`}
              trailing={<PoRowAction onClick={() => openEvidence()} />}
            />
            <PoActivityRow
              title="Audit history"
              subtitle={isClosed ? "Closed order" : "View status changes"}
              trailing={<PoRowAction onClick={() => setShowAudit(true)} />}
            />
          </PoActivityCard>

          {linesOpen && (
            <div id="po-order-lines">
              <PoLineItemsTable order={orderData} lines={lines} />
            </div>
          )}
        </div>
      </div>

      <div className="md:hidden">
        <div className="px-4 pt-4 space-y-3 empty:hidden">{unresolvedBanner}{successBanner}</div>
        <PurchaseOrderMobile
          order={orderData}
          vendorName={vendorName}
          receipts={receipts}
          lines={lines}
          canRecord={canRecord && !isClosed}
          status={status.label}
          onRecord={requestRecord}
          attemptHeld={Boolean(attempt)}
          onEvidence={(id) => openEvidence(id)}
          onAudit={() => setShowAudit(true)}
        />
      </div>

      {formOpen && !isClosed && canRecord && (
        <GoodsReceiptForm key={orderData.id} order={orderData} vendorName={vendorName} receipts={receipts} resumeAttempt={attempt} onClose={() => setFormOpen(false)} onSuccess={handleSuccess} />
      )}

      {showAudit && (
        <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAudit(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Audit history" className="sp-modal max-w-[560px]">
            <div className="px-5 py-4 border-b border-[#E9EEF7] flex items-center justify-between">
              <h2 className="sp-title-md text-[#151A32]">Purchase order audit history</h2>
              <button type="button" aria-label="Close audit history" onClick={() => setShowAudit(false)} className="w-9 h-9 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF]">
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="p-5 space-y-3 sp-body-sm">
              <div className="flex justify-between gap-3"><span className="text-[#5D6886]">PO reference</span><span className="text-[#151A32] font-medium">{orderData.po_number}</span></div>
              <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Created</span><span className="text-[#151A32]">{fmtDateTime(orderData.created_at || null)}</span></div>
              <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Last updated</span><span className="text-[#151A32]">{fmtDateTime(orderData.updated_at || null)}</span></div>
              <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Status</span><span className="text-[#151A32]">{orderData.status || (orderData.is_open ? "open" : "closed")}</span></div>
              <div className="flex justify-between gap-3"><span className="text-[#5D6886]">Recorded goods receipts</span><span className="text-[#151A32]">{active.length}</span></div>
              <p className="pt-2 text-[#5D6886]">Full per-field audit history is not returned by the purchase-order API; this summary reflects available workspace record metadata.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Page 38 body: the recorded receipt, its accepted quantity and its evidence rows. */
function EvidenceBody({
  receipt,
  receipts,
  lines,
  onSelect,
}: {
  receipt: MatchingReceipt;
  receipts: MatchingReceipt[];
  lines: ReturnType<typeof buildReceiptLines>;
  onSelect: (id: string) => void;
}) {
  const [linesOpen, setLinesOpen] = useState(false);
  const ordered = lines.reduce((sum, l) => sum + l.quantityOrdered, 0);
  const acceptedQty = (receipt.lines ?? []).reduce((sum, l) => sum + Number(l.quantity_accepted ?? l.quantity_received ?? 0), 0);
  const receivedQty = receiptUnits(receipt);
  const value = receiptValue(receipt);
  const voided = isReceiptVoided(receipt.status);
  const orderedTotal = ordered > 0 ? ordered : receivedQty;

  return (
    <div className="space-y-4">
      {receipts.length > 1 && (
        <section aria-label="Recorded receipts" className="flex flex-wrap items-center gap-2">
          {receipts.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r.id)}
              aria-pressed={r.id === receipt.id}
              className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border sp-title-sm ${r.id === receipt.id ? "border-[#234EDC] bg-[#EAF0FF] text-[#234EDC]" : "border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F7FAFF]"}`}
            >
              <span className={`tabular-nums ${isReceiptVoided(r.status) ? "line-through" : ""}`}>{r.receipt_number || `GRN-${r.id.slice(0, 4)}`}</span>
              {isReceiptVoided(r.status) && <span className="sp-label-sm uppercase text-[#B4232F]">Voided</span>}
            </button>
          ))}
        </section>
      )}

      {voided && (
        <p role="status" className="rounded-xl border border-[#B4232F]/25 bg-[#FDF1F2] px-4 py-3 sp-body-sm text-[#B4232F]">
          This receipt has been voided by the workspace. Its lines are shown for audit only and are excluded from received, remaining and fulfilment figures.
        </p>
      )}

      <PoActivityCard title="Record and activity">
        <PoActivityRow
          title={`Receipt ${receipt.receipt_number || receipt.id.slice(0, 8)}`}
          subtitle={`Purchase order linked · ${fmtDateTime(receipt.received_at || null)}`}
          trailing={<ReceiptStatusPill status={receipt.status} />}
        />
        <PoActivityRow
          title="Accepted quantity"
          subtitle={`${acceptedQty} of ${orderedTotal} units${voided || value === null ? "" : ` · ${money(value, "")}`.trim()}`}
          trailing={<PoStatusPill label={voided ? "Excluded" : receivedQty >= orderedTotal ? "Complete" : "Partial"} tone={voided ? "danger" : receivedQty >= orderedTotal ? "success" : "warning"} />}
        />
        <PoActivityRow
          title="Order lines"
          subtitle="Received and accepted quantity per line"
          trailing={<PoRowAction onClick={() => setLinesOpen((v) => !v)} expanded={linesOpen} controls="po-evidence-lines" />}
        />
        <PoActivityRow
          title="Supporting evidence"
          subtitle="Receipt document and line history"
          trailing={<PoStatusPill label="Not returned" tone="neutral" />}
        />
      </PoActivityCard>

      {linesOpen && (
        <div id="po-evidence-lines">
          <section className="bg-white rounded-2xl border border-[#E9EEF7] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="h-10 bg-[#F7FAFF] border-b border-[#E9EEF7] sp-label-sm uppercase text-[#5D6886]">
                    <th className="px-4 font-semibold">Item / SKU</th>
                    <th className="px-3 font-semibold text-right">Ordered</th>
                    <th className="px-3 font-semibold text-right">Received</th>
                    <th className="px-4 font-semibold text-right">Accepted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EEF7] sp-body-sm">
                  {(receipt.lines ?? []).map((line) => {
                    const poLine = lines.find((l) => l.key === line.purchase_order_line_id) || lines.find((l) => l.description === line.description);
                    const orderedQty = line.quantity_ordered ?? poLine?.quantityOrdered ?? "—";
                    return (
                      <tr key={line.id}>
                        <td className="px-4 py-3">
                          <div className="text-[#151A32] font-medium">{line.description || "Unlabeled line"}</div>
                          <div className="text-[#5D6886]">{line.sku || "No SKU"}</div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#5D6886]">{orderedQty}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#151A32]">{Number(line.quantity_received || 0)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-[#151A32]">{line.quantity_accepted === null || line.quantity_accepted === undefined ? "—" : Number(line.quantity_accepted)}</td>
                      </tr>
                    );
                  })}
                  {!(receipt.lines ?? []).length && (
                    <tr><td colSpan={4} className="px-4 py-6 text-center sp-body-sm text-[#5D6886]">No receipt line details were returned by the API.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="px-4 py-3 border-t border-[#E9EEF7] sp-body-sm text-[#5D6886] flex items-start gap-2">
              <Icon name="info" size={16} className="shrink-0 mt-0.5" />
              Receipt attachment previews are not returned by the goods-receipt API; no packing-slip image is fabricated.
            </p>
          </section>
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
