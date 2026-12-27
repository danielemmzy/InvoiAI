"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apApi } from "@/api/ap";
import type { GoodsReceiptCreateInput, GoodsReceiptLineInput, GoodsReceiptRecord, MatchingReceipt } from "@/api/ap";
import type { PurchaseOrderDetail, PurchaseOrderLine } from "@/api/purchase-orders";
import { useCreateGoodsReceipt } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import {
  classifyReceiptSubmissionError,
  evaluateReceiptReplay,
  newReceiptReference,
  receivedByPoLine,
  reconcileReceiptAttempt,
  type ReceiptReplayDecision,
} from "@/lib/goodsReceipts";
import { clearReceiptAttempt, recordReceiptAttempt, type PendingReceiptAttempt } from "@/lib/receiptAttemptStore";
import { errorDetail, errorStatus, moneyIn } from "./ui";
import { BOARD_INPUT, BoardField } from "./BoardKit";

export type ReceiptOutcomeCheck = "idle" | "checking" | "absent" | "unavailable";

/**
 * Honest copy for a purchase order that must not accept another receipt yet.
 * There is no retry wording here on purpose: the only way forward is an
 * authoritative read, so the surface never offers a second mutation.
 */
const RECORD_BLOCKED_COPY: Record<string, string> = {
  unresolved: "An earlier receipt attempt for this purchase order has no confirmed outcome yet, so nothing more is submitted. Checking the receipt register is the only next step.",
  "no-identity": "This purchase order carries a receipt attempt without a usable identity, so no further receipt is submitted from here.",
  conflict: "A different receipt attempt is already unresolved for this purchase order, so a second identity cannot be submitted.",
};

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

/** The quantities this form opens with when nothing has been attempted. */
function defaultQuantities(lines: ReceiptLineDraft[]): Record<string, string> {
  const init: Record<string, string> = {};
  for (const line of lines) {
    const remaining = line.quantityOrdered > 0 ? Math.max(0, line.quantityOrdered - line.quantityReceived) : 0;
    init[line.key] = String(remaining || 0);
  }
  return init;
}

/**
 * Map a stored attempt's request lines back onto this form's rows.
 *
 * An unresolved attempt keeps its identity; replaying it with edited quantities
 * would send a different body under the same idempotency key, which is precisely
 * what the workspace is entitled to reject. So the stored quantities win.
 */
function resumedQuantities(
  attempt: PendingReceiptAttempt | null | undefined,
  lines: ReceiptLineDraft[],
): Record<string, string> {
  if (!attempt) return {};
  const stored = Array.isArray(attempt.request?.lines) ? attempt.request.lines as GoodsReceiptLineInput[] : [];
  const out: Record<string, string> = {};
  lines.forEach((line, index) => {
    const match = stored.find((s) => (s.purchase_order_line_id ?? null) === line.purchaseOrderLineId)
      ?? stored[index];
    const qty = Number(match?.quantity_received);
    if (Number.isFinite(qty) && qty >= 0) out[line.key] = String(qty);
  });
  return out;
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

/**
 * Record goods receipt — approved Batch 1 frame, page 39.
 *
 * Field order, labels and actions follow the approved design. Anything the
 * design does not show but the contract supports (receipt date, delivery note,
 * receiving location, receiver, notes) stays available under one disclosure so
 * no existing capability is removed to match a layout.
 */
export function GoodsReceiptForm({
  order,
  vendorName,
  receipts,
  variant = "modal",
  resumeAttempt,
  onClose,
  onSuccess,
}: {
  order: PurchaseOrderDetail;
  vendorName: string;
  receipts?: MatchingReceipt[];
  /**
   * A still-unresolved attempt for this workspace and purchase order. It supplies
   * the identity *and* the payload, so recording again is a byte-identical replay
   * under the workspace's own key instead of a second, competing attempt.
   */
  resumeAttempt?: PendingReceiptAttempt | null;
  variant?: "modal" | "page" | "board";
  /** Kept for callers that previously chose a modal density; the approved design has one. */
  modalStyle?: "detail" | "hub";
  onClose: () => void;
  onSuccess: (receipt: GoodsReceiptRecord, grnNumber: string) => void;
}) {
  const lines = useMemo(() => buildReceiptLines(order, receipts), [order, receipts]);
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id);
  // A resumed attempt supplies its own quantities, so the replay carries the same
  // payload that may already have reached the workspace.
  const [quantities, setQuantities] = useState<Record<string, string>>(() => ({
    ...defaultQuantities(lines),
    ...resumedQuantities(resumeAttempt, lines),
  }));
  const [descriptions, setDescriptions] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.key, l.description])));
  // Accepted and rejected quantities are separate from the quantity received: an
  // empty value means "accept the whole line", never a silent 100% acceptance of a
  // different number than the operator sees.
  const [acceptedRaw, setAcceptedRaw] = useState<Record<string, string>>({});
  const [rejectedRaw, setRejectedRaw] = useState<Record<string, string>>({});
  // A resumed attempt keeps its own received_at: the date is part of the financial
  // effect, so a replay must not quietly move the receipt into another period.
  const [receiptDate, setReceiptDate] = useState(() => {
    const stored = String((resumeAttempt?.request as { received_at?: unknown } | undefined)?.received_at ?? "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(stored) ? stored : todayInput();
  });
  const [deliveryNote, setDeliveryNote] = useState("");
  const [dock, setDock] = useState("HQ Warehouse — Dock B");
  const [receivedBy, setReceivedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [errors, setErrors] = useState<{ receiptDate?: string; lines?: string }>({});
  const [summaryErrors, setSummaryErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // A stored attempt is unresolved until the workspace says otherwise, so a reopened
  // form starts from the remembered attempt instead of pretending nothing happened.
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedOutcome | null>(() => (
    resumeAttempt ? { reference: resumeAttempt.reference, check: "idle" } : null
  ));
  const inFlight = useRef(false);
  // The exact attempt that was dispatched, kept in memory for this session.
  // Reconciliation reads this immutable snapshot — never the live form state, which the
  // operator can keep editing while the outcome is unresolved.
  const dispatchedAttempt = useRef<PendingReceiptAttempt | null>(null);
  // The workspace the in-flight request belongs to. A late answer is only ever
  // applied to the workspace that dispatched it.
  const dispatchWorkspace = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const externalId = useRef(resumeAttempt?.externalId ?? "");
  // One identity per attempt: the receipt reference the workspace will store and
  // the idempotency key that makes a replay safe. Both survive a retry, a reload
  // and a reopened form, so a lost answer can be reconciled instead of guessed.
  const attemptRef = useRef(resumeAttempt?.reference ?? "");
  // The reference shown on the board is fixed for this form instance, so the
  // field never reads a ref while rendering.
  const [receiptRef] = useState(() => resumeAttempt?.reference || newReceiptReference());
  useEffect(() => {
    if (!attemptRef.current) attemptRef.current = receiptRef;
    if (!externalId.current) {
      externalId.current = resumeAttempt?.externalId
        || `grn-${order.id}-${attemptRef.current.slice(-8)}`;
    }
  }, [externalId, order.id, resumeAttempt?.externalId]);

  const createReceipt = useCreateGoodsReceipt();
  const submitting = createReceipt.isPending;
  const phase: "form" | "validation" | "submitting" | "failure" = submitError ? "failure" : submitting ? "submitting" : summaryErrors.length ? "validation" : "form";
  // Computed on every render so the offered action always matches the stored attempt.
  const submission = submissionGate();

  /**
   * The immutable submission this surface must reconcile against: the remembered
   * attempt (from storage, or the snapshot taken when this session dispatched it).
   * Never `buildBody()`/`draftLines()` — those describe the form's *current* state, and
   * an operator editing quantities while an attempt is unresolved would otherwise let
   * a different receipt satisfy this attempt's check.
   */
  function authoritativeAttempt(): PendingReceiptAttempt | null {
    return resumeAttempt ?? dispatchedAttempt.current;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !submitting) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  const isManual = lines.length === 1 && !lines[0].purchaseOrderLineId && lines[0].quantityOrdered === 0;

  const acceptedOf = (key: string, received: number) => {
    const raw = acceptedRaw[key];
    if (raw === undefined || raw === "") return received;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  };
  const rejectedOf = (key: string) => {
    const raw = rejectedRaw[key];
    if (raw === undefined || raw === "") return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  };

  function validate(): { ok: boolean; fieldErrors: typeof errors; summary: string[] } {
    const fieldErrors: typeof errors = {};
    const summary: string[] = [];
    if (!receiptDate.trim()) {
      fieldErrors.receiptDate = "Receipt date is required";
      summary.push("Receipt date is required");
    } else if (Number.isNaN(new Date(`${receiptDate}T12:00:00`).getTime())) {
      fieldErrors.receiptDate = "Receipt date is required";
      summary.push("Receipt date is required");
    }
    let anyQty = false;
    let lineError: string | null = null;
    for (const line of lines) {
      const raw = quantities[line.key] ?? "";
      const qty = Number(raw);
      if (raw !== "" && (!Number.isFinite(qty) || qty < 0)) { lineError = "Quantity received must be zero or greater"; break; }
      if (qty > 0) {
        anyQty = true;
        if (line.quantityOrdered > 0 && line.quantityReceived + qty > line.quantityOrdered) {
          lineError = `${line.description}: cannot exceed the remaining ${Math.max(0, line.quantityOrdered - line.quantityReceived)} units`;
          break;
        }
        const acc = acceptedOf(line.key, qty);
        const rej = rejectedOf(line.key);
        if (!Number.isFinite(acc) || !Number.isFinite(rej) || acc < 0 || rej < 0) {
          lineError = "Accepted and rejected quantities must be zero or greater";
          break;
        }
        if (Math.abs(acc + rej - qty) > 1e-9) {
          lineError = `${line.description}: accepted plus rejected must equal the quantity received (${qty})`;
          break;
        }
      }
      if (isManual && qty > 0 && !(descriptions[line.key] || "").trim()) { lineError = "Line description is required"; break; }
    }
    if (!lineError && !anyQty) lineError = "Enter a quantity for at least one line";
    if (lineError) { fieldErrors.lines = lineError; summary.push(lineError); }
    return { ok: summary.length === 0, fieldErrors, summary };
  }

  /** The payload lines the form currently describes. Ref-free: safe to read during render. */
  function draftLines(): GoodsReceiptLineInput[] {
    return lines
      .map((line) => {
        const qty = Number(quantities[line.key] || 0);
        return {
          purchase_order_line_id: line.purchaseOrderLineId,
          description: (descriptions[line.key] || line.description || "").trim() || null,
          sku: line.sku || null,
          quantity_ordered: line.quantityOrdered || null,
          quantity_received: qty,
          quantity_accepted: acceptedOf(line.key, qty),
          quantity_rejected: rejectedOf(line.key),
          unit_price: line.unitPrice || null,
        };
      })
      .filter((l) => Number(l.quantity_received) > 0);
  }

  /** The body this form would dispatch on a first attempt. */
  function buildDraftBody(): GoodsReceiptCreateInput {
    return {
      purchase_order_id: order.id,
      vendor_id: order.vendor_id,
      receipt_number: attemptRef.current,
      received_at: receiptTimestamp(receiptDate),
      status: "confirmed",
      source: "manual",
      external_id: externalId.current || `grn-${order.id}-${attemptRef.current.slice(-8)}`,
      notes: [deliveryNote ? `Delivery note: ${deliveryNote}` : null, dock ? `Warehouse: ${dock}` : null, receivedBy ? `Received by: ${receivedBy}` : null, notes].filter(Boolean).join(" · ") || null,
      lines: draftLines(),
    };
  }

  /**
   * The body that will be dispatched.
   *
   * While an attempt is outstanding its payload is immutable: the exact body that
   * may already have reached the workspace is the only body that can be re-sent
   * under its identity.
   */
  function buildBody(): GoodsReceiptCreateInput {
    const stored = resumeAttempt?.request as GoodsReceiptCreateInput | undefined;
    return stored ? { ...stored } : buildDraftBody();
  }

  /**
   * The single submission gate, shared by the desktop and the narrow layout.
   *
   * A receipt is submitted only when this workspace and purchase order carry no
   * unresolved attempt. Anything outstanding refuses the write: elapsed time and an
   * empty readback are not an outcome, so neither of them can unlock a second one.
   */
  function submissionGate(): ReceiptReplayDecision {
    return evaluateReceiptReplay({ attempt: resumeAttempt ?? null });
  }

  async function submit() {
    if (inFlight.current || submitting) return;
    setSubmitError(null);

    const decision = submissionGate();
    if (!decision.allowed) {
      setSubmitError(RECORD_BLOCKED_COPY[decision.reason] ?? RECORD_BLOCKED_COPY.unresolved);
      return;
    }

    const result = validate();
    if (!result.ok) {
      setErrors(result.fieldErrors);
      setSummaryErrors(result.summary);
      return;
    }
    setErrors({});
    setSummaryErrors([]);

    // A replay re-sends the stored attempt verbatim: same reference, same
    // external_id, same quantities, same period. A different body under the same
    // idempotency key is exactly what the workspace is entitled to reject.
    const body = buildBody();
    // The attempt is remembered *before* it is dispatched. If the browser cannot
    // store it, the write is not sent: an unanswered financial write whose identity
    // was lost could never be reconciled.
    // No workspace means no attempt identity can be bound, so the write is refused
    // before anything is recorded or dispatched.
    if (!workspaceId) {
      setSubmitError("No active workspace, so the receipt was not submitted.");
      return;
    }
    // Snapshot the exact body: the stored attempt is the submission of record, so it is
    // cloned here and never read back from mutable form state.
    const attempt: PendingReceiptAttempt = {
      id: attemptRef.current,
      workspaceId,
      purchaseOrderId: order.id,
      externalId: String(body.external_id ?? ""),
      reference: attemptRef.current,
      request: JSON.parse(JSON.stringify(body)) as Record<string, unknown>,
      createdAt: new Date().toISOString(),
    };
    const stored = recordReceiptAttempt(attempt);
    if (stored === "unavailable") {
      setSubmitError("This device could not record the attempt safely, so the receipt was not submitted. Allow site storage or use another browser.");
      return;
    }
    if (stored === "conflict") {
      setSubmitError(RECORD_BLOCKED_COPY.conflict);
      return;
    }

    // Both guards above returned: the attempt is recorded (fresh or reused), so this is
    // the exact submission of record for this session.
    dispatchedAttempt.current = attempt;
    inFlight.current = true;
    dispatchWorkspace.current = workspaceId;
    try {
      const receipt = await createReceipt.mutateAsync(body);
      // The dispatch guard is NOT released here: the answer is not the outcome yet.
      // Until the readback settles it, a second click must not be able to send the
      // same receipt again. Only a definite failure (the catch below) reopens it.
      // A late answer for a workspace the user has left is evidence about that
      // workspace only. It never updates another one.
      if (dispatchWorkspace.current !== useAppStore.getState().activeWorkspace?.id) return;
      // The answer is evidence, not proof: the receipt must be read back from the
      // workspace with its lines before this delivery is reported as recorded.
      const evidence = await readBackReceipt();
      if (!evidence.authoritative) {
        setUnconfirmed({ reference: attemptRef.current, check: evidence.readFailed ? "unavailable" : "absent", detail: evidence.detail });
        return;
      }
      clearReceiptAttempt(workspaceId, order.id, attemptRef.current);
      if (!mounted.current) return;
      onSuccess(receipt, evidence.receiptNumber || receipt.receipt_number || attemptRef.current);
    } catch (err) {
      inFlight.current = false;
      if (dispatchWorkspace.current !== useAppStore.getState().activeWorkspace?.id) return;
      if (classifyReceiptSubmissionError(err) === "uncertain") {
        // No authoritative answer: the receipt may already be stored. Report it as
        // unresolved, keep the entered quantities, and never auto-resend.
        setUnconfirmed({ reference: attemptRef.current, check: "idle", detail: errorDetail(err, "The request did not receive an answer.") });
        return;
      }
      // A refusal is a definitive answer, so the remembered attempt can go.
      clearReceiptAttempt(workspaceId, order.id, attemptRef.current);
      if (errorStatus(err) === 403) {
        setSubmitError("You do not have permission to record a goods receipt for this workspace.");
      } else {
        setSubmitError(errorDetail(err, "Failed to record goods receipt. Please try again."));
      }
    }
  }

  /**
   * Read this purchase order's stored receipts and require a complete receipt under
   * this attempt's reference. A 2xx answer, an identifier alone or a header without
   * its lines is not evidence that the delivery was recorded.
   */
  async function readBackReceipt(): Promise<{ authoritative: boolean; readFailed: boolean; detail?: string; receiptNumber?: string }> {
    try {
      const items = await apApi.listMatchingReceipts(order.id);
      const verdict = reconcileReceiptAttempt({ attempt: authoritativeAttempt(), receipts: items });
      if (!verdict.resolved) {
        return { authoritative: false, readFailed: false, detail: verdict.detail };
      }
      return { authoritative: true, readFailed: false, detail: verdict.detail, receiptNumber: verdict.receipt?.receipt_number ?? undefined };
    } catch {
      return { authoritative: false, readFailed: true, detail: "The receipt register could not be read back, so the outcome is still unconfirmed." };
    }
  }

  async function reconcile() {
    if (!unconfirmed || unconfirmed.check === "checking") return;
    const readWorkspace = workspaceId;
    setUnconfirmed((prev) => (prev ? { ...prev, check: "checking" } : prev));
    try {
      // Existing supported read: the receipts stored for this purchase order.
      const items = await apApi.listMatchingReceipts(order.id);
      // A read that lands after the workspace changed is evidence about the old one.
      if (readWorkspace !== useAppStore.getState().activeWorkspace?.id) return;
      // One reconciliation authority: the stored attempt's own identity and its immutable
      // submitted lines decide whether this read resolves it. Never the live form state.
      const verdict = reconcileReceiptAttempt({ attempt: authoritativeAttempt(), receipts: items });
      if (verdict.resolved && verdict.receipt) {
        if (workspaceId) clearReceiptAttempt(workspaceId, order.id, authoritativeAttempt()?.id ?? attemptRef.current);
        setUnconfirmed(null);
        if (!mounted.current) return;
        onSuccess(
          { id: verdict.receipt.id, receipt_number: verdict.receipt.receipt_number ?? unconfirmed.reference, purchase_order_id: verdict.receipt.purchase_order_id ?? order.id },
          verdict.receipt.receipt_number || unconfirmed.reference,
        );
        return;
      }
      // Absence, ambiguity and contradiction are recorded, never interpreted: they
      // authorise nothing, and the attempt stays open until the workspace shows *this*
      // receipt, whole and exactly as submitted.
      setUnconfirmed((prev) => (prev ? { ...prev, check: "absent", detail: verdict.detail } : prev));
    } catch {
      if (readWorkspace !== useAppStore.getState().activeWorkspace?.id) return;
      setUnconfirmed((prev) => (prev ? { ...prev, check: "unavailable" } : prev));
    }
  }

  const fieldBase = "w-full h-11 px-3 rounded-[10px] bg-white border text-[#151A32] sp-body-md focus:outline-none focus:border-[#234EDC] focus:ring-2 focus:ring-[#234EDC]/20";
  const labelBase = "sp-body-md text-[#151A32]";

  function setQty(key: string, value: string) {
    setQuantities((p) => ({ ...p, [key]: value }));
    if (errors.lines) setErrors((p) => ({ ...p, lines: undefined }));
  }

  const activeLines = lines.filter((line) => Math.max(0, line.quantityOrdered - line.quantityReceived) > 0);

  // ── PR-09 board layout ────────────────────────────────────────────────────
  // The approved panel is a two-column record form: the purchase order identity,
  // the receipt reference, the date, the line, the quantities (received, accepted,
  // rejected), the evidence and a note. The same state and the same submission
  // safety as the modal variant drive it.
  const [boardLineKey, setBoardLineKey] = useState<string>(() => lines[0]?.key ?? "");
  const boardLine = lines.find((l) => l.key === boardLineKey) ?? lines[0];
  const boardQty = boardLine ? Number(quantities[boardLine.key] || 0) : 0;

  const boardBody = (
    <form
      id="grn-board-form"
      className="space-y-4"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      noValidate
    >
      {(submitError || summaryErrors.length > 0) && (
        <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] text-[14px] leading-[20px]">
          {submitError || summaryErrors[0]}
        </div>
      )}
      {unconfirmed && (
        <div role="alert" className="px-3 py-2 rounded-lg bg-[#FFF6E6] border border-[#8A5A0B]/20 text-[#8A5A0B] text-[14px] leading-[20px] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span>
              Receipt {unconfirmed.reference} has no authoritative outcome yet. Nothing more is submitted until the workspace shows what happened to it.
            </span>
            {unconfirmed.check === "checking" && (
              <span className="block text-[13px] leading-[18px] text-[#5D6886] mt-1">Checking the workspace for this receipt…</span>
            )}
            {unconfirmed.detail && (
              <span className="block text-[13px] leading-[18px] text-[#5D6886] mt-1">{unconfirmed.detail}</span>
            )}
            {unconfirmed.check === "absent" && (
              <span className="block text-[13px] leading-[18px] text-[#5D6886] mt-1">
                No receipt with this reference is listed, but an empty read is not proof that nothing was admitted. This
                attempt stays open until the workspace shows the receipt, and it is not re-sent from here.
              </span>
            )}
            {unconfirmed.check === "unavailable" && (
              <span className="block text-[13px] leading-[18px] text-[#5D6886] mt-1">
                The purchase order could not be read to confirm the outcome. Keep this attempt unresolved and check again later.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void reconcile()}
            disabled={submitting || unconfirmed.check === "checking"}
            aria-busy={unconfirmed.check === "checking"}
            className="shrink-0 h-[32px] px-3 rounded-lg border border-[#8A5A0B]/30 text-[13px] font-semibold disabled:opacity-60"
          >
            {unconfirmed.check === "checking" ? "Checking…" : unconfirmed.check === "idle" ? "Check receipt status" : "Check again"}
          </button>
        </div>
      )}
      <div className="sp-form-grid">
        <BoardField label="Purchase order">
          <div className={`${BOARD_INPUT} flex items-center bg-[#F4F7FC] text-[#142643] tabular-nums truncate`}>{order.po_number} • {vendorName}</div>
        </BoardField>
        <BoardField label="Receipt reference">
          <div className={`${BOARD_INPUT} flex items-center bg-[#F4F7FC] text-[#142643] tabular-nums`}>{receiptRef}</div>
        </BoardField>

        <BoardField label="Receipt date">
          <input
            className={`${BOARD_INPUT} ${errors.receiptDate ? "border-[#B4232F]" : ""}`}
            type="date"
            aria-label="Receipt date"
            value={receiptDate}
            aria-invalid={Boolean(errors.receiptDate)}
            onChange={(e) => { setReceiptDate(e.target.value); if (errors.receiptDate) setErrors((p) => ({ ...p, receiptDate: undefined })); }}
          />
        </BoardField>
        <BoardField label="PO line">
          {lines.length > 1 ? (
            <select className={BOARD_INPUT} aria-label="Purchase order line" value={boardLine?.key ?? ""} onChange={(e) => setBoardLineKey(e.target.value)}>
              {lines.map((l) => (
                <option key={l.key} value={l.key}>{l.description || "Line"} • ordered {l.quantityOrdered}</option>
              ))}
            </select>
          ) : (
            <div className={`${BOARD_INPUT} flex items-center bg-[#F4F7FC] text-[#142643] truncate`}>
              {boardLine ? `${boardLine.description || "Line"} • ordered ${boardLine.quantityOrdered}` : "No order lines returned"}
            </div>
          )}
        </BoardField>

        <BoardField label="Remaining quantity">
          <div className={`${BOARD_INPUT} flex items-center bg-[#F4F7FC] text-[#142643] tabular-nums`}>
            {boardLine ? Math.max(0, boardLine.quantityOrdered - boardLine.quantityReceived) : "—"}
          </div>
        </BoardField>
        <BoardField label="Received quantity">
          <input
            className={`${BOARD_INPUT} ${errors.lines ? "border-[#B4232F]" : ""}`}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            aria-label="Received quantity"
            aria-invalid={Boolean(errors.lines)}
            value={boardLine ? quantities[boardLine.key] ?? "" : ""}
            onChange={(e) => { if (boardLine) setQty(boardLine.key, e.target.value); }}
            placeholder="0"
          />
        </BoardField>

        <BoardField label="Accepted quantity">
          <input
            className={`${BOARD_INPUT}`}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            aria-label="Accepted quantity"
            value={boardLine ? acceptedRaw[boardLine.key] ?? String(boardQty) : ""}
            onChange={(e) => { if (boardLine) setAcceptedRaw((p) => ({ ...p, [boardLine.key]: e.target.value })); }}
            placeholder="Defaults to the quantity received"
          />
        </BoardField>
        <BoardField label="Rejected quantity">
          <input
            className={`${BOARD_INPUT}`}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            aria-label="Rejected quantity"
            value={boardLine ? rejectedRaw[boardLine.key] ?? "0" : ""}
            onChange={(e) => { if (boardLine) setRejectedRaw((p) => ({ ...p, [boardLine.key]: e.target.value })); }}
            placeholder="0"
          />
        </BoardField>

        <BoardField label="Evidence">
          <input
            className={BOARD_INPUT}
            aria-label="Evidence document name"
            value={deliveryNote}
            onChange={(e) => setDeliveryNote(e.target.value)}
            placeholder="Delivery note file name"
            maxLength={200}
          />
        </BoardField>
        <BoardField label="Note">
          <input
            className={BOARD_INPUT}
            aria-label="Receipt note"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional"
            maxLength={500}
          />
        </BoardField>
      </div>
      <p className="text-[13px] leading-[20px] text-[#546484]">
        Accepted plus rejected must equal the quantity received. Evidence names are recorded with the receipt note;
        a file is attached by the document intake route, not here.
      </p>
    </form>
  );

  const body = (
    <div className={variant === "modal" ? "px-5 pb-5 space-y-4 overflow-y-auto" : "space-y-4"}>
      <div>
        <p className="sp-label-sm uppercase text-[#5D6886]">Review before submitting</p>
        <h2 className="sp-headline-md text-[#151A32] mt-1" id="grn-dialog-title">Record goods receipt</h2>
        <p className="sp-body-sm text-[#5D6886] mt-1">Show ordered, previously received and current quantities before recording.</p>
      </div>

      <div>
        <label className={labelBase} htmlFor="grn-po">Purchase order</label>
        <div id="grn-po" className="mt-1 h-11 px-3 flex items-center rounded-[10px] bg-[#F7FAFF] border border-[#E9EEF7] sp-body-md text-[#151A32] tabular-nums truncate">
          {order.po_number} · {vendorName}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <span className={labelBase} id="grn-qty-label">Quantity received</span>
          <span className="sp-label-sm uppercase text-[#5D6886]">Required</span>
        </div>
        {isManual ? (
          <div className="mt-1 space-y-2">
            <input
              aria-label="Line description"
              value={descriptions[lines[0].key] || ""}
              onChange={(e) => setDescriptions((p) => ({ ...p, [lines[0].key]: e.target.value }))}
              placeholder="Description of goods received"
              className={`${fieldBase} ${errors.lines ? "border-[#B4232F]" : "border-[#D7DFF2]"}`}
            />
            <input
              aria-labelledby="grn-qty-label"
              aria-label="Quantity received"
              type="number"
              min={0}
              step="any"
              value={quantities[lines[0].key] ?? ""}
              onChange={(e) => setQty(lines[0].key, e.target.value)}
              placeholder="Enter quantity for this receipt"
              aria-invalid={Boolean(errors.lines)}
              className={`${fieldBase} ${errors.lines ? "border-[#B4232F]" : "border-[#D7DFF2]"}`}
            />
          </div>
        ) : (
          <div className="mt-1 space-y-2">
            {lines.map((line) => {
              const remaining = Math.max(0, line.quantityOrdered - line.quantityReceived);
              const complete = line.quantityOrdered > 0 && remaining === 0;
              return (
                <div key={line.key} className={`rounded-[10px] border px-3 py-2 ${errors.lines ? "border-[#B4232F]" : "border-[#D7DFF2]"} bg-white`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="sp-body-md text-[#151A32] truncate">{line.description}</p>
                      <p className="sp-body-sm text-[#5D6886] tabular-nums">
                        Ordered {line.quantityOrdered} · received {line.quantityReceived} · remaining {remaining}
                      </p>
                    </div>
                    <input
                      aria-label={`Quantity received for ${line.description}`}
                      aria-labelledby={`${line.key}-label`}
                      type="number"
                      min={0}
                      max={remaining}
                      step="any"
                      disabled={submitting || complete}
                      value={complete ? "0" : quantities[line.key] ?? ""}
                      onChange={(e) => setQty(line.key, e.target.value)}
                      placeholder={complete ? "Complete" : "Qty"}
                      className="w-24 h-9 px-2 rounded-lg border border-[#D7DFF2] text-right sp-body-md tabular-nums text-[#151A32] disabled:bg-[#F7FAFF] disabled:text-[#5D6886]"
                    />
                  </div>
                  <span id={`${line.key}-label`} className="sr-only">Quantity received</span>
                </div>
              );
            })}
          </div>
        )}
        {errors.lines && (
          <p role="alert" className="mt-1.5 sp-body-sm text-[#B4232F] flex items-center gap-1.5">
            <span aria-hidden="true" className="sp-i" style={{ fontSize: 15 }}>error</span>{errors.lines}
          </p>
        )}
        {summaryErrors.length > 0 && (
          <div role="alert" className="mt-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 px-3 py-2 sp-body-sm text-[#B4232F]">
            {summaryErrors.map((msg) => <p key={msg}>• {msg}</p>)}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <span className={labelBase}>Evidence</span>
          <span className="sp-label-sm uppercase text-[#5D6886]">Optional</span>
        </div>
        <div aria-disabled="true" title="Goods-receipt attachments are not exposed by the current contract." className="mt-1 rounded-[10px] border border-dashed border-[#D7DFF2] bg-[#F7FAFF] px-3 py-4 text-center">
          <p className="sp-body-md text-[#5D6886]">Upload an approved supporting document</p>
          <p className="sp-body-sm text-[#5D6886] mt-0.5">Supporting documents for goods receipts are not supported by the current contract; attach it to the supplier invoice instead.</p>
        </div>
      </div>

      <div className="border-t border-[#E9EEF7] pt-3">
        <button type="button" onClick={() => setDetailsOpen((v) => !v)} aria-expanded={detailsOpen} className="inline-flex items-center gap-1.5 sp-title-sm text-[#234EDC]">
          <span aria-hidden="true" className="sp-i" style={{ fontSize: 16 }}>{detailsOpen ? "expand_less" : "expand_more"}</span>
          Receipt details
        </button>
        {detailsOpen && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="sp-body-sm text-[#151A32]" htmlFor="grn-date">Receipt date</label>
              <input id="grn-date" type="date" value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} className={`${fieldBase} mt-1 border-[#D7DFF2]`} />
            </div>
            <div>
              <label className="sp-body-sm text-[#151A32]" htmlFor="grn-note">Delivery note / reference</label>
              <input id="grn-note" type="text" placeholder="e.g. DN-2026-8810" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} className={`${fieldBase} mt-1 border-[#D7DFF2]`} />
            </div>
            <div>
              <label className="sp-body-sm text-[#151A32]" htmlFor="grn-dock">Receiving location</label>
              <select id="grn-dock" value={dock} onChange={(e) => setDock(e.target.value)} className={`${fieldBase} mt-1 border-[#D7DFF2] appearance-none`}>
                <option>HQ Warehouse — Dock B</option>
                <option>Austin Central Fulfillment (WH-02)</option>
                <option>Dallas North Hub (WH-01)</option>
                <option>Frankfurt Distribution Center — Dock 03</option>
              </select>
            </div>
            <div>
              <label className="sp-body-sm text-[#151A32]" htmlFor="grn-receiver">Received by</label>
              <input id="grn-receiver" type="text" placeholder="Receiver name" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} className={`${fieldBase} mt-1 border-[#D7DFF2]`} />
            </div>
            <div className="sm:col-span-2">
              <label className="sp-body-sm text-[#151A32]" htmlFor="grn-notes">Receiving notes</label>
              <textarea id="grn-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-[10px] border border-[#D7DFF2] sp-body-md text-[#151A32] resize-none" />
            </div>
          </div>
        )}
      </div>

      {unconfirmed && (
        <div role="status" aria-live="polite" className="rounded-lg border border-[#8A5A00]/30 bg-[#FFF6E0] p-3">
          <p className="sp-title-sm text-[#8A5A00]">We could not confirm whether this receipt was saved</p>
          <p className="sp-body-sm text-[#3E4863] mt-1">
            Nothing has been re-sent. Receipt reference <span className="font-semibold tabular-nums">{unconfirmed.reference}</span> is remembered for this purchase order,
            so closing this dialog and checking later is safe.
          </p>
          {unconfirmed.check === "checking" && <p className="sp-body-sm text-[#5D6886] mt-1">Checking the purchase order for this receipt…</p>}
          {unconfirmed.detail && <p className="sp-body-sm text-[#5D6886] mt-1">{unconfirmed.detail}</p>}
          {unconfirmed.check === "absent" && (
            <p className="sp-body-sm text-[#5D6886] mt-1">No receipt with this reference is listed, but an empty read is not proof that nothing was admitted. This attempt stays open until the workspace shows the receipt, and it is not re-sent from here.</p>
          )}
          {unconfirmed.check === "unavailable" && <p className="sp-body-sm text-[#5D6886] mt-1">The purchase order could not be read to confirm the outcome. Keep this attempt unresolved and check again later.</p>}
        </div>
      )}

      {submitError && phase === "failure" && (
        <div role="alert" className="rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 px-3 py-2">
          <p className="sp-title-sm text-[#B4232F]">Failed to record goods receipt</p>
          <p className="sp-body-sm text-[#B4232F]/90 mt-0.5">{submitError} Your entered quantities and receipt details have been preserved.</p>
        </div>
      )}

      {activeLines.length === 0 && (
        <p className="sp-body-sm text-[#5D6886]">Every line on this purchase order is already fully received.</p>
      )}
    </div>
  );

  const footer = (
    <div className="px-5 py-4 bg-white border-t border-[#E9EEF7] flex items-center justify-end gap-3 shrink-0">
      <button type="button" onClick={onClose} disabled={submitting} className="min-h-[44px] px-4 rounded-[10px] bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:bg-[#F7FAFF] disabled:opacity-60">Cancel</button>
      {unconfirmed ? (
        <>
          {/* There is deliberately no second submission here: the only action an
              unresolved attempt allows is a read of the workspace's own receipts. */}
          <button
            type="button"
            onClick={() => void reconcile()}
            disabled={submitting || unconfirmed.check === "checking"}
            aria-busy={unconfirmed.check === "checking"}
            className="min-h-[44px] px-4 rounded-[10px] bg-[#234EDC] text-white sp-title-sm hover:bg-[#1B3FB8] disabled:opacity-60 inline-flex items-center gap-2"
          >
            <span aria-hidden="true" className={`sp-i ${unconfirmed.check === "checking" ? "sp-spin" : ""}`} style={{ fontSize: 18 }}>{unconfirmed.check === "checking" ? "progress_activity" : "refresh"}</span>
            {unconfirmed.check === "checking" ? "Checking…" : unconfirmed.check === "idle" ? "Check receipt status" : "Check again"}
          </button>
        </>
      ) : !submission.allowed ? (
        <button
          type="button"
          onClick={() => void reconcile()}
          disabled={submitting}
          className="min-h-[44px] px-4 rounded-[10px] bg-[#234EDC] text-white sp-title-sm hover:bg-[#1B3FB8] disabled:opacity-60 inline-flex items-center gap-2"
        >
          <span aria-hidden="true" className="sp-i" style={{ fontSize: 18 }}>refresh</span>
          Check receipt status
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting}
          className="min-h-[44px] px-4 rounded-[10px] bg-[#234EDC] text-white sp-title-sm hover:bg-[#1B3FB8] disabled:opacity-60 inline-flex items-center gap-2"
        >
          {submitting ? <><span aria-hidden="true" className="sp-i sp-spin" style={{ fontSize: 18 }}>progress_activity</span>Recording…</> : "Record receipt"}
        </button>
      )}
    </div>
  );

  if (variant === "board") return boardBody;
  if (variant === "page") return body;

  return (
    <div
      className="sp-overlay flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      style={{ backgroundColor: "rgba(14,28,54,0.45)" }}
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="grn-dialog-title"
        className="relative w-full max-w-[620px] my-auto bg-white rounded-2xl shadow-[0_22px_48px_rgba(16,21,45,0.18)] overflow-hidden flex flex-col max-h-[calc(100vh-48px)]"
      >
        <div className="px-5 pt-4 flex items-start justify-between gap-3 shrink-0">
          <span className="sp-body-sm text-[#5D6886] tabular-nums">{moneyIn(order.amount, order.currency)}</span>
          <button type="button" aria-label="Close dialog" onClick={onClose} disabled={submitting} className="w-9 h-9 -mt-1 -mr-1 rounded-lg flex items-center justify-center text-[#5D6886] hover:bg-[#F3F2FF] disabled:opacity-50">
            <span aria-hidden="true" className="sp-i" style={{ fontSize: 20 }}>close</span>
          </button>
        </div>
        {body}
        {footer}
      </div>
    </div>
  );
}
