"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apApi } from "@/api/ap";
import type { GoodsReceiptCreateInput, GoodsReceiptLineInput, GoodsReceiptRecord, MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail, PurchaseOrderLine } from "@/api/purchase-orders";
import { useCreateGoodsReceipt } from "@/hooks/useApprovalsInsightsPO";
import {
  classifyReceiptSubmissionError,
  findReceiptByReference,
  newReceiptReference,
  receivedByPoLine,
} from "@/lib/goodsReceipts";
import { errorDetail, errorStatus, money } from "./ui";

export type ReceiptOutcomeCheck = "idle" | "checking" | "absent" | "unavailable";

/** An attempt whose outcome the workspace has not confirmed yet. */
export interface UnconfirmedOutcome {
  reference: string;
  check: ReceiptOutcomeCheck;
  detail?: string;
}

export interface ReceiptLineDraft {
  key: string;
  purchaseOrderLineId: string | null;
  description: string;
  sku: string;
  quantityOrdered: number;
  quantityReceived: number;
  unitPrice: number;
  lineTotal: number;
}

export function buildReceiptLines(order: PurchaseOrderDetail | undefined, receipts: MatchingReceipt[] | undefined): ReceiptLineDraft[] {
  const source: PurchaseOrderLine[] = Array.isArray(order?.lines) ? order.lines : [];
  // Voided receipts keep their rows but no longer count as received quantity.
  const receivedByLine = receivedByPoLine(receipts);
  if (source.length) {
    return source.map((line, index) => {
      const qty = Number(line.quantity_ordered ?? 0);
      const unit = Number(line.unit_price ?? 0);
      const total = Number(line.line_total ?? qty * unit);
      const prev = line.id ? receivedByLine.get(line.id) ?? 0 : 0;
      return {
        key: line.id || `po-line-${index}`,
        purchaseOrderLineId: line.id ?? null,
        description: line.description || `Line ${index + 1}`,
        sku: line.sku || "",
        quantityOrdered: qty,
        quantityReceived: prev,
        unitPrice: unit,
        lineTotal: total,
      };
    });
  }
  return [{
    key: "manual-line-1",
    purchaseOrderLineId: null,
    description: order?.description || "Goods received",
    sku: "",
    quantityOrdered: 0,
    quantityReceived: 0,
    unitPrice: 0,
    lineTotal: 0,
  }];
}

function todayInput() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 10);
}

function receiptTimestamp(value: string) {
  // Convert the date field to a stable midday local timestamp for the API.
  return new Date(`${value}T12:00:00`).toISOString();
}

export function GoodsReceiptForm({
  order,
  vendorName,
  receipts,
  variant = "modal",
  modalStyle = "detail",
  onClose,
  onSuccess,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  receipts?: MatchingReceipt[];
  variant?: "modal" | "page";
  modalStyle?: "detail" | "hub";
  onClose: () => void;
  onSuccess: (receipt: GoodsReceiptRecord, grnNumber: string) => void;
}) {
  const lines = useMemo(() => buildReceiptLines(order, receipts), [order, receipts]);
  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    lines.forEach((l) => {
      const remaining = l.quantityOrdered > 0 ? Math.max(0, l.quantityOrdered - l.quantityReceived) : 0;
      init[l.key] = String(remaining || 0);
    });
    return init;
  });
  const [descriptions, setDescriptions] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.key, l.description])));
  const [receiptDate, setReceiptDate] = useState(todayInput());
  const [deliveryNote, setDeliveryNote] = useState("");
  const [dock, setDock] = useState("HQ Warehouse — Dock B");
  const [receivedBy, setReceivedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<{ receiptDate?: string; lines?: string }>({});
  const [summaryErrors, setSummaryErrors] = useState<string[]>([]);
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedOutcome | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const externalId = useRef("");
  // One identity per attempt: the receipt reference the workspace will store and
  // the idempotency key that makes a replay safe. Both survive a retry so a lost
  // answer can be reconciled instead of guessed.
  const attemptRef = useRef("");
  useEffect(() => {
    if (!attemptRef.current) attemptRef.current = newReceiptReference();
    if (!externalId.current) externalId.current = `grn-${order.id}-${attemptRef.current.slice(-8)}`;
  }, [order.id]);
  const createReceipt = useCreateGoodsReceipt();
  const submitting = createReceipt.isPending;
  const phase: "form" | "validation" | "submitting" | "failure" = submitError ? "failure" : submitting ? "submitting" : summaryErrors.length ? "validation" : "form";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  const isManual = lines.length === 1 && !lines[0].purchaseOrderLineId && lines[0].quantityOrdered === 0;

  function validate(): { ok: boolean; fieldErrors: typeof errors; summary: string[] } {
    const fieldErrors: typeof errors = {};
    const summary: string[] = [];
    if (!receiptDate.trim()) {
      fieldErrors.receiptDate = "Receipt date is required";
      summary.push("Receipt date is required");
    } else {
      const chosen = new Date(`${receiptDate}T12:00:00`);
      if (Number.isNaN(chosen.getTime())) {
        fieldErrors.receiptDate = "Receipt date is required";
        summary.push("Receipt date is required");
      } else if (chosen.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
        fieldErrors.receiptDate = "Receipt date cannot be in the future";
        summary.push("Receipt date cannot be in the future");
      }
    }
    let anyQty = false;
    let lineError: string | null = null;
    for (const line of lines) {
      const raw = quantities[line.key] ?? "";
      const qty = Number(raw);
      if (raw !== "" && (!Number.isFinite(qty) || qty < 0)) {
        lineError = "Quantity must be zero or greater";
        break;
      }
      if (qty > 0) {
        anyQty = true;
        if (line.quantityOrdered > 0 && line.quantityReceived + qty > line.quantityOrdered) {
          lineError = "Quantity received cannot exceed the remaining quantity";
          break;
        }
      }
      if (isManual && qty > 0 && !(descriptions[line.key] || "").trim()) {
        lineError = "Line description is required";
        break;
      }
    }
    if (!lineError && !anyQty) lineError = "Quantity received must be greater than 0 for at least one line item";
    if (lineError) {
      fieldErrors.lines = lineError;
      summary.push(lineError);
    }
    return { ok: summary.length === 0, fieldErrors, summary };
  }

  async function submit() {
    if (inFlight.current || submitting) return;
    // An attempt whose outcome is unknown is never re-sent until the workspace
    // has been asked whether it stored the receipt.
    if (unconfirmed && unconfirmed.check !== "absent") return;
    setSubmitError(null);
    const result = validate();
    if (!result.ok) {
      setErrors(result.fieldErrors);
      setSummaryErrors(result.summary);
      return;
    }
    setErrors({});
    setSummaryErrors([]);
    inFlight.current = true;
    const payloadLines: GoodsReceiptLineInput[] = lines
      .map((line) => {
        const qty = Number(quantities[line.key] || 0);
        return {
          purchase_order_line_id: line.purchaseOrderLineId,
          description: (descriptions[line.key] || line.description || "").trim() || null,
          sku: line.sku || null,
          quantity_ordered: line.quantityOrdered || null,
          quantity_received: qty,
          quantity_accepted: qty,
          quantity_rejected: 0,
          unit_price: line.unitPrice || null,
        };
      })
      .filter((l) => Number(l.quantity_received) > 0);
    const grnNumber = attemptRef.current; // one reference per attempt, never regenerated on retry
    const body: GoodsReceiptCreateInput = {
      purchase_order_id: order.id,
      vendor_id: order.vendor_id,
      receipt_number: grnNumber,
      received_at: receiptTimestamp(receiptDate),
      status: "confirmed",
      source: "manual",
      external_id: externalId.current || `grn-${order.id}-${crypto.randomUUID()}`,
      notes: [deliveryNote ? `Delivery note: ${deliveryNote}` : null, dock ? `Warehouse: ${dock}` : null, receivedBy ? `Received by: ${receivedBy}` : null, notes].filter(Boolean).join(" · ") || null,
      lines: payloadLines,
    };
    try {
      const receipt = await createReceipt.mutateAsync(body);
      onSuccess(receipt, receipt.receipt_number || grnNumber);
    } catch (err) {
      inFlight.current = false;
      if (classifyReceiptSubmissionError(err) === "uncertain") {
        // No authoritative answer: the receipt may already be stored. Report it as
        // unresolved, keep the entered quantities, and never auto-resend.
        setUnconfirmed({ reference: attemptRef.current, check: "idle", detail: errorDetail(err, "The request did not receive an answer.") });
        return;
      }
      if (errorStatus(err) === 403) {
        setSubmitError("You do not have permission to record a goods receipt for this workspace.");
      } else {
        setSubmitError(errorDetail(err, "Failed to record goods receipt. Please try again."));
      }
    }
  }

  async function reconcile() {
    if (!unconfirmed || unconfirmed.check === "checking") return;
    setUnconfirmed((prev) => (prev ? { ...prev, check: "checking" } : prev));
    try {
      // Existing supported read: the receipts stored for this purchase order.
      const stored = await apApi.listMatchingReceipts(order.id);
      const match = findReceiptByReference(stored, unconfirmed.reference);
      if (match) {
        setUnconfirmed(null);
        onSuccess({ id: match.id, receipt_number: match.receipt_number ?? unconfirmed.reference, purchase_order_id: match.purchase_order_id ?? order.id }, match.receipt_number || unconfirmed.reference);
        return;
      }
      setUnconfirmed((prev) => (prev ? { ...prev, check: "absent" } : prev));
    } catch {
      setUnconfirmed((prev) => (prev ? { ...prev, check: "unavailable" } : prev));
    }
  }

  const fieldBase = "w-full h-11 px-3.5 rounded-lg bg-white border text-[#151A32] sp-body-md focus:outline-none focus:border-[#315CF6] focus:ring-2 focus:ring-[#315CF6]/20";
  const labelBase = "block sp-title-sm text-[#151A32]";
  const unconfirmedNotice = unconfirmed ? <UnconfirmedNotice outcome={unconfirmed} /> : null;

  function setQty(key: string, value: string) {
    setQuantities((p) => ({ ...p, [key]: value }));
    if (errors.lines) setErrors((p) => ({ ...p, lines: undefined }));
  }

  function renderLineInput(line: ReceiptLineDraft, inputClass: string) {
    const remaining = line.quantityOrdered > 0 ? Math.max(0, line.quantityOrdered - line.quantityReceived) : undefined;
    return (
      <input
        aria-label={`Quantity received for ${line.description}`}
        type="number"
        min={0}
        max={remaining}
        step="any"
        disabled={submitting}
        value={quantities[line.key] ?? ""}
        onChange={(e) => setQty(line.key, e.target.value)}
        className={`${inputClass} ${submitting ? "bg-[#F7F9FF] text-[#5D6886] cursor-not-allowed border-[#DCE3F7]" : phase === "validation" || phase === "failure" ? "border-[#B4232F]" : "border-[#BFCBFF]"}`}
      />
    );
  }

  const lineHeader = (
    <div className="flex items-center justify-between mb-2 gap-3">
      <h3 className="sp-title-sm text-[#151A32]">{phase === "form" ? "Line Items" : phase === "failure" ? "Line Items Receiving" : "Line Items to Receive"} <span className="text-[#B4232F]">*</span></h3>
      <span className="sp-body-sm text-[#5D6886]">{phase === "form" ? "Enter quantities received in this shipment" : "Enter quantity for at least one item"}</span>
    </div>
  );

  /* ── Validation state (3dda9a5c) ────────────────────────────────── */
  if (phase === "validation" && variant === "modal") {
    return (
      <ModalShell order={order} vendorName={vendorName} phase="validation" onClose={onClose} onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
        <div className="p-6 overflow-y-auto space-y-5">
          <div className="bg-[#FDF1F2] border border-[#B4232F]/25 rounded-lg p-3.5 flex items-start gap-3" role="alert">
            <Icon name="error" size={20} className="text-[#B4232F] shrink-0 mt-0.5" />
            <div className="flex-1">
              <div className="sp-title-sm text-[#B4232F]">Please fix {summaryErrors.length} validation error{summaryErrors.length === 1 ? "" : "s"} before submitting</div>
              <ul className="mt-1 list-disc list-inside sp-body-sm text-[#B4232F] space-y-0.5">
                {summaryErrors.map((msg) => <li key={msg}>{msg}</li>)}
              </ul>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelBase} htmlFor="receipt-date">Receipt Date <span className="text-[#B4232F]">*</span></label>
              <div className="relative">
                <input
                  id="receipt-date"
                  type="text"
                  inputMode="numeric"
                  placeholder="MM/DD/YYYY"
                  value={receiptDate}
                  onChange={(e) => { setReceiptDate(e.target.value); if (errors.receiptDate) { setErrors((p) => ({ ...p, receiptDate: undefined })); setSummaryErrors([]); } }}
                  aria-invalid={Boolean(errors.receiptDate)}
                  aria-describedby="receipt-date-error"
                  className={`${fieldBase} pr-10 border-[#B4232F]`}
                />
                <Icon name="calendar_today" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </div>
              {errors.receiptDate && (
                <p className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5" id="receipt-date-error">
                  <Icon name="error" size={15} /><span>{errors.receiptDate}</span>
                </p>
              )}
            </div>
            <div>
              <label className={labelBase} htmlFor="packing-slip">Packing Slip / Reference #</label>
              <input id="packing-slip" type="text" placeholder="e.g. PS-10492" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} className={`${fieldBase} border-[#BFCBFF]`} />
            </div>
          </div>
          <div>
            {lineHeader}
            <div className="border border-[#B4232F]/50 rounded-xl overflow-hidden bg-white">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F9FF] border-b border-[#DCE3F7] h-10 sp-label-sm text-[#5D6886] uppercase">
                    <th className="px-4 font-semibold">Line Item</th>
                    <th className="px-3 font-semibold text-right">Ordered</th>
                    <th className="px-3 font-semibold text-right">Remaining</th>
                    <th className="px-4 font-semibold text-right w-36">Qty to Receive</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE3F7]">
                  {lines.map((line) => (
                    <tr key={line.key} className="h-14">
                      <td className="px-4 sp-body-md text-[#151A32]">
                        {isManual ? (
                          <input aria-label="Line description" value={descriptions[line.key] || ""} onChange={(e) => setDescriptions((p) => ({ ...p, [line.key]: e.target.value }))} placeholder="Description of goods received" className="w-full h-9 px-2 rounded-lg border border-[#BFCBFF] sp-body-sm" />
                        ) : line.description}
                      </td>
                      <td className="px-3 sp-body-md text-[#5D6886] text-right tabular-nums">{line.quantityOrdered}</td>
                      <td className="px-3 sp-body-md text-[#151A32] text-right tabular-nums font-medium">{Math.max(0, line.quantityOrdered - line.quantityReceived)}</td>
                      <td className="px-4 text-right">{renderLineInput(line, "w-24 h-9 px-2.5 rounded-lg text-right sp-financial-md tabular-nums")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {errors.lines && (
              <p className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5">
                <Icon name="error" size={15} /><span>{errors.lines}</span>
              </p>
            )}
          </div>
          <div>
            <label className={labelBase} htmlFor="receipt-notes">Receiving Notes <span className="text-[#5D6886] font-normal">(Optional)</span></label>
            <textarea id="receipt-notes" rows={3} placeholder="Add warehouse location, condition notes, or carrier details..." value={notes} onChange={(e) => setNotes(e.target.value)} className={`${fieldBase} p-3 h-auto border-[#BFCBFF] resize-none`} />
          </div>
        </div>
        <ModalFooter onClose={onClose} submitting={submitting} onSubmit={() => void submit()} label="Submit Goods Receipt" />
      </ModalShell>
    );
  }

  /* ── Failure state (2f577225) ───────────────────────────────────── */
  if (phase === "failure" && variant === "modal") {
    return (
      <ModalShell order={order} vendorName={vendorName} phase="failure" onClose={onClose} onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
        <div className="p-6 overflow-y-auto space-y-5">
          <div className="bg-[#FDF1F2] text-[#B4232F] border border-[#B4232F]/20 rounded-lg p-4 flex items-start gap-3" role="alert">
            <Icon name="error" size={20} className="shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="sp-title-sm text-[#B4232F]">Failed to record goods receipt. Please try again.</p>
              <p className="sp-body-sm text-[#B4232F]/90 mt-0.5">{submitError} Your entered quantities and receipt details have been preserved.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelBase} htmlFor="receipt-date">Receipt Date</label>
              <input id="receipt-date" type="date" value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} className={`${fieldBase} border-[#BFCBFF]`} />
            </div>
            <div>
              <label className={labelBase} htmlFor="warehouse">Receiving Location</label>
              <select id="warehouse" value={dock} onChange={(e) => setDock(e.target.value)} className={`${fieldBase} border-[#BFCBFF] appearance-none`}>
                <option>HQ Warehouse — Dock B</option>
                <option>Austin Central Fulfillment (WH-02)</option>
                <option>Dallas North Hub (WH-01)</option>
                <option>Frankfurt Distribution Center — Dock 03</option>
              </select>
            </div>
            <div>
              <label className={labelBase} htmlFor="packing-slip">Delivery Note / Packing Slip #</label>
              <input id="packing-slip" type="text" placeholder="DN-2026-99410" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} className={`${fieldBase} border-[#BFCBFF]`} />
            </div>
            <div>
              <label className={labelBase} htmlFor="received-by">Received By</label>
              <input id="received-by" type="text" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} placeholder="Receiver name" className={`${fieldBase} border-[#BFCBFF]`} />
            </div>
          </div>
          <div>
            <div className="border border-[#DCE3F7] rounded-xl overflow-hidden bg-white">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F9FF] border-b border-[#DCE3F7] h-10">
                    <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Line Item</th>
                    <th className="px-3 sp-label-sm text-[#5D6886] uppercase text-right">Ordered</th>
                    <th className="px-3 sp-label-sm text-[#5D6886] uppercase text-right">Prev. Recv</th>
                    <th className="px-4 sp-label-sm text-[#5D6886] uppercase text-right">Receiving Now</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE3F7]">
                  {lines.map((line) => (
                    <tr key={line.key} className="h-14">
                      <td className="px-4 sp-body-md text-[#151A32] font-medium">{line.description}</td>
                      <td className="px-3 sp-body-md text-[#5D6886] text-right tabular-nums">{line.quantityOrdered}</td>
                      <td className="px-3 sp-body-md text-[#5D6886] text-right tabular-nums">{line.quantityReceived}</td>
                      <td className="px-4 text-right">{renderLineInput(line, "w-24 h-10 px-3 rounded-lg text-right sp-financial-md tabular-nums")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <label className={labelBase} htmlFor="receipt-notes">Receiving Notes</label>
            <textarea id="receipt-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${fieldBase} p-3 h-auto border-[#BFCBFF]`} />
          </div>
        </div>
        <div className="px-6 py-4 bg-[#F7F9FF] border-t border-[#DCE3F7] flex items-center justify-end gap-3">
          <button type="button" onClick={onClose} disabled={submitting} className="px-4 h-11 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:bg-[#F3F2FF]">Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={submitting} className="px-5 h-11 rounded-lg bg-[#315CF6] text-white sp-title-sm hover:bg-[#0040DB] inline-flex items-center gap-2 disabled:opacity-60">
            <Icon name="refresh" size={18} />Retry
          </button>
        </div>
      </ModalShell>
    );
  }

  /* ── Submitting state (6788ca90) ────────────────────────────────── */
  if (phase === "submitting" && variant === "modal") {
    return (
      <ModalShell order={order} vendorName={vendorName} phase="submitting" onClose={onClose} onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-3 gap-4">
            <div className="flex flex-col gap-1">
              <label className="sp-title-sm text-[#151A32]" htmlFor="receipt-date">Receipt Date</label>
              <input id="receipt-date" type="date" value={receiptDate} disabled className={`${fieldBase} bg-[#F7F9FF] border-[#DCE3F7] text-[#5D6886] cursor-not-allowed opacity-75`} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="sp-title-sm text-[#151A32]" htmlFor="packing-slip">Packing Slip #</label>
              <input id="packing-slip" type="text" value={deliveryNote} disabled className={`${fieldBase} bg-[#F7F9FF] border-[#DCE3F7] text-[#5D6886] cursor-not-allowed opacity-75`} />
            </div>
            <div className="flex flex-col gap-1">
              <label className="sp-title-sm text-[#151A32]" htmlFor="warehouse">Receiving Location</label>
              <select id="warehouse" value={dock} disabled className={`${fieldBase} bg-[#F7F9FF] border-[#DCE3F7] text-[#5D6886] cursor-not-allowed opacity-75`}>
                <option>{dock}</option>
              </select>
            </div>
          </div>
          <div className="border border-[#DCE3F7] rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase">
                  <th className="px-4">Line Item</th>
                  <th className="px-3 text-right">Remaining</th>
                  <th className="px-4 text-right w-36">Qty Receiving</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
                {lines.map((line) => {
                  const remaining = Math.max(0, line.quantityOrdered - line.quantityReceived);
                  return (
                    <tr key={line.key} className="h-12">
                      <td className="px-4 text-[#151A32] font-medium">{line.description}</td>
                      <td className="px-3 text-right tabular-nums text-[#5D6886]">{remaining}</td>
                      <td className="px-4 py-1.5 text-right">
                        <input aria-label={`Quantity receiving for ${line.description}`} type="number" value={quantities[line.key] ?? "0"} disabled className="w-24 h-9 px-2.5 text-right rounded-lg border border-[#DCE3F7] bg-[#F7F9FF] text-[#5D6886] tabular-nums sp-body-md cursor-not-allowed opacity-75" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-1">
            <label className="sp-title-sm text-[#151A32]" htmlFor="receiving-notes">Receiving Notes</label>
            <textarea id="receiving-notes" rows={2} value={notes} disabled className={`${fieldBase} p-3 h-auto bg-[#F7F9FF] border-[#DCE3F7] text-[#5D6886] cursor-not-allowed opacity-75 resize-none`} />
          </div>
        </div>
        <div className="px-6 py-4 bg-[#F7F9FF] border-t border-[#DCE3F7] flex items-center justify-end gap-3">
          <button type="button" disabled className="h-11 px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#5D6886] sp-label-md opacity-60 cursor-not-allowed">Cancel</button>
          <button type="button" aria-busy="true" disabled className="h-11 px-5 rounded-lg bg-[#315CF6] text-white sp-label-md flex items-center gap-2.5 opacity-90 cursor-wait">
            <Icon name="progress_activity" size={16} className="sp-spin" /><span>Recording Receipt...</span>
          </button>
        </div>
      </ModalShell>
    );
  }

  /* ── Default form (1c135444) ────────────────────────────────────── */
  const body = (
    <div className={variant === "modal" ? "p-6 space-y-6 overflow-y-auto" : "space-y-6"}>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={labelBase} htmlFor="receipt-date">Receipt Date</label>
          <input id="receipt-date" type="date" required value={receiptDate} onChange={(e) => { setReceiptDate(e.target.value); if (errors.receiptDate) { setErrors((p) => ({ ...p, receiptDate: undefined })); setSummaryErrors([]); } }} aria-invalid={Boolean(errors.receiptDate)} className={`${fieldBase} ${errors.receiptDate ? "border-[#B4232F]" : "border-[#BFCBFF]"}`} />
          {errors.receiptDate && <p role="alert" className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5"><Icon name="error" size={15} />{errors.receiptDate}</p>}
        </div>
        <div>
          <label className={labelBase} htmlFor="delivery-note">Delivery Note / Reference #</label>
          <input id="delivery-note" type="text" placeholder="e.g., DN-2025-8841" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} className={`${fieldBase} border-[#BFCBFF] placeholder:text-[#5D6886]`} />
        </div>
      </div>
      {unconfirmedNotice}
      {summaryErrors.length > 0 && (
        <div role="alert" className="p-3 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 sp-body-sm text-[#B4232F]">
          {summaryErrors.map((msg) => <p key={msg}>• {msg}</p>)}
        </div>
      )}
      <div>
        {lineHeader}
        <div className={`border rounded-xl overflow-hidden bg-white ${errors.lines ? "border-[#B4232F]" : "border-[#DCE3F7]"}`}>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F7F9FF] border-b border-[#DCE3F7] h-10">
                <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Item / SKU</th>
                <th className="px-3 sp-label-sm text-[#5D6886] uppercase text-right">Ordered</th>
                <th className="px-3 sp-label-sm text-[#5D6886] uppercase text-right">Prev. Recv</th>
                <th className="px-3 sp-label-sm text-[#5D6886] uppercase text-right">Remaining</th>
                <th className="px-4 sp-label-sm text-[#5D6886] uppercase text-right w-36">Quantity Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3F7]">
              {lines.map((line) => {
                const remaining = Math.max(0, line.quantityOrdered - line.quantityReceived);
                return (
                  <tr key={line.key} className="h-14 hover:bg-[#F7F9FF] transition-colors">
                    <td className="px-4 py-2">
                      {isManual ? (
                        <input aria-label="Line description" value={descriptions[line.key] || ""} onChange={(e) => setDescriptions((p) => ({ ...p, [line.key]: e.target.value }))} placeholder="Description of goods received" className="w-full h-9 px-2 rounded-lg border border-[#BFCBFF] sp-body-sm text-[#151A32]" />
                      ) : (
                        <>
                          <p className="sp-body-md text-[#151A32] font-medium">{line.description}</p>
                          <p className="sp-body-sm text-[#5D6886]">{line.sku || "No SKU"}</p>
                        </>
                      )}
                    </td>
                    <td className="px-3 sp-financial-md text-[#151A32] text-right tabular-nums">{line.quantityOrdered}</td>
                    <td className="px-3 sp-financial-md text-[#5D6886] text-right tabular-nums">{line.quantityReceived}</td>
                    <td className="px-3 sp-financial-md text-[#0040DB] text-right tabular-nums">{remaining}</td>
                    <td className="px-4 py-2 text-right">{renderLineInput(line, "w-28 h-11 px-3 text-right tabular-nums rounded-lg text-financial-md")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {errors.lines && <p role="alert" className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5"><Icon name="error" size={15} />{errors.lines}</p>}
      </div>
      <div>
        <label className={labelBase} htmlFor="receipt-notes">Notes <span className="text-[#5D6886] font-normal">(optional)</span></label>
        <textarea id="receipt-notes" rows={3} placeholder="Add any inspection notes, packaging condition, or carrier details..." value={notes} onChange={(e) => setNotes(e.target.value)} className={`${fieldBase} p-3 h-auto border-[#BFCBFF] placeholder:text-[#5D6886] resize-none`} />
      </div>
    </div>
  );

  if (variant === "page") {
    return body;
  }

  if (modalStyle === "hub") {
    const hubField = "w-full h-10 pl-9 pr-3 bg-white text-[#151A32] rounded-lg sp-body-md border border-[#DCE3F7] focus:outline-none focus:ring-2 focus:ring-[#315CF6]";
    const activeLines = lines.filter((line) => Math.max(0, line.quantityOrdered - line.quantityReceived) > 0);
    const totalUnits = lines.reduce((sum, line) => sum + Math.max(0, Number(quantities[line.key] || 0)), 0);
    const subtotal = lines.reduce((sum, line) => sum + Math.max(0, Number(quantities[line.key] || 0)) * line.unitPrice, 0);
    return (
      <div className="sp-overlay flex items-center justify-center p-4 overflow-y-auto" style={{ backgroundColor: "rgba(21,26,50,0.45)" }} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="grn-dialog-title" className="relative w-full max-w-[820px] bg-white rounded-2xl shadow-[0_22px_48px_rgba(16,21,45,0.18)] overflow-hidden flex flex-col my-auto border border-[#DCE3F7]">
          <div className="h-1.5 w-full bg-gradient-to-r from-[#315CF6] via-[#294BDC] to-[#315CF6]" />
          <div className="px-6 pt-5 pb-4 bg-white flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center shrink-0 border border-[#DCE3F7]"><Icon name="inventory_2" size={22} /></div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="sp-headline-sm text-[#151A32]" id="grn-dialog-title">Record Goods Receipt (GRN)</h2>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] text-[#0040DB] sp-label-sm"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />{order.po_number} • {vendorName}</span>
                </div>
                <span className="sp-body-sm text-[#5D6886] mt-0.5">Log inbound delivery quantities and verify condition against authorized purchase order lines</span>
              </div>
            </div>
            <button type="button" aria-label="Close dialog" onClick={onClose} className="w-9 h-9 rounded-lg flex items-center justify-center text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF] shrink-0"><Icon name="close" size={20} /></button>
          </div>
          <div className="px-6 py-2 space-y-4 overflow-y-auto max-h-[calc(88vh-140px)]">
            {unconfirmedNotice}
            {(submitError || summaryErrors.length > 0) && (
              <div role="alert" className="bg-[#FDF1F2] text-[#B4232F] border border-[#B4232F]/20 rounded-lg p-3.5 flex items-start gap-2.5">
                <Icon name="error" size={20} className="shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="sp-title-sm text-[#B4232F]">{submitError ? "Failed to record goods receipt. Please try again." : `Please fix ${summaryErrors.length} validation error${summaryErrors.length === 1 ? "" : "s"} before submitting`}</div>
                  {submitError ? <p className="sp-body-sm text-[#B4232F]/90 mt-0.5">{submitError} Your entered quantities and receipt details have been preserved.</p> : <ul className="mt-1 list-disc list-inside sp-body-sm text-[#B4232F] space-y-0.5">{summaryErrors.map((msg) => <li key={msg}>{msg}</li>)}</ul>}
                </div>
              </div>
            )}
            <div className="border border-[#DCE3F7] rounded-xl p-4 bg-[#F7F9FF]/30 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7] gap-3">
                <div className="flex flex-col">
                  <span className="sp-title-sm text-[#151A32] flex items-center gap-1.5"><Icon name="receipt_long" size={18} className="text-[#0040DB]" />GRN Manifest &amp; Delivery Metadata</span>
                  <span className="sp-body-sm text-[#5D6886]">Tenant-scoped record • Manual entry</span>
                </div>
                <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Tenant-scoped record</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3">
                <div className="flex flex-col gap-1">
                  <label className="sp-label-md text-[#151A32] flex items-center justify-between" htmlFor="delivery-note"><span>Delivery Note / Waybill #</span><span className="text-[#B4232F] sp-label-sm">Optional</span></label>
                  <div className="relative"><Icon name="receipt_long" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" /><input id="delivery-note" type="text" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} placeholder="DN-2026-8812-A" className={hubField} /></div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="sp-label-md text-[#151A32]" htmlFor="receipt-date">Receipt Date &amp; Time</label>
                  <div className="relative"><Icon name="calendar_today" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" /><input id="receipt-date" type="date" value={receiptDate} onChange={(e) => { setReceiptDate(e.target.value); if (errors.receiptDate) setErrors((p) => ({ ...p, receiptDate: undefined })); }} aria-invalid={Boolean(errors.receiptDate)} className={`${hubField} ${errors.receiptDate ? "border-[#B4232F]" : ""}`} /></div>
                  {errors.receiptDate && <p className="sp-body-sm text-[#B4232F] flex items-center gap-1.5"><Icon name="error" size={15} />{errors.receiptDate}</p>}
                </div>
                <div className="flex flex-col gap-1">
                  <label className="sp-label-md text-[#151A32]" htmlFor="warehouse">Receiving Warehouse / Dock</label>
                  <div className="relative"><Icon name="warehouse" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" /><select id="warehouse" value={dock} onChange={(e) => setDock(e.target.value)} className={`${hubField} pr-8 appearance-none`}><option>HQ Warehouse — Dock B</option><option>Frankfurt Distribution Center — Dock 03</option><option>Austin Central Fulfillment (WH-02)</option><option>Dallas North Hub (WH-01)</option></select><Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" /></div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="sp-label-md text-[#151A32]" htmlFor="received-by">Inspector / Received By</label>
                  <div className="relative"><Icon name="badge" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" /><input id="received-by" type="text" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} placeholder="Receiver name or badge" className={hubField} /></div>
                </div>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="sp-title-sm text-[#151A32] flex items-center gap-1.5"><Icon name="fact_check" size={18} className="text-[#0040DB]" />Line Items to Receive</span>
                <span className="sp-label-sm text-[#5D6886] tabular-nums">{lines.length} Committed PO Line{lines.length === 1 ? "" : "s"}</span>
              </div>
              <div className={`border rounded-xl overflow-hidden shadow-sm bg-white ${errors.lines ? "border-[#B4232F]" : "border-[#DCE3F7]"}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase"><th className="px-3 font-semibold">Item Description</th><th className="px-3 font-semibold text-right">Ordered Qty</th><th className="px-3 font-semibold text-right">Previously Received</th><th className="px-3 font-semibold text-center w-40">Qty in this Shipment</th><th className="px-3 font-semibold text-right">Unit Cost</th><th className="px-3 font-semibold text-right">Line Total</th></tr></thead>
                    <tbody className="divide-y divide-[#DCE3F7]">
                      {lines.map((line, index) => {
                        const remaining = Math.max(0, line.quantityOrdered - line.quantityReceived);
                        const completed = line.quantityOrdered > 0 && remaining === 0;
                        const qty = completed ? 0 : Math.max(0, Number(quantities[line.key] || 0));
                        return (
                          <tr key={line.key} className={completed ? "bg-[#F7F9FF]/40 text-[#5D6886]" : "hover:bg-[#F7F9FF]/40 transition-colors"}>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-col min-w-0">
                                <span className={`sp-title-sm text-[#151A32] ${completed ? "line-through opacity-75" : ""}`}>{String(index + 1).padStart(2, "0")} · {line.description}</span>
                                <span className="sp-body-sm text-[#5D6886]">SKU #{line.sku || "—"}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 sp-financial-md text-right tabular-nums text-[#151A32]">{line.quantityOrdered}</td>
                            <td className="px-3 py-2.5 sp-financial-md text-right tabular-nums text-[#5D6886]">{line.quantityReceived}</td>
                            <td className="px-3 py-2.5 text-center">
                              {completed ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ECEEF4] text-[#5D6886] sp-label-sm"><Icon name="lock" size={13} />0 (Completed)</span>
                              ) : (
                                <div className="inline-flex items-center justify-center rounded-lg border border-[#DCE3F7] bg-white shadow-sm overflow-hidden h-8 px-1">
                                  <input aria-label={`Quantity received for ${line.description}`} type="number" min={0} max={remaining} step="any" value={quantities[line.key] ?? ""} onChange={(e) => setQty(line.key, e.target.value)} className="w-12 h-full text-center sp-title-sm text-[#0040DB] bg-transparent focus:outline-none tabular-nums" />
                                  <span className="sp-label-sm text-[#5D6886] pr-1.5">/ {remaining}</span>
                                </div>
                              )}
                            </td>
                            <td className={`px-3 py-2.5 text-right tabular-nums sp-body-md ${completed ? "text-[#5D6886]" : "text-[#151A32]"}`}>{money(line.unitPrice, order.currency)}</td>
                            <td className={`px-3 py-2.5 text-right tabular-nums sp-financial-md ${completed ? "text-[#5D6886]" : "text-[#151A32]"}`}>{money(qty * line.unitPrice, order.currency)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#F7F9FF]/60 border-t border-[#DCE3F7] sp-title-sm text-[#151A32]">
                        <td className="px-3 py-2" colSpan={3}>Shipment Total ({activeLines.length} Active Line{activeLines.length === 1 ? "" : "s"} Fulfilling)</td>
                        <td className="px-3 py-2 text-center text-[#0040DB] font-bold tabular-nums">{totalUnits} Units</td>
                        <td className="px-3 py-2 text-right text-[#5D6886]">Subtotal:</td>
                        <td className="px-3 py-2 text-right sp-financial-md text-[#0040DB] tabular-nums">{money(subtotal, order.currency)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
              {errors.lines && <p className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5"><Icon name="error" size={15} />{errors.lines}</p>}
            </div>
            <div className="border border-[#DCE3F7] rounded-xl p-4 bg-white space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center shrink-0"><Icon name="verified" size={18} /></div>
                  <div className="flex flex-col">
                    <span className="sp-title-sm text-[#151A32]">Quality Inspection &amp; Discrepancy Status</span>
                    <span className="sp-body-sm text-[#5D6886]">Flag partial delivery variances, packaging defects, or quarantine holds</span>
                  </div>
                </div>
                <label className="relative inline-flex items-center gap-2 cursor-not-allowed opacity-70" title="Discrepancy flags are not exposed by the goods-receipt API; record details in the inspection notes.">
                  <input id="discrepancy-toggle" type="checkbox" disabled className="sr-only" aria-label="Discrepancy Detected (not supported by the current goods-receipt API)" />
                  <span className="sp-label-md text-[#5D6886]">Discrepancy Detected</span>
                  <span className="w-10 h-6 bg-[#ECEEF4] rounded-full p-0.5 border border-[#DCE3F7] transition-colors flex items-center"><span className="w-5 h-5 rounded-full bg-white shadow-sm" /></span>
                </label>
              </div>
              <div className="pt-1 border-t border-[#DCE3F7]">
                <textarea id="receipt-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional inspection remarks, packaging condition notes, or variance reasoning for AP audit trail..." className="w-full p-2.5 bg-[#F7F9FF]/40 text-[#151A32] placeholder:text-[#5D6886] sp-body-sm border border-[#DCE3F7] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#315CF6]" />
                <p className="mt-1 sp-body-sm text-[#5D6886]">Discrepancy flags are not part of the approved goods-receipt contract; inspection notes are stored on the receipt.</p>
              </div>
            </div>
          </div>
          <div className="px-6 py-4 bg-white flex items-center justify-between gap-4 shadow-[0_-4px_12px_rgba(16,21,45,0.04)]">
            <button type="button" onClick={onClose} disabled={submitting} className="h-11 px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F7F9FF] sp-title-sm flex items-center gap-1.5">Cancel</button>
            {unconfirmed ? (
              <OutcomeActions outcome={unconfirmed} onReconcile={() => void reconcile()} onRetry={() => void submit()} submitting={submitting} />
            ) : (
              <button type="button" onClick={() => void submit()} disabled={submitting} className="h-11 px-5 rounded-lg bg-[#315CF6] text-white hover:bg-[#0040DB] sp-title-sm shadow-md flex items-center gap-2 disabled:opacity-60">{submitting ? <><Icon name="progress_activity" size={18} className="sp-spin" /><span>Posting…</span></> : <><Icon name="check_circle" size={18} /><span>Post Goods Receipt</span></>}</button>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <ModalShell order={order} vendorName={vendorName} phase="form" onClose={onClose} onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
      {body}
      <ModalFooter
        onClose={onClose}
        submitting={submitting}
        onSubmit={() => void submit()}
        label="Submit Goods Receipt"
        unconfirmed={unconfirmed}
        onReconcile={() => void reconcile()}
      />
    </ModalShell>
  );
}

function UnconfirmedNotice({ outcome }: { outcome: UnconfirmedOutcome }) {
  return (
    <div role="status" aria-live="polite" className="rounded-lg border border-[#8A5A00]/30 bg-[#FFF6E0] p-3.5 flex items-start gap-2.5">
      <Icon name="help" size={20} className="text-[#8A5A00] shrink-0 mt-0.5" />
      <div className="flex-1 space-y-1">
        <p className="sp-title-sm text-[#8A5A00]">We could not confirm whether this receipt was saved</p>
        <p className="sp-body-sm text-[#3E4863]">
          Nothing has been re-sent. Receipt reference <span className="font-semibold tabular-nums">{outcome.reference}</span> will be checked against this purchase order before any retry.
        </p>
        {outcome.check === "checking" && <p className="sp-body-sm text-[#5D6886]">Checking the purchase order for this receipt…</p>}
        {outcome.check === "absent" && (
          <p className="sp-body-sm text-[#5D6886]">No receipt with this reference is stored yet. Retrying reuses the same attempt reference, so the same receipt cannot be recorded twice.</p>
        )}
        {outcome.check === "unavailable" && (
          <p className="sp-body-sm text-[#5D6886]">The purchase order could not be read to confirm the outcome. Keep this attempt unresolved and check again once the connection returns.</p>
        )}
      </div>
    </div>
  );
}

function OutcomeActions({ outcome, onReconcile, onRetry, submitting }: { outcome: UnconfirmedOutcome; onReconcile: () => void; onRetry: () => void; submitting: boolean }) {
  const busy = outcome.check === "checking" || submitting;
  return (
    <div className="flex items-center gap-3">
      {outcome.check === "absent" && (
        <button type="button" onClick={onRetry} disabled={busy} className="h-11 px-4 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F7F9FF] sp-title-sm disabled:opacity-60">Record again (same reference)</button>
      )}
      <button type="button" onClick={onReconcile} disabled={busy} aria-busy={outcome.check === "checking"} className="h-11 px-5 rounded-lg bg-[#315CF6] text-white hover:bg-[#0040DB] sp-title-sm shadow-md flex items-center gap-2 disabled:opacity-60">
        {outcome.check === "checking" ? <><Icon name="progress_activity" size={18} className="sp-spin" /><span>Checking…</span></> : <><Icon name="refresh" size={18} /><span>{outcome.check === "idle" ? "Check receipt status" : "Check again"}</span></>}
      </button>
    </div>
  );
}

function ModalShell({
  order,
  vendorName,
  phase,
  onClose,
  onMouseDown,
  children,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  phase: "form" | "validation" | "submitting" | "failure";
  onClose: () => void;
  onMouseDown: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  const wide = phase === "form";
  return (
    <div className={`sp-overlay flex items-center justify-center p-6 overflow-y-auto${phase === "validation" ? " sp-overlay-validation" : ""}`} style={{ backgroundColor: phase === "form" || phase === "failure" ? "rgba(21,26,50,0.50)" : "rgba(21,26,50,0.45)" }} role="presentation" onMouseDown={onMouseDown}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className={`w-full bg-white border border-[#DCE3F7] overflow-hidden flex flex-col max-h-[921px] ${wide ? "max-w-3xl rounded-xl shadow-2xl" : phase === "validation" ? "max-w-2xl rounded-2xl shadow-2xl" : "max-w-2xl rounded-xl shadow-2xl"}`}
      >
        {wide ? (
          <div className="px-6 py-5 border-b border-[#DCE3F7] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#DDE1FF] flex items-center justify-center text-[#0040DB]">
                <Icon name="inventory_2" size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="sp-headline-sm text-[#151A32]" id="modal-title">Record Goods Receipt</h2>
                  <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-[#F3F2FF] text-[#0040DB] sp-label-sm border border-[#DCE3F7]">{order.po_number}</span>
                </div>
                <p className="sp-body-sm text-[#5D6886] mt-0.5">{vendorName} • HQ Warehouse — Dock B</p>
              </div>
            </div>
            <button type="button" aria-label="Close modal" onClick={onClose} className="w-11 h-11 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32]">
              <Icon name="close" size={22} />
            </button>
          </div>
        ) : (
          <div className={`px-6 py-5 border-b border-[#DCE3F7] flex justify-between shrink-0 ${phase === "submitting" ? "items-center" : "items-start"}`}>
            <div className={phase === "submitting" ? "flex flex-col gap-0.5" : ""}>
              <h2 className="sp-headline-sm text-[#151A32]" id="modal-title">Record Goods Receipt</h2>
              <p className="sp-body-sm text-[#5D6886] mt-0.5">{order.po_number} • {vendorName}</p>
            </div>
            <button
              type="button"
              aria-label="Close modal"
              onClick={onClose}
              disabled={phase === "submitting"}
              className={`w-11 h-11 -mr-2 -mt-2 rounded-lg flex items-center justify-center text-[#5D6886] ${phase === "submitting" ? "opacity-50 cursor-not-allowed" : "hover:bg-[#F3F2FF] hover:text-[#151A32]"}`}
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function ModalFooter({
  onClose,
  submitting,
  onSubmit,
  label,
  unconfirmed,
  onReconcile,
}: {
  onClose: () => void;
  submitting: boolean;
  onSubmit: () => void;
  label: string;
  unconfirmed?: UnconfirmedOutcome | null;
  onReconcile?: () => void;
}) {
  return (
    <div className="px-6 py-4 bg-[#F7F9FF] border-t border-[#DCE3F7] flex items-center justify-end gap-3 shrink-0">
      <button type="button" onClick={onClose} disabled={submitting} className="min-h-[44px] px-5 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF] hover:border-[#BFCBFF] disabled:opacity-60">Cancel</button>
      {unconfirmed && onReconcile ? (
        <OutcomeActions outcome={unconfirmed} onReconcile={onReconcile} onRetry={onSubmit} submitting={submitting} />
      ) : (
        <button type="button" onClick={onSubmit} disabled={submitting} className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] text-white sp-label-md hover:bg-[#0040DB] disabled:opacity-60 inline-flex items-center gap-2">
          {submitting ? <><Icon name="progress_activity" size={18} className="sp-spin" />Submitting…</> : label}
        </button>
      )}
    </div>
  );
}

/* Local icon wrapper keeps this file independent of ui.tsx's Icon size default. */
function Icon({ name, size = 20, className = "", fill = false }: { name: string; size?: number; className?: string; fill?: boolean }) {
  return <span aria-hidden="true" className={`sp-i ${className}`} style={{ fontSize: size, fontVariationSettings: fill ? "'FILL' 1" : "'FILL' 0" }}>{name}</span>;
}
