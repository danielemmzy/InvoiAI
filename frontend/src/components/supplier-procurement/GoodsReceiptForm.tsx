"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { GoodsReceiptCreateInput, GoodsReceiptLineInput, GoodsReceiptRecord, MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail, PurchaseOrderLine } from "@/api/purchase-orders";
import { useCreateGoodsReceipt } from "@/hooks/useApprovalsInsightsPO";
import { errorDetail, errorStatus, money, fmtDate } from "./ui";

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
  const receivedByLine = new Map<string, number>();
  receipts?.forEach((receipt) => {
    receipt.lines?.forEach((line) => {
      const qty = Number(line.quantity_received || 0);
      if (line.purchase_order_line_id) {
        receivedByLine.set(line.purchase_order_line_id, (receivedByLine.get(line.purchase_order_line_id) ?? 0) + qty);
      }
    });
  });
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

function nowLocal() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16);
}

export function GoodsReceiptForm({
  order,
  vendorName,
  receipts,
  variant = "modal",
  initialFailure = false,
  initialSubmitting = false,
  initialValidation = false,
  onClose,
  onSuccess,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  receipts?: MatchingReceipt[];
  variant?: "modal" | "page";
  initialFailure?: boolean;
  initialSubmitting?: boolean;
  initialValidation?: boolean;
  onClose: () => void;
  onSuccess: (receipt: GoodsReceiptRecord, grnNumber: string) => void;
}) {
  const lines = useMemo(() => buildReceiptLines(order, receipts), [order, receipts]);
  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    lines.forEach((l) => {
      const remaining = l.quantityOrdered > 0 ? Math.max(0, l.quantityOrdered - l.quantityReceived) : 0;
      init[l.key] = initialValidation ? "0" : String(remaining || 0);
    });
    return init;
  });
  const [descriptions, setDescriptions] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.key, l.description])));
  const [receiptDate, setReceiptDate] = useState(initialValidation ? "" : nowLocal());
  const [deliveryNote, setDeliveryNote] = useState("");
  const [dock, setDock] = useState("HQ Warehouse — Dock B");
  const [receivedBy, setReceivedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<{ receiptDate?: string; lines?: string; deliveryNote?: string }>(
    initialValidation ? { receiptDate: "Receipt date is required", lines: "Quantity received must be greater than 0 for at least one line item" } : {},
  );
  const [submitError, setSubmitError] = useState<string | null>(initialFailure ? "Your entered quantities and receipt details have been preserved. Retry when the service is available." : null);
  const [forcedSubmitting, setForcedSubmitting] = useState(initialSubmitting);
  const [summaryErrors, setSummaryErrors] = useState<string[]>(() => initialValidation ? ["Receipt date is required", "Quantity received must be greater than 0 for at least one line item"] : []);
  const externalId = useRef("");
  useEffect(() => {
    if (!externalId.current) externalId.current = `grn-${order.id}-${crypto.randomUUID()}`;
  }, [order.id]);
  const createReceipt = useCreateGoodsReceipt(order.id);
  const submitting = forcedSubmitting || createReceipt.isPending;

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
      const chosen = new Date(receiptDate);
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
    setSubmitError(null);
    setForcedSubmitting(false);
    const result = validate();
    if (!result.ok) {
      setErrors(result.fieldErrors);
      setSummaryErrors(result.summary);
      return;
    }
    setErrors({});
    setSummaryErrors([]);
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
    const grnNumber = `GRN-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
    const body: GoodsReceiptCreateInput = {
      purchase_order_id: order.id,
      vendor_id: order.vendor_id,
      receipt_number: grnNumber,
      received_at: new Date(receiptDate).toISOString(),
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
      const detail = errorDetail(err, "Failed to record goods receipt. Please try again. Your entered quantities and receipt details have been preserved.");
      if (errorStatus(err) === 403) {
        setSubmitError("You do not have permission to record a goods receipt for this workspace.");
      } else {
        setSubmitError(`${detail} Your entered quantities and receipt details have been preserved.`);
      }
    }
  }

  const body = (
    <div className={variant === "modal" ? "p-6 space-y-5 overflow-y-auto max-h-[calc(88vh-140px)]" : "space-y-6"}>
      {summaryErrors.length > 0 && (
        <div role="alert" className="p-4 rounded-xl bg-[#FDF1F2] border border-[#B4232F]/25 space-y-1">
          <div className="flex items-center gap-2 sp-title-sm text-[#B4232F]">
            <Icon name="error" size={18} />
            <span>Please fix {summaryErrors.length} validation error{summaryErrors.length === 1 ? "" : "s"} before submitting</span>
          </div>
          {summaryErrors.map((msg) => <p key={msg} className="sp-body-sm text-[#B4232F] pl-7">• {msg}</p>)}
        </div>
      )}
      {submitError && (
        <div role="alert" className="p-4 rounded-xl bg-[#FDF1F2] border border-[#B4232F]/25 flex items-start gap-2">
          <Icon name="error" size={18} className="text-[#B4232F] mt-0.5" />
          <div>
            <p className="sp-title-sm text-[#B4232F]">Failed to record goods receipt. Please try again.</p>
            <p className="sp-body-sm text-[#B4232F] mt-0.5">{submitError}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="sp-label-md text-[#151A32] block mb-1" htmlFor="grn-receipt-date">Receipt Date <span className="text-[#B4232F]">*</span></label>
          <div className="relative">
            <Icon name="calendar_today" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
            <input id="grn-receipt-date" type="datetime-local" value={receiptDate} onChange={(e) => { setReceiptDate(e.target.value); if (errors.receiptDate) setErrors((p) => ({ ...p, receiptDate: undefined })); }} aria-invalid={Boolean(errors.receiptDate)} className={`w-full h-10 pl-9 pr-3 rounded-lg bg-white sp-body-sm border ${errors.receiptDate ? "border-[#B4232F]" : "border-[#DCE3F7]"} focus:border-[#315CF6]`} />
          </div>
          {errors.receiptDate && <p role="alert" className="sp-label-sm text-[#B4232F] mt-1">{errors.receiptDate}</p>}
        </div>
        <div>
          <label className="sp-label-md text-[#151A32] block mb-1" htmlFor="grn-delivery-note">Delivery Note / Reference #</label>
          <div className="relative">
            <Icon name="receipt_long" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
            <input id="grn-delivery-note" type="text" placeholder="DN-2026-99410" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} className="w-full h-10 pl-9 pr-3 rounded-lg bg-white sp-body-sm border border-[#DCE3F7] focus:border-[#315CF6]" />
          </div>
        </div>
        <div>
          <label className="sp-label-md text-[#151A32] block mb-1" htmlFor="grn-dock">Receiving Location</label>
          <div className="relative">
            <Icon name="warehouse" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
            <select id="grn-dock" value={dock} onChange={(e) => setDock(e.target.value)} className="w-full h-10 pl-9 pr-8 rounded-lg bg-white sp-body-sm border border-[#DCE3F7] appearance-none focus:border-[#315CF6]">
              <option>HQ Warehouse — Dock B</option>
              <option>Frankfurt Distribution Center — Dock 03</option>
              <option>Austin Central Fulfillment (WH-02)</option>
              <option>Dallas North Hub (WH-01)</option>
            </select>
            <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
          </div>
        </div>
        <div>
          <label className="sp-label-md text-[#151A32] block mb-1" htmlFor="grn-received-by">Received By</label>
          <div className="relative">
            <Icon name="badge" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
            <input id="grn-received-by" type="text" placeholder="Receiver name or badge" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} className="w-full h-10 pl-9 pr-3 rounded-lg bg-white sp-body-sm border border-[#DCE3F7] focus:border-[#315CF6]" />
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="sp-title-sm text-[#151A32] flex items-center gap-1.5"><Icon name="fact_check" size={18} className="text-[#315CF6]" />Line Items to Receive</h3>
            <p className="sp-body-sm text-[#5D6886] mt-0.5">Enter quantities received in this shipment</p>
          </div>
          <span className="sp-label-sm text-[#5D6886]">{lines.length} PO line{lines.length === 1 ? "" : "s"}</span>
        </div>
        <div className={`border rounded-xl overflow-hidden bg-white ${errors.lines ? "border-[#B4232F]" : "border-[#DCE3F7]"}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F3F2FF] h-10 border-b border-[#DCE3F7] sp-label-sm uppercase text-[#5D6886]">
                  <th className="px-4 py-2 font-semibold">Item / SKU</th>
                  <th className="px-3 py-2 text-right font-semibold">Ordered</th>
                  <th className="px-3 py-2 text-right font-semibold">Prev. Recv</th>
                  <th className="px-3 py-2 text-right font-semibold">Remaining</th>
                  <th className="px-4 py-2 text-center font-semibold w-36">Quantity Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                {lines.map((line) => {
                  const remaining = line.quantityOrdered > 0 ? Math.max(0, line.quantityOrdered - line.quantityReceived) : 0;
                  const done = line.quantityOrdered > 0 && remaining <= 0;
                  return (
                    <tr key={line.key} className={done ? "bg-[#F3F2FF]/40 text-[#5D6886]" : ""}>
                      <td className="px-4 py-3">
                        {isManual ? (
                          <input aria-label="Line description" value={descriptions[line.key] || ""} onChange={(e) => setDescriptions((p) => ({ ...p, [line.key]: e.target.value }))} placeholder="Description of goods received" className="w-full h-9 px-2 rounded-lg border border-[#DCE3F7] sp-body-sm text-[#151A32]" />
                        ) : (
                          <>
                            <div className="sp-title-sm text-[#151A32]">{line.description}</div>
                            <div className="sp-body-sm text-[#5D6886]">{line.sku || "No SKU"} · {money(line.unitPrice, order.currency)}</div>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{line.quantityOrdered || "—"}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-[#5D6886]">{line.quantityReceived}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{line.quantityOrdered > 0 ? remaining : "—"}</td>
                      <td className="px-4 py-3 text-center">
                        {done ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm"><Icon name="lock" size={13} />0 (Completed)</span>
                        ) : (
                          <input aria-label={`Quantity received for ${line.description}`} type="number" min={0} max={line.quantityOrdered > 0 ? remaining : undefined} step="any" value={quantities[line.key] ?? ""} onChange={(e) => { setQuantities((p) => ({ ...p, [line.key]: e.target.value })); if (errors.lines) setErrors((p) => ({ ...p, lines: undefined })); }} className="w-24 h-9 px-2 text-center rounded-lg border border-[#DCE3F7] bg-white sp-title-sm tabular-nums focus:border-[#315CF6]" />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        {errors.lines && <p role="alert" className="sp-label-sm text-[#B4232F] mt-1.5 flex items-center gap-1"><Icon name="error" size={14} />{errors.lines}</p>}
      </div>

      <div>
        <label htmlFor="grn-notes" className="sp-label-md text-[#151A32] block mb-1">Receiving Notes (Optional)</label>
        <textarea id="grn-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Condition on arrival, seal integrity, partial shipment comments…" className="w-full px-3 py-2 rounded-lg bg-white sp-body-sm border border-[#DCE3F7] focus:border-[#315CF6] resize-none" />
      </div>
    </div>
  );

  if (variant === "page") {
    return body;
  }

  return (
    <div className="sp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="grn-dialog-title" className="sp-modal" style={{ maxWidth: 820 }}>
        <div className="h-1.5 w-full bg-gradient-to-r from-[#315CF6] via-[#7A8CFF] to-[#315CF6]" />
        <div className="px-6 pt-4 pb-3 bg-white flex items-start justify-between gap-4 border-b border-[#DCE3F7]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center shrink-0 border border-[#DCE3F7]"><Icon name="inventory_2" size={22} /></div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="grn-dialog-title" className="sp-headline-sm text-[#151A32]">Record Goods Receipt</h2>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] text-[#0040DB] sp-label-sm"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />{order.po_number} • {vendorName}</span>
              </div>
              <p className="sp-body-sm text-[#5D6886] mt-0.5">PO total {money(Number(order.amount), order.currency)} · Issued {fmtDate(order.issued_date)}</p>
            </div>
          </div>
          <button type="button" aria-label="Close dialog" disabled={submitting} onClick={onClose} className="w-9 h-9 rounded-lg flex items-center justify-center text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF] shrink-0"><Icon name="close" size={20} /></button>
        </div>
        {body}
        <div className="px-6 py-4 border-t border-[#DCE3F7] bg-[#F3F2FF]/50 flex items-center justify-between gap-3">
          <span className="sp-body-sm text-[#5D6886]">Recording against {order.po_number}</span>
          <div className="flex items-center gap-2">
            <button type="button" disabled={submitting} onClick={onClose} className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]">Cancel</button>
            <button type="button" disabled={submitting} onClick={() => void submit()} className="min-h-[44px] px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-label-md flex items-center gap-2 disabled:opacity-60">
              {submitting ? <><Icon name="progress_activity" size={18} className="sp-spin" />Submitting…</> : <><Icon name="check" size={18} />Submit Goods Receipt</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* Local icon wrapper keeps this file independent of ui.tsx's Icon size default. */
function Icon({ name, size = 20, className = "", fill = false }: { name: string; size?: number; className?: string; fill?: boolean }) {
  return <span aria-hidden="true" className={`sp-i ${className}`} style={{ fontSize: size, fontVariationSettings: fill ? "'FILL' 1" : "'FILL' 0" }}>{name}</span>;
}
