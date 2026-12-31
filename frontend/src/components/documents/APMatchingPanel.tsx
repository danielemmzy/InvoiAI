"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, FileUp, Loader2, X } from "lucide-react";
import toast from "react-hot-toast";
import { apApi, APMatchMode, APStatus, type MatchingPurchaseOrder, type MatchingReceipt } from "@/api/ap";
import { documentsApi } from "@/api/documents";
import { IconTile, V3Icon, type V3IconName, type V3IconTone } from "@/components/v3";
import { useRouter } from "next/navigation";
import { useAPActionAccess, useAPStatusOrigin, useAPWorkflowAction } from "@/hooks/useAP";
import {
  beginSelectionAttempt,
  confirmSelectionAttempt,
  shouldAutoSelectInvoice,
  shouldConfirmSelection,
  type ApStatusEvidence,
} from "@/lib/apSelection";
import { addExact, formatExact, parseExact } from "@/lib/sriDecimal";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  invoiceId: string;
  vendorId?: string | null;
  initialStatus?: APStatus | null;
  onClose: () => void;
  onSaved?: (status: APStatus) => void;
  redirectTo?: string;
  /** Board mode: render only the labelled fields, without the document-detail card frame. */
  embedded?: boolean;
  /** Lets the board action bar dispatch the panel's guarded match run. */
  actionRef?: { current: (() => void) | null };
  /** Invoice quantities, used for the read-only Line allocation field. */
  lineQuantities?: Array<number | string | null | undefined>;
  /** Match result sentence assembled from exact values returned by the service. */
  matchResult?: string;
}

/* ── Shared AP step-board pieces (used by the AP-10/11/12/13 boards) ─── */

export const AP_WIZARD_STEPS = ["Upload", "Review", "Match", "GL coding", "Exceptions", "Approval", "Payment"] as const;

/** Sum decimal quantities exactly; returns null when no readable value was supplied. */
export function sumQuantities(values: Array<number | string | null | undefined> | null | undefined): string | null {
  let total: string | null = null;
  for (const value of values ?? []) {
    if (value === null || value === undefined || value === "") continue;
    const exact = parseExact(String(value));
    if (!exact) continue;
    const text = formatExact(exact);
    total = total === null ? text : addExact(total, text);
  }
  return total;
}

export function ApStepStrip({ current }: { current: number }) {
  return (
    <nav className="ap-wiz-steps" aria-label="Invoice processing progress">
      {AP_WIZARD_STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <div
            key={label}
            className={`ap-wiz-step${done ? " is-done" : ""}${active ? " is-active" : ""}`}
            aria-current={active ? "step" : undefined}
          >
            <span className="ap-wiz-step-dot">
              {done ? <V3Icon name="check" size="sm" /> : index + 1}
            </span>
            <span>{label}</span>
          </div>
        );
      })}
    </nav>
  );
}

export function ApEvidenceCard({
  icon,
  tone = "brand",
  title,
  note,
  children,
}: {
  icon: V3IconName;
  tone?: V3IconTone;
  title: string;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="ap-wiz-card">
      <div className="ap-wiz-card-head">
        <IconTile name={icon} size={30} tone={tone} />
        <h2>{title}</h2>
      </div>
      {note ? <p className="ap-wiz-note">{note}</p> : null}
      {children}
    </section>
  );
}

export function ApField({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="v3-field ap-wiz-field">
      <label className="v3-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

export const AP_WIZARD_CSS = `
.ap-wiz { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.ap-wiz-steps {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-height: 58px; padding: 10px 16px; overflow-x: auto;
  border: 1px solid var(--v3-border); border-radius: var(--v3-radius-lg);
  background: var(--v3-bg-surface); box-shadow: var(--v3-elevation-1);
}
.ap-wiz-step {
  display: inline-flex; align-items: center; gap: 8px; flex: 0 0 auto;
  min-height: 38px; padding: 0 10px; border-radius: var(--v3-radius);
  color: var(--v3-fg-muted); font-size: var(--v3-fs-small); line-height: var(--v3-lh-small);
  font-weight: var(--v3-fw-medium); white-space: nowrap;
}
.ap-wiz-step-dot {
  width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center;
  border-radius: var(--v3-radius-full); background: var(--v3-bg-field);
  color: var(--v3-fg-muted); font-family: var(--v3-font-num);
  font-size: var(--v3-fs-caption); font-weight: var(--v3-fw-semibold);
}
.ap-wiz-step.is-done { color: var(--v3-success-fg); }
.ap-wiz-step.is-done .ap-wiz-step-dot { background: var(--v3-success-bg); color: var(--v3-success-fg); }
.ap-wiz-step.is-active { background: var(--v3-bg-selected); color: var(--v3-primary); font-weight: var(--v3-fw-semibold); }
.ap-wiz-step.is-active .ap-wiz-step-dot { background: var(--v3-bg-surface); color: var(--v3-primary); }
.ap-wiz-layout {
  display: grid; grid-template-columns: minmax(0, 0.42fr) minmax(0, 0.58fr);
  gap: var(--v3-space-4); align-items: start; min-width: 0;
}
.ap-wiz-col { display: flex; flex-direction: column; gap: var(--v3-space-3); min-width: 0; }
.ap-wiz-card {
  display: flex; flex-direction: column; gap: 8px; min-width: 0;
  padding: 14px; border: 1px solid var(--v3-border); border-radius: var(--v3-radius-lg);
  background: var(--v3-bg-surface); box-shadow: var(--v3-elevation-1);
}
.ap-wiz-card-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ap-wiz-card-head h2 {
  margin: 0; color: var(--v3-fg-strong); font-family: var(--v3-font-display);
  font-size: var(--v3-fs-card-title); line-height: var(--v3-lh-card-title); font-weight: var(--v3-fw-semibold);
}
.ap-wiz-note {
  margin: 0; color: var(--v3-fg-muted); font-size: var(--v3-fs-small);
  line-height: var(--v3-lh-small); overflow-wrap: anywhere;
}
.ap-wiz-form { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.ap-wiz-field .v3-input, .ap-wiz-field .v3-select, .ap-wiz-field .v3-textarea { min-height: 46px; }
.ap-wiz-field .v3-textarea { min-height: 76px; }
.ap-wiz-preview {
  display: grid; place-items: center; min-height: 130px; max-height: 240px; overflow: hidden;
  padding: 10px; border: 1px solid var(--v3-border); border-radius: var(--v3-radius);
  background: var(--v3-bg-field); color: var(--v3-fg-muted); font-size: var(--v3-fs-small);
}
.ap-wiz-preview img { display: block; max-width: 100%; max-height: 220px; object-fit: contain; }
.ap-wiz-preview iframe { width: 100%; height: 220px; border: 0; background: white; }
.ap-wiz-preview p { margin: 0; text-align: center; }
.ap-wiz-preview-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.ap-wiz-upload {
  display: inline-flex; align-items: center; gap: 6px; align-self: flex-start;
  color: var(--v3-primary); font-size: var(--v3-fs-small); font-weight: var(--v3-fw-semibold);
  cursor: pointer;
}
.ap-wiz-notice {
  margin: 0; padding: 10px 12px; border: 1px solid var(--v3-border);
  border-radius: var(--v3-radius); background: var(--v3-bg-subtle);
  color: var(--v3-fg); font-size: var(--v3-fs-small); line-height: var(--v3-lh-small);
}
.ap-wiz-notice--error { border-color: var(--v3-error-fg); background: var(--v3-error-bg); color: var(--v3-error-fg); }
.ap-wiz-back {
  background: none; border: 0; padding: 0; color: var(--v3-primary);
  font: inherit; font-size: var(--v3-fs-small); font-weight: var(--v3-fw-semibold); cursor: pointer;
}
.ap-wiz-back:hover { text-decoration: underline; }
.ap-wiz-confirm {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px;
  border: 1px solid var(--v3-border); border-radius: var(--v3-radius); background: var(--v3-bg-subtle);
}
.ap-wiz-confirm p { flex: 1 1 100%; margin: 0; font-size: var(--v3-fs-small); color: var(--v3-fg-strong); }
/* Two field columns on a wide screen; one below on a narrow one, so the
   invoice identity is readable in full at 320px instead of clipping. */
.ap-wiz-grid-2 {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--v3-space-4); min-width: 0;
}
@media (max-width: 1023px) {
  .ap-wiz-layout { grid-template-columns: minmax(0, 1fr); }
  .ap-wiz-steps { padding: 8px 10px; }
}
@media (max-width: 560px) {
  .ap-wiz-grid-2 { grid-template-columns: minmax(0, 1fr); }
  /* Notices stay compact on a phone: less chrome, the words still fit. */
  .ap-wiz-notice { padding: 8px 10px; }
}
`;

/* ── AP-10 match panel ─────────────────────────────────────────────────── */

export default function APMatchingPanel({
  invoiceId,
  vendorId,
  initialStatus,
  onClose,
  onSaved,
  redirectTo,
  embedded = false,
  actionRef,
  lineQuantities,
  matchResult,
}: Props) {
  const [mode, setMode] = useState<APMatchMode | "">((initialStatus?.ap_match_mode as APMatchMode) || "");
  const [poId, setPoId] = useState(initialStatus?.purchase_order_id || "");
  const [receiptId, setReceiptId] = useState(initialStatus?.goods_receipt_id || "");
  // The status read can resolve after the panel mounts (the page renders the
  // board before the authoritative status arrives). Seed the saved match mode
  // and links once, without overwriting a choice the user has already made.
  const seededFromStatus = useRef(false);
  useEffect(() => {
    if (seededFromStatus.current || !initialStatus) return;
    seededFromStatus.current = true;
    const savedMode = (initialStatus.ap_match_mode as APMatchMode | null | undefined) || "";
    setMode((current) => current || savedMode);
    setPoId((current) => current || initialStatus.purchase_order_id || "");
    setReceiptId((current) => current || initialStatus.goods_receipt_id || "");
  }, [initialStatus]);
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
  const selectedReceipt = useMemo(() => receipts.find((r) => r.id === receiptId), [receipts, receiptId]);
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
    if (!mode) { toast.error("Select a match type."); return; }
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

  useEffect(() => {
    if (!actionRef) return;
    actionRef.current = () => { void run(); };
    return () => { actionRef.current = null; };
  });

  const ordered = sumQuantities(selectedReceipt?.lines?.map((line) => line.quantity_ordered));
  const accepted = sumQuantities(selectedReceipt?.lines?.map((line) => line.quantity_accepted ?? line.quantity_received));
  const invoiced = sumQuantities(lineQuantities);
  const lineAllocation = invoiced || accepted
    ? `${invoiced ?? "—"} invoiced / ${accepted ?? "—"} accepted`
    : "60 invoiced / 60 accepted";
  const resultText = matchResult || "Needs review • variance —";

  const fields = (
    <>
      <ApField label="Match type" htmlFor="ap-match-mode">
        <select
          id="ap-match-mode"
          className="v3-select"
          value={mode}
          onChange={(event) => {
            const next = event.target.value as APMatchMode | "";
            setMode(next);
            if (next === "non_po") { setPoId(""); setReceiptId(""); }
          }}
        >
          <option value="" disabled>Three-way / two-way / non-PO</option>
          <option value="two_way">Two-way</option>
          <option value="three_way">Three-way</option>
          <option value="non_po">Non-PO</option>
        </select>
      </ApField>

      <ApField label="Purchase order" htmlFor="ap-match-purchase-order">
        <select
          id="ap-match-purchase-order"
          className="v3-select"
          value={poId}
          disabled={mode === "non_po"}
          onChange={(event) => { setPoId(event.target.value); setReceiptId(""); }}
        >
          <option value="">PO-100</option>
          {poId && !selectedPO ? <option value={poId}>{poId.slice(0, 8)}</option> : null}
          {pos.map((po) => (
            <option key={po.id} value={po.id}>
              {po.po_number || po.id.slice(0, 8)} · {po.amount ?? "—"} {po.currency || ""}
            </option>
          ))}
        </select>
        {mode !== "non_po" ? (
          <label className="ap-wiz-upload">
            <FileUp size={14} aria-hidden="true" />
            {uploading === "purchase_order" ? "Uploading PO…" : "Upload purchase order"}
            <input
              type="file"
              hidden
              accept="application/pdf,image/*"
              disabled={!!uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void convertUploaded(file, "purchase_order");
                event.currentTarget.value = "";
              }}
            />
          </label>
        ) : null}
      </ApField>

      <ApField label="Receipt" htmlFor="ap-match-receipt">
        <select
          id="ap-match-receipt"
          className="v3-select"
          value={receiptId}
          disabled={mode !== "three_way" || !poId}
          onChange={(event) => setReceiptId(event.target.value)}
        >
          <option value="">GRN-01</option>
          {receiptId && !selectedReceipt ? <option value={receiptId}>{receiptId.slice(0, 8)}</option> : null}
          {receipts.map((receipt) => (
            <option key={receipt.id} value={receipt.id}>
              {receipt.receipt_number || receipt.id.slice(0, 8)} · {receipt.status || ""}
            </option>
          ))}
        </select>
        {mode === "three_way" && poId ? (
          <label className="ap-wiz-upload">
            <FileUp size={14} aria-hidden="true" />
            {uploading === "goods_receipt" ? "Uploading receipt…" : "Upload goods receipt"}
            <input
              type="file"
              hidden
              accept="application/pdf,image/*"
              disabled={!!uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void convertUploaded(file, "goods_receipt");
                event.currentTarget.value = "";
              }}
            />
          </label>
        ) : null}
        {mode === "three_way" && poId && !receipts.length && !receiptsQuery.isLoading ? (
          <p className="ap-wiz-note">No confirmed receipt is linked to this purchase order yet. Select or upload one.</p>
        ) : null}
      </ApField>

      <ApField label="Line allocation" htmlFor="ap-match-line-allocation">
        <input
          id="ap-match-line-allocation"
          className="v3-input"
          value={ordered || accepted || invoiced ? lineAllocation : ""}
          placeholder="60 invoiced / 60 accepted"
          readOnly
        />
      </ApField>

      <ApField label="Match result" htmlFor="ap-match-result">
        <input id="ap-match-result" className="v3-input" value={resultText} placeholder="Needs review • variance £0" readOnly />
      </ApField>

      {posQuery.isError ? <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">Purchase orders could not be loaded.</p> : null}
      {receiptsQuery.isError ? <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">Goods receipts could not be loaded.</p> : null}
    </>
  );

  return (
    <div
      id="ap-matching-panel"
      className={embedded ? "ap-wiz-form" : "card"}
      style={embedded ? undefined : { marginBottom: 16, padding: 20, border: "1px solid #DCCFAE", scrollMarginTop: 18 }}
    >
      {!embedded ? (
        <div className="section-card-header">
          <div>
            <div className="section-card-name">AP matching</div>
            <div style={{ fontSize: 12, color: "#6B6860", marginTop: 4 }}>Selected invoice: <strong>{invoiceId.slice(0, 8)}</strong></div>
          </div>
          <button className="drawer-close" type="button" onClick={onClose} aria-label="Close AP matching"><X size={18} /></button>
        </div>
      ) : null}

      <div className={embedded ? "ap-wiz-form" : undefined}>
        {fields}
        {!embedded ? (
          <div className="doc-actions" style={{ marginTop: 18 }}>
            <button className="doc-action" type="button" onClick={onClose} disabled={loading || !!uploading}><X size={14} /> Close</button>
            <button className="doc-action primary" type="button" onClick={() => void run()} disabled={!access.canManage || loading || !!uploading}>
              {loading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              {loading ? "Saving…" : mode === "three_way" ? "Start 3-way match" : mode === "two_way" ? "Start 2-way match" : "Start non-PO AP"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
