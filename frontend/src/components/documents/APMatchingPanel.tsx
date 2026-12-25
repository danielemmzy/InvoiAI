"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, FileUp, Loader2, X } from "lucide-react";
import toast from "react-hot-toast";
import { apApi, APMatchMode, APStatus, type MatchingPurchaseOrder, type MatchingReceipt } from "@/api/ap";
import { documentsApi } from "@/api/documents";
import { useRouter } from "next/navigation";
import { useAPActionAccess, useAPStatusOrigin, useAPWorkflowAction } from "@/hooks/useAP";
import {
  beginSelectionAttempt,
  confirmSelectionAttempt,
  shouldAutoSelectInvoice,
  shouldConfirmSelection,
  type ApStatusEvidence,
} from "@/lib/apSelection";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  invoiceId: string;
  vendorId?: string | null;
  initialStatus?: APStatus | null;
  onClose: () => void;
  onSaved?: (status: APStatus) => void;
  redirectTo?: string;
}

const MODES: Array<{ value: APMatchMode; label: string; help: string }> = [
  { value: "non_po", label: "Non-PO", help: "Invoice is processed without a purchase order or receipt." },
  { value: "two_way", label: "2-way", help: "Invoice is matched against a selected purchase order." },
  { value: "three_way", label: "3-way", help: "Invoice is matched against a selected purchase order and goods receipt." },
];



export default function APMatchingPanel({ invoiceId, vendorId, initialStatus, onClose, onSaved, redirectTo }: Props) {
  const [mode, setMode] = useState<APMatchMode>((initialStatus?.ap_match_mode as APMatchMode) || "two_way");
  const [poId, setPoId] = useState(initialStatus?.purchase_order_id || "");
  const [receiptId, setReceiptId] = useState(initialStatus?.goods_receipt_id || "");
  const access = useAPActionAccess();
  // The authoritative status is always read for this exact document. A caller-supplied
  // `initialStatus` seeds form defaults only — it is never treated as admission
  // authority, because the panel cannot verify where or when it was fetched.
  // The request-origin hook carries the epoch captured when the request was ISSUED, not
  // when the answer arrived, so a response from before an A→B→A switch can never be
  // relabelled as current.
  const statusQuery = useAPStatusOrigin(invoiceId);
  const statusData = statusQuery.data?.status ?? null;
  const statusOrigin = statusQuery.data?.origin ?? null;
  const authoritativeStatus = (statusData?.ap_status ?? null) as string | null;
  const dispatch = useAPWorkflowAction("run");
  const loading = dispatch.isPending;
  const [uploading, setUploading] = useState<"purchase_order" | "goods_receipt" | null>(null);
  const selectRequested = useRef(false);
  /** One idempotency key per (workspace, invoice, request): an ambiguous retry is the same request. */
  const runRequest = useRef<{ context: string; key: string } | null>(null);
  const posQuery = useQuery({
    queryKey: ["ap-match-pos", access.workspace, invoiceId, vendorId],
    queryFn: async () => {
      const data = await apApi.listMatchingPurchaseOrders(vendorId || undefined);
      return Array.isArray(data) ? data : [];
    },
    enabled: !!invoiceId && !!access.workspace,
  });
  const receiptsQuery = useQuery({
    queryKey: ["ap-match-receipts", access.workspace, poId],
    queryFn: async () => {
      const data = await apApi.listMatchingReceipts(poId);
      return Array.isArray(data) ? data : [];
    },
    enabled: !!poId && !!access.workspace,
  });
  const pos = useMemo<MatchingPurchaseOrder[]>(() => posQuery.data ?? [], [posQuery.data]);
  const receipts = useMemo<MatchingReceipt[]>(() => receiptsQuery.data ?? [], [receiptsQuery.data]);
  const selectedPO = useMemo(() => pos.find((p) => p.id === poId), [pos, poId]);
  const router = useRouter();

  useEffect(() => {
    if (posQuery.isError) toast.error("Could not load purchase orders.");
  }, [posQuery.isError]);
  useEffect(() => {
    if (receiptsQuery.isError) toast.error("Could not load goods receipts.");
  }, [receiptsQuery.isError]);

  useEffect(() => {
    // Selecting starts AP work; it must not fire for a viewer who cannot manage finance.
    if (!access.canManage || selectRequested.current) return;
    // Wait for the authoritative status when the caller did not pass one: acting
    // before it arrives is what restarts a document that is already in AP.
    if (!initialStatus && statusQuery.isPending) return;

    const workspaceId = access.workspace ?? null;
    // Without an exact workspace and document identity there is nothing to decide yet.
    // Returning here leaves the fence unarmed so a later pass can still authorise the
    // one legitimate admission — a missing identity must not permanently disable it.
    if (!workspaceId || !invoiceId) return;

    // Wait for the fresh authoritative read. Evaluating admission while a refetch is
    // pending would arm the fence on stale cached data and permanently disable the one
    // legitimate admission. Return here, before the fence is touched.
    if (statusQuery.isFetching) return;

    // Evidence is the raw response plus the immutable request origin it belongs to.
    // Nothing is coalesced: an absent `ap_status` is not null, and "" is not null.
    const evidence: ApStatusEvidence = {
      ok: statusQuery.isSuccess && !statusQuery.isError && !statusQuery.isFetching,
      requestedWorkspaceId: statusOrigin?.workspaceId ?? null,
      requestedDocumentId: statusOrigin?.documentId ?? null,
      response: statusData,
      epochAtRequest: statusOrigin?.epoch,
      epochNow: useAppStore.getState().workspaceEpoch,
    };

    // An ordinary navigation is not a processing event.
    if (!shouldAutoSelectInvoice({ workspaceId, documentId: invoiceId, evidence })) {
      selectRequested.current = true;
      return;
    }

    // Synchronous fence, then a persisted attempt BEFORE the request is dispatched.
    // If the attempt cannot be stored, nothing is sent: an unanswered request could
    // not be remembered, and a second one would restart the document.
    selectRequested.current = true;
    if (!beginSelectionAttempt(workspaceId, invoiceId)) return;

    const settle = async () => {
      // The POST's own answer proves nothing about admission: only an authoritative
      // status read of the same document, in the same workspace epoch, can confirm it.
      // Anything else stays unresolved and blocks automatic re-dispatch.
      try {
        const result = await statusQuery.refetch();
        const confirmOrigin = result.data?.origin ?? null;
        const confirmEvidence: ApStatusEvidence = {
          ok: !result.isError,
          requestedWorkspaceId: confirmOrigin?.workspaceId ?? null,
          requestedDocumentId: confirmOrigin?.documentId ?? null,
          response: result.data?.status ?? null,
          epochAtRequest: confirmOrigin?.epoch,
          epochNow: useAppStore.getState().workspaceEpoch,
        };
        if (shouldConfirmSelection({ workspaceId, documentId: invoiceId, evidence: confirmEvidence })) {
          confirmSelectionAttempt(workspaceId, invoiceId);
        }
      } catch {
        // Leave the attempt unresolved; the form will not re-select automatically.
      }
    };

    void apApi.selectInvoice(invoiceId).then(settle).catch(settle);
  }, [
    invoiceId,
    access.canManage,
    access.workspace,
    authoritativeStatus,
    initialStatus,
    statusQuery.isPending,
    statusQuery.isSuccess,
    statusQuery.isError,
    statusQuery.isFetching,
    statusOrigin,
    statusData,
    statusQuery,
  ]);

  const convertUploaded = async (file: File, type: "purchase_order" | "goods_receipt") => {
    setUploading(type);
    try {
      if (type === "goods_receipt" && !poId) {
        toast.error("Select the purchase order first, then upload the goods receipt.");
        return;
      }
      const uploaded = await apApi.uploadReferenceDocument(file, type);
      for (let i = 0; i < 30; i += 1) {
        const doc = await documentsApi.getById(uploaded.document_id);
        if (["failed", "rejected"].includes(String(doc.status))) throw new Error("Reference document processing failed.");
        if (doc.status && !["ocr_running", "processing", "queued", "received"].includes(String(doc.status))) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      const converted = await apApi.convertReferenceDocument(uploaded.document_id, type === "goods_receipt" ? poId : undefined);
      if (!converted?.ready) throw new Error("Reference document is still processing. Try again shortly.");
      if (type === "purchase_order") {
        setPoId(String(converted.purchase_order_id));
        await posQuery.refetch();
        toast.success("Purchase order uploaded and added to the selectable list.");
      } else {
        setReceiptId(String(converted.goods_receipt_id));
        await receiptsQuery.refetch();
        toast.success("Goods receipt uploaded and added to the selected purchase order.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload the reference document.");
    } finally {
      setUploading(null);
    }
  };

  const run = async () => {
    if (!access.canManage || loading) return;
    if (mode === "two_way" && !poId) { toast.error("Select or upload a purchase order for 2-way matching."); return; }
    if (mode === "three_way" && (!poId || !receiptId)) { toast.error("Select/upload both a purchase order and a goods receipt for 3-way matching."); return; }
    const request = {
      match_mode: mode,
      purchase_order_id: mode === "non_po" ? null : poId,
      goods_receipt_id: mode === "three_way" ? receiptId : null,
    };
    const context = JSON.stringify([access.workspace, invoiceId, request]);
    if (runRequest.current?.context !== context) runRequest.current = { context, key: crypto.randomUUID() };
    try {
      if (typeof window !== "undefined") {
        const key = "invoiai-active-document-ids";
        try {
          const existing = JSON.parse(localStorage.getItem(key) || "[]");
          localStorage.setItem(key, JSON.stringify(Array.from(new Set([...existing, invoiceId])).slice(-20)));
        } catch {
          localStorage.setItem(key, JSON.stringify([invoiceId]));
        }
      }
      const result = await dispatch.execute({
        documentId: invoiceId,
        request: { ...request, idempotency_key: runRequest.current.key },
      });
      if (!result) return;
      runRequest.current = null;
      // Read the persisted status back instead of rendering a locally invented "preparing" state.
      if (onSaved) void apApi.getStatus(invoiceId).then(onSaved).catch(() => undefined);
      router.push(redirectTo || `/dashboard/document/${invoiceId}/ap-processing`);
    } catch {
      // The mutation reports the error; the key is kept so an ambiguous retry is the same request.
    }
  };

  return (
    <div id="ap-matching-panel" className="card" style={{ marginBottom: 16, padding: 20, border: "1px solid #DCCFAE", scrollMarginTop: 18 }}>
      <div className="section-card-header">
        <div>
          <div className="section-card-name">AP matching</div>
          <div style={{ fontSize: 12, color: "#6B6860", marginTop: 4 }}>Selected invoice: <strong>{invoiceId.slice(0, 8)}</strong></div>
        </div>
        <button className="drawer-close" type="button" onClick={onClose} aria-label="Close AP matching"><X size={18} /></button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "14px 0" }}>
        {MODES.map((item) => (
          <button key={item.value} type="button" className={`doc-action ${mode === item.value ? "primary" : ""}`} onClick={() => { setMode(item.value); if (item.value === "non_po") { setPoId(""); setReceiptId(""); } }}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="soft-notice" style={{ marginBottom: 14 }}>{MODES.find((m) => m.value === mode)?.help}</div>

      {mode !== "non_po" && (
        <div style={{ display: "grid", gap: 12 }}>
          <label className="kv-row" style={{ display: "grid", gap: 6 }}>
            <span className="kv-key">Purchase order</span>
            <select className="ap-filter-select" value={poId} onChange={(e) => { setPoId(e.target.value); setReceiptId(""); }}>
              <option value="">Select a purchase order…</option>
              {pos.map((po) => <option key={po.id} value={po.id}>{po.po_number || po.id.slice(0, 8)} · {po.amount ?? "—"} {po.currency || ""}</option>)}
            </select>
          </label>
          {selectedPO && <div className="soft-notice">Selected PO: <strong>{selectedPO.po_number || selectedPO.id}</strong> · {selectedPO.amount ?? "—"} {selectedPO.currency || ""}</div>}
          <label className="doc-action" style={{ width: "fit-content", cursor: uploading === "purchase_order" ? "wait" : "pointer" }}>
            <FileUp size={14} /> {uploading === "purchase_order" ? "Uploading PO…" : "Upload purchase order"}
            <input type="file" hidden accept="application/pdf,image/*" disabled={!!uploading} onChange={(e) => { const file = e.target.files?.[0]; if (file) void convertUploaded(file, "purchase_order"); e.currentTarget.value = ""; }} />
          </label>
        </div>
      )}

      {mode === "three_way" && poId && (
        <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <label className="kv-row" style={{ display: "grid", gap: 6 }}>
            <span className="kv-key">Goods receipt</span>
            <select className="ap-filter-select" value={receiptId} onChange={(e) => setReceiptId(e.target.value)}>
              <option value="">Select a confirmed receipt…</option>
              {receipts.map((receipt) => <option key={receipt.id} value={receipt.id}>{receipt.receipt_number || receipt.id.slice(0, 8)} · {receipt.status || ""}</option>)}
            </select>
          </label>
          <label className="doc-action" style={{ width: "fit-content", cursor: uploading === "goods_receipt" ? "wait" : "pointer" }}>
            <FileUp size={14} /> {uploading === "goods_receipt" ? "Uploading receipt…" : "Upload goods receipt"}
            <input type="file" hidden accept="application/pdf,image/*" disabled={!!uploading} onChange={(e) => { const file = e.target.files?.[0]; if (file) void convertUploaded(file, "goods_receipt"); e.currentTarget.value = ""; }} />
          </label>
          {!receipts.length && <div className="soft-notice">No confirmed receipt is linked to this purchase order yet. Select or upload one.</div>}
        </div>
      )}

      <div className="doc-actions" style={{ marginTop: 18 }}>
        <button className="doc-action" type="button" onClick={onClose} disabled={loading || !!uploading}><X size={14} /> Close</button>
        <button className="doc-action primary" type="button" onClick={() => void run()} disabled={!access.canManage || loading || !!uploading}>
          {loading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
          {loading ? "Saving…" : mode === "three_way" ? "Start 3-way match" : mode === "two_way" ? "Start 2-way match" : "Start non-PO AP"}
        </button>
      </div>
    </div>
  );
}
