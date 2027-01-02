"use client";

import { safeList } from "@/lib/apiShape";
import { approvalHistoryGapNote, readApprovalHistory } from "@/lib/approvalHistory";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, Loader2, Send, XCircle } from "lucide-react";
import { APException, MatchingReceipt, apApi } from "@/api/ap";
import { documentsApi, type DocumentIntelligence } from "@/api/documents";
import { purchaseOrdersApi, type PurchaseOrderDetail } from "@/api/purchase-orders";
import type { ApprovalQueueItem, DocumentApprovalTimeline } from "@/api/approvals";
import GLCodingPanel from "@/components/ap/GLCodingPanel";
import APMatchingPanel, {
  AP_WIZARD_CSS,
  ApEvidenceCard,
  ApField,
  ApStepStrip,
  sumQuantities,
} from "@/components/documents/APMatchingPanel";
import {
  BoardActionBar,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "@/components/supplier-procurement/BoardKit";
import { renderExact, subtractExact } from "@/lib/sriDecimal";
import { useApprovalHistory, useOverdueApprovals, usePendingApprovals, useDecideApproval } from "@/hooks/useApprovalsInsightsPO";
import { approvalsApi } from "@/api/approvals";
import {
  approvalStorage,
  attemptProblemText,
  attemptRecordOf,
  buildAttempt,
  dispatchKeysForStep,
  dispatchStoreReadable,
  isDispatchInFlight,
  newAttemptId,
  readDraft,
  readStepDispatchEntries,
  retryableDispatch,
  retryPayloadOf,
  saveDraft,
  type ApprovalAttempt,
  type ApprovalDispatch,
  type AttemptAction,
} from "@/lib/approvalAttempt";
import { retryDispatch, runDispatch, settleStepRecords } from "@/lib/approvalDecisionFlow";
import { classifyStepReadback, readbackUnlocks, type StepReadback } from "@/lib/approvalReadback";
import { decisionErrorCode, decisionErrorGuidance, decisionFailureKind, NETWORK_FAILURE_GUIDANCE } from "@/lib/approvalReadiness";
import { SAFE_STATE_IDLE_MS } from "@/lib/safeState";
import { assessApprovalBinding, type ApprovalBindingVerdict } from "@/lib/approvalBinding";
import { useAPActionAccess, useAPStatus, useAPWorkflowAction, useClaimApprovalStep } from "@/hooks/useAP";
import { canRenderPdfInline, useDocumentPreview } from "@/hooks/useDocumentPreview";
import { apWorkflowDisplay, canSubmitAP } from "@/lib/ap-actions";
import { useAppStore } from "@/store/useAppStore";
import styles from "./APProcessingPage.module.css";

const FINAL = new Set(["awaiting_approval", "approved", "rejected", "payment_ready", "paid", "reconciled"]);

/** AP-10 / AP-11 / AP-13 step eyebrows. */
const STEP_EYEBROW: Record<string, string> = {
  matching: "Accounts payable · Match invoice to PO / receipt",
  coding: "Accounts payable · GL coding and allocation",
  approval: "Accounts payable · Review and submit to approval",
};
const STAGES = [
  { label: "OCR intake", states: ["received", "extracting"] },
  { label: "Validation", states: ["validating"] },
  { label: "PO match", states: ["matching", "match_exception", "on_hold"] },
  { label: "GL coding", states: ["coding", "coding_exception"] },
  { label: "Approval", states: ["awaiting_approval", "approved", "rejected"] },
  { label: "ERP sync", states: ["syncing_to_erp", "payment_ready", "paid", "reconciled"] },
];

type CodingLineItem = {
  id: string;
  description?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  amount?: number | null;
  gl_account_id?: string | null;
  gl_account_code?: string | null;
  gl_account_name?: string | null;
};

function parseLineItems(value: DocumentIntelligence["line_items"]): CodingLineItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) return [];
    const number = (field: unknown) => {
      if (field == null || field === "") return null;
      const parsed = Number(field);
      return Number.isFinite(parsed) ? parsed : null;
    };
    return [{
      id: row.id,
      description: typeof row.description === "string" ? row.description : null,
      quantity: number(row.quantity),
      unit_price: number(row.unit_price),
      amount: number(row.amount),
      gl_account_id: typeof row.gl_account_id === "string" ? row.gl_account_id : null,
      gl_account_code: typeof row.gl_account_code === "string" ? row.gl_account_code : null,
      gl_account_name: typeof row.gl_account_name === "string" ? row.gl_account_name : null,
    }];
  });
}

function money(value: number | string | null | undefined, currency?: string | null) {
  if (value == null || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  if (!currency) return amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

function dateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function normalizeIdentity(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export default function APProcessingPage() {
  const { id } = useParams<{ id: string }>();
  const workspaceId = useAppStore((state) => state.activeWorkspace?.id);
  if (!id || !workspaceId) return <main className={styles.page}><p role="status">Loading workspace…</p></main>;
  // Reset page-local details and action state when the document or workspace changes.
  return <APProcessingView key={JSON.stringify([workspaceId, id])} invoiceId={id} workspaceId={workspaceId} />;
}

function APProcessingView({ invoiceId, workspaceId }: { invoiceId: string; workspaceId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const statusQuery = useAPStatus(invoiceId);
  const { refetch: refetchStatus } = statusQuery;
  const status = statusQuery.data ?? null;
  const [invoice, setInvoice] = useState<DocumentIntelligence | null>(null);
  // The AP envelope is not guaranteed to carry `document` — a partial or older
  // payload omits it. Read it once behind a runtime guard so a missing block
  // degrades to neutral labels instead of throwing the workflow into the error
  // boundary (an unreadable answer is never an empty successful invoice).
  const invoiceDoc = (invoice?.document ?? null) as DocumentIntelligence["document"] | null;
  const [lineItems, setLineItems] = useState<CodingLineItem[]>([]);
  const [exceptions, setExceptions] = useState<APException[]>([]);
  const [purchaseOrderResult, setPurchaseOrderResult] = useState<{ poId: string; value: PurchaseOrderDetail | null; error: boolean } | null>(null);
  const [receiptResult, setReceiptResult] = useState<{ poId: string; value: MatchingReceipt[]; error: boolean } | null>(null);
  const [exceptionsLoadFailed, setExceptionsLoadFailed] = useState(false);
  const [invoiceError, setInvoiceError] = useState(false);
  const [matchingOpen, setMatchingOpen] = useState(false);
  const [approvalNote, setApprovalNote] = useState("");
  const matchActionRef = useRef<(() => void) | null>(null);
  const codingActionRef = useRef<(() => void) | null>(null);
  const loading = !status && statusQuery.isPending;
  const connectionIssue = statusQuery.isError;
  const statusAuthoritative = Boolean(status && statusQuery.isFetchedAfterMount && !connectionIssue);
  const activeView = useRef(false);
  useEffect(() => {
    activeView.current = true;
    return () => { activeView.current = false; };
  }, []);
  const isCurrentView = useCallback(() => activeView.current && useAppStore.getState().activeWorkspace?.id === workspaceId, [workspaceId]);
  const access = useAPActionAccess();
  const submission = useAPWorkflowAction("submit");
  const submitting = submission.isPending;
  const approvalHistory = useApprovalHistory(invoiceId || null);
  const isAwaitingApproval = status?.ap_status === "awaiting_approval";
  const pendingApprovals = usePendingApprovals(isAwaitingApproval);
  const overdueApprovals = useOverdueApprovals(isAwaitingApproval);
  const decideApproval = useDecideApproval();
  const claimApproval = useClaimApprovalStep();
  const currentUserId = useAppStore((state) => state.user?.user_id);

  /* ── The approval decision lock (READY-03 / READY-05) ───────────────────
     This screen is the second entry point to the same financial mutation, so
     it runs the same mechanism the approvals queue runs: one persisted claim
     on the step, one exact attempt identity, the same unknown-outcome lock and
     the same authoritative settlement (`approvalDecisionFlow`). It does not
     keep a second lock of its own. */
  const [decidingStepId, setDecidingStepId] = useState("");
  const [dispatchTick, setDispatchTick] = useState(0);
  const [decisionRefusal, setDecisionRefusal] = useState<{ stepId: string; text: string } | null>(null);
  const [decisionFailure, setDecisionFailure] = useState<string | null>(null);
  const [readbackByStep, setReadbackByStep] = useState<Record<string, StepReadback>>({});
  const [readbackPendingStep, setReadbackPendingStep] = useState("");
  const reconciledStepRef = useRef("");
  const processingPath = `/dashboard/document/${invoiceId}/ap-processing${searchParams.size ? `?${searchParams.toString()}` : ""}`;
  const selectedApprovalStep = searchParams.get("approvalStep");
  const selectedExceptionId = searchParams.get("exceptionId");
  const focusedExceptionRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!isCurrentView()) return null;
    const result = await refetchStatus({ throwOnError: true });
    return isCurrentView() ? result.data ?? null : null;
  }, [isCurrentView, refetchStatus]);

  useEffect(() => {
    let disposed = false;
    void documentsApi.getIntelligence(invoiceId).then((result) => {
      if (disposed) return;
      setInvoice(result);
      setLineItems(parseLineItems(result.line_items));
      setInvoiceError(false);
    }).catch(() => { if (!disposed) setInvoiceError(true); });
    return () => { disposed = true; };
  }, [invoiceId]);

  useEffect(() => {
    let disposed = false;
    void apApi.getExceptions(invoiceId).then((items) => { if (!disposed) { setExceptions(safeList<APException>(items)); setExceptionsLoadFailed(false); } }).catch(() => { if (!disposed) { setExceptions([]); setExceptionsLoadFailed(true); } });
    return () => { disposed = true; };
  }, [invoiceId, status?.updated_at, status?.ap_status, status?.match_status]);

  useEffect(() => {
    if (!selectedExceptionId || focusedExceptionRef.current === selectedExceptionId) return;
    if (!exceptions.some((item) => item.id === selectedExceptionId)) return;
    const selected = document.getElementById(`ap-exception-${selectedExceptionId}`);
    if (!selected) return;
    selected.scrollIntoView({ block: "center" });
    selected.focus({ preventScroll: true });
    focusedExceptionRef.current = selectedExceptionId;
  }, [exceptions, selectedExceptionId]);

  useEffect(() => {
    let disposed = false;
    const poId = status?.purchase_order_id;
    if (!poId) return;
    void purchaseOrdersApi.get(poId).then((value) => {
      if (!disposed) setPurchaseOrderResult({ poId, value, error: false });
    }).catch(() => {
      if (!disposed) setPurchaseOrderResult({ poId, value: null, error: true });
    });
    void apApi.listMatchingReceipts(poId).then((value) => {
      if (!disposed) setReceiptResult({ poId, value: value as MatchingReceipt[], error: false });
    }).catch(() => {
      if (!disposed) setReceiptResult({ poId, value: [], error: true });
    });
    return () => { disposed = true; };
  }, [status?.purchase_order_id]);

  const { state: confirmedState, progress } = apWorkflowDisplay(status);
  const apState = confirmedState ?? "";
  const exceptionState = ["match_exception", "coding_exception", "on_hold"].includes(apState);
  // Submitting is only truthful when coding is finished *and* matching is not outstanding.
  const readyToSubmit = canSubmitAP(status);
  const currentStage = STAGES.findIndex((stage) => stage.states.includes(apState));
  const openExceptions = useMemo(() => exceptions.filter((item) => ["open", "in_review", "escalated"].includes(item.status)), [exceptions]);
  const activePoId = status?.purchase_order_id;
  const activePurchaseOrderResult = activePoId && purchaseOrderResult?.poId === activePoId ? purchaseOrderResult : null;
  const activeReceiptResult = activePoId && receiptResult?.poId === activePoId ? receiptResult : null;
  const purchaseOrder = activePurchaseOrderResult?.value ?? null;
  const purchaseOrderError = Boolean(activePurchaseOrderResult?.error);
  const receipts = activeReceiptResult?.value ?? [];
  const receiptError = Boolean(activeReceiptResult?.error);
  const selectedReceipt = receipts.find((item) => item.id === status?.goods_receipt_id);
  const approvalItems = [...(pendingApprovals.data ?? []), ...(overdueApprovals.data ?? [])]
    .filter((item, index, all) => item.document_id === invoiceId && all.findIndex((candidate) => candidate.step_id === item.step_id) === index)
    .filter((item) => !selectedApprovalStep || item.step_id === selectedApprovalStep);
  // Every step is bound to *this* invoice before it can be decided. A step whose
  // identity or figures disagree with the document on screen is shown as blocked:
  // the queue row is never trusted on its own, and the route id is never assumed
  // to be enough. The invoice number is passed only when the document states one.
  const invoiceIdentityNumber = typeof (invoiceDoc as { invoice_number?: unknown } | null)?.invoice_number === "string"
    ? (invoiceDoc as unknown as { invoice_number: string }).invoice_number
    : null;
  const approvalIdentities = new Map(approvalItems.map((item) => [
    item.step_id,
    assessApprovalBinding(
      {
        documentId: invoiceId,
        documentNumber: invoiceIdentityNumber,
        totalAmount: invoiceDoc?.total_amount ?? null,
        currency: invoiceDoc?.currency ?? null,
        vendorName: invoiceDoc?.vendor_name ?? invoice?.vendor?.name ?? null,
      },
      {
        documentId: item.document_id,
        documentNumber: item.document_number,
        totalAmount: item.total_amount,
        currency: item.currency,
        vendorName: item.vendor_name,
      },
    ),
  ]));

  // The exact step each dispatch record belongs to. A record is only ever read
  // for the tenant, caller, invoice, workflow and step it was written for.
  const scopeOf = useCallback((item: ApprovalQueueItem) => ({
    workspaceId,
    userId: currentUserId ?? "",
    documentId: item.document_id,
    workflowId: item.workflow_id,
    stepId: item.step_id,
  }), [workspaceId, currentUserId]);

  // Every unresolved attempt recorded for a step on this invoice. A storage
  // that could not be read is "not known", so the controls stay closed.
  const dispatchRead = useMemo<{
    readable: boolean;
    byStep: Map<string, Array<{ key: string; record: ApprovalDispatch }>>;
  }>(() => {
    const byStep = new Map<string, Array<{ key: string; record: ApprovalDispatch }>>();
    if (dispatchTick < 0) return { readable: false, byStep };
    const store = approvalStorage();
    if (!store || !dispatchStoreReadable(store)) return { readable: false, byStep };
    if (!workspaceId || !currentUserId) return { readable: true, byStep };
    for (const item of approvalItems) {
      byStep.set(item.step_id, readStepDispatchEntries(store, scopeOf(item)));
    }
    return { readable: true, byStep };
  }, [approvalItems, scopeOf, workspaceId, currentUserId, dispatchTick]);

  // The context a confirmation is bound to, kept as it is *now*: taking the
  // claim is asynchronous, so the decision may only be sent while this screen
  // is still showing the same tenant, invoice, step and authority.
  const liveApprovalRef = useRef({
    items: approvalItems,
    identities: approvalIdentities,
    authoritative: statusAuthoritative,
    currentUserId,
  });
  useEffect(() => {
    liveApprovalRef.current = {
      items: approvalItems,
      identities: approvalIdentities,
      authoritative: statusAuthoritative,
      currentUserId,
    };
  });

  /**
   * Settle the unresolved attempts of one exact step against the record.
   *
   * The rule is the shared one (`settleStepRecords`): the record carrying a
   * decision for this step, or the route refusing this exact attempt with a
   * published no-effect pair. A pending read, a queue refetch, elapsed time and
   * a transport failure each settle nothing.
   */
  async function reconcileStep(item: ApprovalQueueItem) {
    const store = approvalStorage();
    if (!store) return;
    const scope = scopeOf(item);
    // Captured before anything is read: a read taken while this tab's request is
    // still on the wire settles nothing whatever the promise does afterwards.
    const inFlight = new Set(dispatchKeysForStep(store, scope).filter(isDispatchInFlight));
    setReadbackPendingStep(item.step_id);
    const context = { documentId: item.document_id, workflowId: item.workflow_id, stepId: item.step_id };
    let readback: StepReadback;
    try {
      readback = classifyStepReadback(await approvalsApi.getHistory(item.document_id), context);
    } catch {
      readback = classifyStepReadback(null, context);
    }
    setReadbackByStep((current) => ({ ...current, [item.step_id]: readback }));
    await settleStepRecords({
      storage: store,
      scope,
      readback: readback.state,
      inFlight: (key) => inFlight.has(key),
    });
    setDispatchTick((tick) => tick + 1);
    // The invoice's own workflow state is the record this screen shows.
    await refresh().catch(() => null);
    void pendingApprovals.refetch();
    void overdueApprovals.refetch();
    void approvalHistory.refetch();
    setReadbackPendingStep("");
  }

  /* Restore the lock. An unresolved attempt for a step on this invoice is
     reconciled as soon as the step is on screen again — after a reload, a
     navigation or an MFA round trip. Nothing about it is trusted from the
     browser: it lifts only when the approval record answers. */
  useEffect(() => {
    const unsettled = approvalItems.find((item) => (dispatchRead.byStep.get(item.step_id) ?? []).length > 0);
    if (!unsettled) return;
    const key = `${workspaceId}:${currentUserId ?? ""}:${unsettled.step_id}`;
    if (reconciledStepRef.current === key) return;
    reconciledStepRef.current = key;
    void reconcileStep(unsettled);
    // The unresolved attempt on screen is the only trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalItems, dispatchRead, workspaceId, currentUserId]);

  /**
   * Confirm one exact decision attempt — the same claim, identity, refusal rule
   * and settlement the approvals queue uses.
   */
  async function decideStep(attempt: ApprovalAttempt) {
    const store = approvalStorage();
    const item = approvalItems.find((candidate) => candidate.step_id === attempt.stepId) ?? null;
    if (!store || !item) return;
    // The same guard as before: a step that is not bound to this invoice must
    // never reach the workspace as a decision.
    if (!statusAuthoritative || !isCurrentView() || !approvalIdentities.get(item.step_id)?.bound) {
      setDecisionRefusal({
        stepId: item.step_id,
        text: "This approval step is not bound to the confirmed invoice on this page, so nothing was sent. Decide it from the invoice it belongs to.",
      });
      return;
    }
    const claimEpoch = useAppStore.getState().workspaceEpoch;
    setDecidingStepId(item.step_id);
    let result: Awaited<ReturnType<typeof runDispatch>>;
    try {
      result = await runDispatch({
        storage: store,
        bound: attempt,
        boundEpoch: claimEpoch,
        live: () => {
          const now = useAppStore.getState();
          const live = liveApprovalRef.current;
          const liveItem = live.items.find((candidate) => candidate.step_id === attempt.stepId) ?? null;
          const bound = Boolean(liveItem && live.identities.get(liveItem.step_id)?.bound);
          return {
            attempt: liveItem && bound
              ? buildAttempt({
                  workspaceId,
                  userId: live.currentUserId ?? "",
                  record: attemptRecordOf(liveItem),
                  action: attempt.action,
                  comment: attempt.comment,
                })
              : null,
            epoch: now.workspaceEpoch,
            allowed: live.authoritative && isCurrentView(),
          };
        },
        send: (payload) => decideApproval.mutateAsync(payload).then((answer) => answer.outcome ?? null),
        // The claim is on the shared records now: lock the card on it and read
        // the approval record while the request is still on the wire.
        onClaimed: () => setDispatchTick((tick) => tick + 1),
      });
    } finally {
      setDecidingStepId("");
    }
    if (result.kind === "refused-claim") {
      setDecisionRefusal({
        stepId: item.step_id,
        text: result.reason === "already-claimed"
          ? "A decision for this step was already sent from this browser and has not been settled yet. Nothing more was sent — check the current state of the step."
          : result.reason === "no-coordination"
            ? "This browser cannot coordinate a decision safely with your other open tabs, so nothing was sent. Use a browser that supports cross-tab locking, or close the other tabs and confirm again."
            : "This browser could not record the decision, so nothing was sent. Allow site storage or free some space, then confirm again.",
      });
      return;
    }
    if (result.kind === "refused-binding") {
      reconciledStepRef.current = "";
      setDispatchTick((tick) => tick + 1);
      setDecisionRefusal({ stepId: item.step_id, text: attemptProblemText(result.problem) });
      return;
    }
    setDispatchTick((tick) => tick + 1);
    if (result.kind === "answered") {
      setDecisionRefusal(null);
      setDecisionFailure(null);
    } else {
      const code = decisionErrorCode(result.error);
      const kind = decisionFailureKind(result.error);
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
    }
    await reconcileStep(item);
  }

  /**
   * Repeat one unresolved attempt — the same step, decision, note and
   * exact-attempt id — so the route answers a replay instead of deciding twice.
   * Only offered when the exact payload can still be recovered.
   */
  async function retryStep(entry: { key: string; record: ApprovalDispatch }) {
    const store = approvalStorage();
    const item = approvalItems.find((candidate) => candidate.step_id === entry.record.stepId) ?? null;
    if (!store || !item) return;
    setDecidingStepId(item.step_id);
    const result = await retryDispatch({
      storage: store,
      key: entry.key,
      record: entry.record,
      send: (payload) => decideApproval.mutateAsync(payload).then((answer) => answer.outcome ?? null),
      // A retry repeats the original bound financial version and payload only
      // while the screen still shows the same tenant, invoice, step, version
      // and action. Anything else keeps the lock and sends nothing.
      live: () => {
        const live = liveApprovalRef.current;
        const liveItem = live.items.find((candidate) => candidate.step_id === entry.record.stepId) ?? null;
        const bound = Boolean(liveItem && live.identities.get(liveItem.step_id)?.bound);
        return {
          attempt: liveItem && bound
            ? buildAttempt({
                workspaceId,
                userId: live.currentUserId ?? "",
                record: attemptRecordOf(liveItem),
                action: entry.record.action,
                comment: entry.record.payloadComment,
              })
            : null,
          allowed: live.authoritative && isCurrentView(),
        };
      },
    }).finally(() => setDecidingStepId(""));
    if (result.kind === "answered") {
      setDecisionRefusal(null);
      setDecisionFailure(null);
    } else if (result.kind === "unanswered") {
      const code = decisionErrorCode(result.error);
      const kind = decisionFailureKind(result.error);
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
    } else if (result.kind === "no-retry" && result.reason === "binding") {
      setDecisionRefusal({ stepId: item.step_id, text: attemptProblemText(result.problem ?? "record-missing") });
    } else if (result.kind === "no-retry" && result.reason === "no-coordination") {
      setDecisionRefusal({
        stepId: item.step_id,
        text: "This browser cannot coordinate a retry safely with your other open tabs, so nothing was sent. The step stays locked until its record answers.",
      });
    }
    setDispatchTick((tick) => tick + 1);
    await reconcileStep(item);
  }

  const source = invoice?.source_document;
  // The same secure preview the invoice review and manual keying use: the signed link is read
  // once, the bytes decide what arrived, and only a real document reaches the viewer. The read
  // is bound to this workspace and document, so a switch or a late answer cannot cross over.
  const preview = useDocumentPreview({ documentId: invoiceId, source });
  const previewState = preview.state;

  const submit = async () => {
    if (!access.canManage || !statusAuthoritative || !isCurrentView() || !canSubmitAP(status)) return;
    try {
      const result = await submission.execute({ documentId: invoiceId });
      if (!result) return;
      // Trust the persisted state, not the click: only redirect once the workflow says it moved on.
      const next = await refresh();
      if (next?.ap_status === "awaiting_approval" || next?.ap_status === "approved") {
        router.push(`/dashboard/approvals?returnTo=${encodeURIComponent(processingPath)}&returnLabel=AP%20processing`);
      }
    } catch {
      try { await refresh(); } catch { /* polling retries status refresh */ }
    }
  };

  const safeReturn = searchParams.get("returnTo");
  const returnTarget = safeReturn?.startsWith("/dashboard/") ? safeReturn : "/dashboard/work-queue";
  // AP-10 / AP-11 / AP-13 are the three step boards of this workflow. The
  // approved route is the same page with `?step=` — the step only names which
  // stage is in focus; it never changes what the workflow may do.
  const stepParam = (searchParams.get("step") || "").toLowerCase();
  const stepLabel = STEP_EYEBROW[stepParam] ?? null;

  if (stepParam === "matching" || stepParam === "coding" || stepParam === "approval") {
    const stepPath = (step: string) => `/dashboard/document/${invoiceId}/ap-processing?step=${step}`;
    const stepIndex = stepParam === "matching" ? 2 : stepParam === "coding" ? 3 : 5;
    const stepTitle = stepParam === "matching" ? "Match invoice to PO / receipt" : stepParam === "coding" ? "GL coding and allocation" : "Review and submit to approval";
    const stepSubtitle = stepParam === "matching" ? "Compare the invoice with its purchase order and receipts." : stepParam === "coding" ? "Review accounts and allocate the invoice correctly." : "Check the document before sending it for approval.";
    const vendorName = invoiceDoc?.vendor_name || invoice?.vendor?.name || "Invoice";
    const invoiceNumber = invoiceIdentityNumber || invoiceDoc?.file_name || source?.file_name || invoiceId.slice(0, 8);
    const ordered = sumQuantities(purchaseOrder?.lines?.map((line) => line.quantity_ordered));
    const accepted = sumQuantities(selectedReceipt?.lines?.map((line) => line.quantity_accepted ?? line.quantity_received));
    const invoiced = sumQuantities(lineItems.map((line) => line.quantity));
    const compareNote = ordered || accepted || invoiced
      ? `${ordered ?? "—"} ordered / ${accepted ?? "—"} accepted / ${invoiced ?? "—"} invoiced`
      : "No purchase order or receipt quantities have been returned yet.";
    const varianceException = openExceptions.find((item) => item.variance != null);
    const varianceText = varianceException?.variance != null ? renderExact(varianceException.variance, invoiceDoc?.currency) : "—";
    const matchLabel = status?.match_status ? status.match_status.replaceAll("_", " ") : "Needs review";
    const matchResult = `${matchLabel.charAt(0).toUpperCase()}${matchLabel.slice(1)} • variance ${varianceText}`;
    const allocated = sumQuantities(lineItems.filter((line) => line.gl_account_id).map((line) => line.amount));
    const invoiceTotalExact = invoiceDoc?.total_amount != null ? String(invoiceDoc.total_amount) : null;
    const difference = allocated && invoiceTotalExact ? subtractExact(invoiceTotalExact, allocated) : null;
    const allocationNote = allocated && difference !== null
      ? `Allocated ${renderExact(allocated, invoiceDoc?.currency)} • difference ${renderExact(difference, invoiceDoc?.currency)} shown only when known`
      : "Allocated total and difference shown only when known";
    const lineContext = lineItems.length
      ? `${lineItems[0]?.description || `${lineItems.length} line item${lineItems.length === 1 ? "" : "s"}`} / ${money(invoiceDoc?.total_amount, invoiceDoc?.currency)} / ${invoiceDoc?.currency || "currency not stated"}`
      : "No invoice lines returned";
    const reviewed = Boolean(invoiceDoc) && !invoiceError;
    const matched = status?.match_status === "matched" || status?.two_way_match_passed === true;
    const coded = status?.gl_coding_status === "approved" || status?.gl_coding_status === "complete";
    const exceptionsClear = openExceptions.length === 0;
    const readinessNote = `Reviewed ${reviewed ? "✓" : "pending"} Matched ${matched ? "✓" : "pending"} Coded ${coded ? "✓" : "pending"} Exceptions clear ${exceptionsClear ? "✓" : `${openExceptions.length} open`}`;
    const financialNote = invoiceDoc?.total_amount != null
      ? `${money(invoiceDoc.total_amount, invoiceDoc.currency)} gross; approved credits/advances only; proposed payable separately`
      : "Gross amount not returned; approved credits/advances only; proposed payable separately";
    const supplierLine = invoiceDoc?.total_amount != null
      ? `${vendorName} / ${invoiceNumber} / ${money(invoiceDoc.total_amount, invoiceDoc.currency)}`
      : `${vendorName} / ${invoiceNumber} / amount not returned`;
    const approverWorkflow = status?.processing_step
      ? status.processing_step.replaceAll("_", " ")
      : status?.ap_status
        ? status.ap_status.replaceAll("_", " ")
        : loading ? "Loading…" : "Returned from backend";
    const blockingHref = openExceptions.length
      ? `/dashboard/ap/exceptions?returnTo=${encodeURIComponent(stepPath("approval"))}&returnLabel=AP%20processing`
      : !matched ? stepPath("matching")
        : !coded ? stepPath("coding")
          : null;

    const previewBlock = (
      <div className="ap-wiz-preview" data-preview-state={previewState.status}>
        {previewState.status === "ready" ? (
          previewState.kind === "pdf" && !canRenderPdfInline() ? (
            <div className="ap-wiz-preview-actions" data-preview-status="external-viewer">
              <span>This browser cannot display PDFs inline.</span>
              <a href={previewState.url} target="_blank" rel="noopener noreferrer">Open invoice PDF</a>
            </div>
          ) : previewState.kind === "pdf" ? (
            <iframe data-preview-kind="pdf" src={previewState.url} title={`Source invoice ${source?.file_name || "PDF"}`} />
          ) : (
            <img data-preview-kind={previewState.kind} src={previewState.url} alt={`Source invoice ${source?.file_name || "image"}`} />
          )
        ) : previewState.status === "loading" ? (
          <p role="status"><Loader2 size={16} aria-hidden="true" /> Loading source preview…</p>
        ) : previewState.status === "expired" ? (
          <div className="ap-wiz-preview-actions" data-preview-status="expired">
            <span>Document preview link expired.</span>
            <button type="button" className="ap-wiz-back" onClick={preview.retry}>Retry preview</button>
          </div>
        ) : previewState.status === "invalid" ? (
          <div className="ap-wiz-preview-actions" data-preview-status="invalid">
            <span>{previewState.detail}</span>
            <button type="button" className="ap-wiz-back" onClick={preview.retry}>Retry preview</button>
          </div>
        ) : previewState.status === "unavailable" ? (
          <div className="ap-wiz-preview-actions" data-preview-status="unavailable">
            <span>{previewState.detail}</span>
            <button type="button" className="ap-wiz-back" onClick={preview.retry}>Retry preview</button>
          </div>
        ) : (
          <p role="status">
            {invoiceError
              ? "Source document preview is unavailable. Open invoice review to retry loading the document."
              : "No authorized source document is bound to this invoice."}
          </p>
        )}
      </div>
    );

    const evidenceColumn = stepParam === "matching" ? (
      <div className="ap-wiz-col">
        <ApEvidenceCard icon="document" tone="brand" title="Invoice evidence" note={`${invoiceNumber} ${money(invoiceDoc?.total_amount, invoiceDoc?.currency)}`}>
          {previewBlock}
        </ApEvidenceCard>
        <ApEvidenceCard icon="cube" tone="teal" title="PO and receipt compare" note={compareNote} />
        {purchaseOrderError ? <p className="ap-wiz-notice" role="status">Purchase order details are unavailable for this user.</p> : null}
        {receiptError ? <p className="ap-wiz-notice" role="status">Receipt evidence could not be loaded.</p> : null}
        {!status?.purchase_order_id && !loading ? (
          <p className="ap-wiz-notice">No purchase order or receipt is linked to this invoice yet. Choose a match type and reference on the right.</p>
        ) : null}
      </div>
    ) : stepParam === "coding" ? (
      <div className="ap-wiz-col">
        <ApEvidenceCard icon="document" tone="brand" title="Document / line context" note={lineContext} />
        <ApEvidenceCard icon="document" tone="teal" title="Allocation check" note={allocationNote} />
      </div>
    ) : (
      <div className="ap-wiz-col">
        <ApEvidenceCard icon="document" tone="teal" title="Readiness checklist" note={readinessNote} />
        <ApEvidenceCard icon="document" tone="brand" title="Financial summary" note={financialNote} />
      </div>
    );

    const rightColumn = stepParam === "matching" ? (
      <div className="ap-wiz-col">
        <APMatchingPanel
          invoiceId={invoiceId}
          vendorId={invoiceDoc?.vendor_id}
          initialStatus={status}
          redirectTo={stepPath("coding")}
          onClose={() => undefined}
          onSaved={(next) => { if (!isCurrentView()) return; queryClient.setQueryData(["ap-status", invoiceId, workspaceId], next); void refresh().catch(() => undefined); }}
          embedded
          actionRef={matchActionRef}
          lineQuantities={lineItems.map((line) => line.quantity)}
          matchResult={matchResult}
        />
        {!statusAuthoritative && !loading ? <p className="ap-wiz-notice" role="status">Workflow status is unavailable. Matching cannot be confirmed until the saved status is read.</p> : null}
      </div>
    ) : stepParam === "coding" ? (
      <div className="ap-wiz-col">
        <GLCodingPanel
          invoiceId={invoiceId}
          currency={invoiceDoc?.currency}
          apStatus={apState || "coding"}
          glCodingStatus={status?.gl_coding_status ?? null}
          lineItems={lineItems}
          onCodingSaved={() => { void refresh().catch(() => undefined); }}
          actionRef={codingActionRef}
          onContinue={() => router.push(stepPath("approval"))}
        />
        {!statusAuthoritative && !loading ? (
          <p className="ap-wiz-notice" role="status">Workflow status is unavailable. Coding cannot be confirmed until the saved status is read.</p>
        ) : null}
      </div>
    ) : (
      <div className="ap-wiz-col">
        <ApField label="Supplier / invoice / amount" htmlFor="ap-approval-supplier">
          <input id="ap-approval-supplier" className="v3-input" value={supplierLine} placeholder="Atlas / INV-1001 / GBP 12,000" readOnly />
        </ApField>
        <ApField label="Approver / workflow" htmlFor="ap-approval-workflow">
          <input id="ap-approval-workflow" className="v3-input" value={approverWorkflow} placeholder="Returned from backend" readOnly />
        </ApField>
        <ApField label="Note (optional)" htmlFor="ap-approval-note">
          <input
            id="ap-approval-note"
            className="v3-input"
            value={approvalNote}
            onChange={(event) => setApprovalNote(event.target.value)}
            placeholder="Reviewed against PO and receipt"
          />
        </ApField>
        {readyToSubmit && !access.isLoading && !access.canManage ? (
          <p className="ap-wiz-notice" role="status">Finance management permission is required to submit this invoice.</p>
        ) : null}
        {submission.isSuccess ? (
          <p className="ap-wiz-notice" role="status">Submission recorded. The invoice status above confirms its approval workflow; payment remains a separate step.</p>
        ) : null}
        {submission.isError ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">Submission was not confirmed. Check the invoice status before retrying.</p>
        ) : null}
      </div>
    );

    const footer = stepParam === "matching" ? (
      <BoardActionBar>
        <BoardLinkAction href={returnTarget}>Back</BoardLinkAction>
        <BoardLinkAction onClick={() => document.getElementById("ap-match-purchase-order")?.focus()}>Change PO / receipt</BoardLinkAction>
        <BoardSecondaryAction onClick={() => router.push(`/dashboard/ap/exceptions?returnTo=${encodeURIComponent(stepPath("matching"))}&returnLabel=AP%20processing`)}>Resolve discrepancy</BoardSecondaryAction>
        <BoardPrimaryAction onClick={() => matchActionRef.current?.()} disabled={!access.canManage || !statusAuthoritative}>Confirm match and continue</BoardPrimaryAction>
      </BoardActionBar>
    ) : stepParam === "coding" ? (
      <BoardActionBar>
        <BoardLinkAction href={stepPath("matching")}>Back</BoardLinkAction>
        <BoardSecondaryAction disabled title="Split allocation is not supported by the mounted coding contract.">Add allocation</BoardSecondaryAction>
        <BoardPrimaryAction onClick={() => codingActionRef.current?.()} disabled={!access.canManage || !statusAuthoritative}>Confirm coding and continue</BoardPrimaryAction>
      </BoardActionBar>
    ) : (
      <BoardActionBar>
        <BoardLinkAction href={stepPath("coding")}>Back</BoardLinkAction>
        <BoardSecondaryAction onClick={() => blockingHref && router.push(blockingHref)} disabled={!blockingHref}>Review blocking step</BoardSecondaryAction>
        <BoardPrimaryAction
          onClick={() => void submit()}
          disabled={submitting || !readyToSubmit || !access.canManage || !statusAuthoritative}
        >
          {submitting ? "Submitting…" : "Submit for approval"}
        </BoardPrimaryAction>
      </BoardActionBar>
    );

    const mobileAction = stepParam === "matching"
      ? { label: "Confirm match and continue", onClick: () => matchActionRef.current?.(), disabled: !access.canManage || !statusAuthoritative }
      : stepParam === "coding"
        ? { label: "Confirm coding and continue", onClick: () => codingActionRef.current?.(), disabled: !access.canManage || !statusAuthoritative }
        : { label: "Submit for approval", onClick: () => void submit(), disabled: submitting || !readyToSubmit || !access.canManage || !statusAuthoritative };

    return (
      <BoardPage
        title={stepTitle}
        subtitle={stepSubtitle}
        footer={footer}
        mobileAction={mobileAction}
        mobileSecondary={{ label: "Back", href: returnTarget }}
      >
        <style>{AP_WIZARD_CSS}</style>
        <div className="ap-wiz">
          <ApStepStrip current={stepIndex} />
          {connectionIssue ? <p className="ap-wiz-notice ap-wiz-notice--error" role="status">Status refresh failed; retrying.</p> : null}
          <div className="ap-wiz-layout">
            {evidenceColumn}
            {rightColumn}
          </div>
        </div>
      </BoardPage>
    );
  }

  return (
    <>
      <main className={styles.page} data-step={stepParam || undefined}>
        <header className={styles.header}>
          <Link className={styles.backLink} href={returnTarget}><ArrowRight size={15} aria-hidden="true" />Back to queue</Link>
          <div className={styles.invoiceHeading}>
            <div className={styles.invoiceTitle}>
              <span className={styles.eyebrow}>{stepLabel ?? "Accounts payable · Invoice workflow"}</span>
              <h1>{invoiceDoc?.vendor_name || invoice?.vendor?.name || "Invoice"}</h1>
              <p>{invoiceDoc?.file_name || source?.file_name || `Invoice ${invoiceId.slice(0, 8)}`} · {money(invoiceDoc?.total_amount, invoiceDoc?.currency)}</p>
            </div>
            <span className={exceptionState ? styles.statusDanger : styles.status}>{apState ? apState.replaceAll("_", " ") : loading ? "Loading status" : "Status unavailable"}</span>
          </div>
          <nav className={styles.stageBar} aria-label="Invoice processing progress">
            {STAGES.map((stage, index) => {
              const done = index < currentStage || (index === 3 && readyToSubmit) || (index === 4 && ["awaiting_approval", "approved", "payment_ready", "paid", "reconciled"].includes(apState));
              const current = !done && index === currentStage;
              const className = [styles.stage, done ? styles.stageDone : "", current ? styles.stageCurrent : ""].filter(Boolean).join(" ");
              return <div key={stage.label} className={className} aria-current={current ? "step" : undefined}><span className={styles.stageDot}>{done ? <CheckCircle2 size={15} /> : current && loading ? <Loader2 size={15} /> : index + 1}</span><span>{stage.label}</span></div>;
            })}
          </nav>
          {progress !== null && <div className={styles.progressLine} role="progressbar" aria-label="Invoice processing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
          <p className={styles.progressMessage}>{loading ? "Loading saved workflow…" : status?.processing_message || (apState ? `Current step: ${status?.processing_step?.replaceAll("_", " ") || apState.replaceAll("_", " ")}` : "Workflow status unavailable.")}{connectionIssue ? <span role="status"> · Status refresh failed; retrying.</span> : status && statusQuery.isFetching ? <span role="status"> · Refreshing saved workflow status…</span> : null}</p>
        </header>

        <div className={styles.workGrid}>
          <section className={styles.documentColumn} aria-label="Invoice document and extracted data">
            <article className={styles.panel}>
              <div className={styles.panelHeader}><h2><FileText size={17} aria-hidden="true" />Source document</h2><span>{source?.file_name || invoiceDoc?.file_name || "Original file"}</span></div>
              <div className={styles.preview} data-preview-state={previewState.status}>
                {previewState.status === "ready" ? (
                  previewState.kind === "pdf" && !canRenderPdfInline() ? (
                    <div className={styles.previewFallback} data-preview-status="external-viewer">
                      <FileText size={28} aria-hidden="true" />
                      <strong>Open the invoice document</strong>
                      <span>This browser cannot display PDFs inline. The authorized source has been read and is ready to open.</span>
                      <a href={previewState.url} target="_blank" rel="noopener noreferrer">Open invoice PDF</a>
                    </div>
                  ) : previewState.kind === "pdf" ? (
                    <iframe data-preview-kind="pdf" src={previewState.url} title={`Source invoice ${source?.file_name || "PDF"}`} />
                  ) : (
                    <img data-preview-kind={previewState.kind} src={previewState.url} alt={`Source invoice ${source?.file_name || "image"}`} />
                  )
                ) : previewState.status === "loading" ? (
                  <p role="status"><Loader2 size={16} aria-hidden="true" /> Loading source preview…</p>
                ) : previewState.status === "expired" ? (
                  <div className={styles.previewFallback} data-preview-status="expired">
                    <strong>Document preview link expired</strong>
                    <span>For your security, document links expire. Request a new signed link to view the source.</span>
                    <button type="button" onClick={preview.retry}>Retry preview</button>
                  </div>
                ) : previewState.status === "invalid" ? (
                  <div className={styles.previewFallback} data-preview-status="invalid">
                    <strong>Preview is not a document</strong>
                    <span>{previewState.detail}</span>
                    <button type="button" onClick={preview.retry}>Retry preview</button>
                  </div>
                ) : previewState.status === "unavailable" ? (
                  <div className={styles.previewFallback} data-preview-status="unavailable">
                    <strong>Document preview unavailable</strong>
                    <span>{previewState.detail}</span>
                    <button type="button" onClick={preview.retry}>Retry preview</button>
                  </div>
                ) : (
                  <p role="status">{invoiceError ? "Source document preview is unavailable. Open invoice review to retry loading the document." : "No authorized source document is bound to this invoice."}</p>
                )}
              </div>
              <Link className={styles.textLink} href={`/dashboard/document/${invoiceId}?returnTo=${encodeURIComponent(processingPath)}&returnLabel=AP%20processing`}>Open full invoice review <ArrowRight size={15} aria-hidden="true" /></Link>
            </article>

            <article className={styles.panel}>
              <div className={styles.panelHeader}><h2>Invoice line items</h2><span>{lineItems.length} saved line{lineItems.length === 1 ? "" : "s"}</span></div>
              {invoiceError ? <p className={styles.empty} role="status">Invoice data could not be loaded.</p> : !lineItems.length ? <p className={styles.empty}>No saved line items are available for this invoice.</p> : <div className={styles.tableScroll}><table className={styles.dataTable}><thead><tr><th scope="col">Description</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Amount</th></tr></thead><tbody>{lineItems.map((line) => <tr key={line.id}><td>{line.description || "—"}</td><td>{line.quantity ?? "—"}</td><td>{money(line.unit_price, invoiceDoc?.currency)}</td><td>{money(line.amount, invoiceDoc?.currency)}</td></tr>)}</tbody></table></div>}
            </article>
          </section>

          <section className={styles.workflowColumn} aria-label="Accounts payable workflow details">
            <article className={styles.panel}>
              <div className={styles.panelHeader}><h2>Matching evidence</h2><span className={status?.match_status === "matched" ? styles.statusSuccess : styles.status}>{String(status?.match_status || "pending").replaceAll("_", " ")}</span></div>
              <div className={styles.matchSummary}><div><span>Mode</span><strong>{String(status?.ap_match_mode || "Not selected").replaceAll("_", " ")}</strong></div><div><span>2-way</span><strong>{status?.two_way_match_passed == null ? "Not reported" : status.two_way_match_passed ? "Passed" : "Needs review"}</strong></div>{status?.ap_match_mode === "three_way" && <div><span>3-way</span><strong>{status.three_way_match_passed == null ? "Not reported" : status.three_way_match_passed ? "Passed" : "Needs review"}</strong></div>}</div>
              {status?.purchase_order_id && <div className={styles.evidenceBlock}><h3>Purchase order</h3>{purchaseOrderError ? <p role="status">Purchase order details are unavailable for this user.</p> : purchaseOrder ? <dl className={styles.evidenceGrid}><div><dt>PO number</dt><dd>{purchaseOrder.po_number || "—"}</dd></div><div><dt>Amount</dt><dd>{money(purchaseOrder.amount, purchaseOrder.currency)}</dd></div><div><dt>Status</dt><dd>{purchaseOrder.is_open ? "Open" : "Closed"}</dd></div><div><dt>Issued</dt><dd>{purchaseOrder.issued_date || "—"}</dd></div></dl> : <p>Loading purchase order…</p>}<p className={styles.apiNote}>The available PO detail response is header-only; it does not expose PO lines for a direct line-by-line comparison.</p></div>}
              {status?.goods_receipt_id && <div className={styles.evidenceBlock}><h3>Selected goods receipt</h3>{receiptError ? <p role="status">Receipt evidence could not be loaded.</p> : selectedReceipt ? <><p>{selectedReceipt.receipt_number || selectedReceipt.id} · {selectedReceipt.status || "Status unavailable"} · {dateTime(selectedReceipt.received_at)}</p>{selectedReceipt.lines?.length ? <div className={styles.tableScroll}><table className={styles.dataTable}><thead><tr><th scope="col">Receipt line</th><th scope="col">Qty received</th><th scope="col">Qty accepted</th></tr></thead><tbody>{selectedReceipt.lines.map((line) => <tr key={line.id}><td>{line.description || line.sku || "—"}</td><td>{line.quantity_received}</td><td>{line.quantity_accepted ?? "—"}</td></tr>)}</tbody></table></div> : <p>No receipt line details were returned.</p>}</> : <p>Loading receipt evidence…</p>}</div>}
              {statusAuthoritative && apState && !FINAL.has(apState) && <button type="button" className={styles.secondaryButton} onClick={() => setMatchingOpen((open) => !open)}>{matchingOpen ? "Close matching options" : "Review matching options"}</button>}
              {matchingOpen && statusAuthoritative && <div className={styles.matchEditor}><APMatchingPanel invoiceId={invoiceId} vendorId={invoiceDoc?.vendor_id} initialStatus={status} redirectTo={processingPath} onClose={() => setMatchingOpen(false)} onSaved={(next) => { if (!isCurrentView()) return; queryClient.setQueryData(["ap-status", invoiceId, workspaceId], next); void refresh().catch(() => undefined); void apApi.getExceptions(invoiceId).then((items) => { if (isCurrentView()) setExceptions(safeList<APException>(items)); }).catch(() => undefined); }} /></div>}
            </article>

            <article className={styles.panel + (openExceptions.length ? " " + styles.exceptionPanel : "")}>
              <div className={styles.panelHeader}><h2>Exceptions and variance</h2><span>{openExceptions.length} open</span></div>
              {selectedExceptionId && !exceptionsLoadFailed && exceptions.length > 0 && !exceptions.some((item) => item.id === selectedExceptionId) && <p className={styles.empty} role="status">The selected exception is not present in the current invoice response.</p>}
              {exceptionsLoadFailed ? <p className={styles.empty} role="status">Exception records could not be loaded.</p> : exceptions.length ? <div className={styles.exceptionList}>{exceptions.map((item) => <section id={`ap-exception-${item.id}`} tabIndex={-1} key={item.id} className={`${styles.exception} ${item.id === selectedExceptionId ? styles.selectedException : ""}`}><div className={styles.exceptionTitle}><strong>{item.title || item.exception_type.replaceAll("_", " ")}</strong><span>{item.severity || item.status}</span></div>{item.description && <p>{item.description}</p>}{(item.expected_value != null || item.actual_value != null || item.variance != null) && <dl className={styles.varianceGrid}>{item.expected_value != null && <div><dt>Expected</dt><dd>{item.expected_value}</dd></div>}{item.actual_value != null && <div><dt>Actual</dt><dd>{item.actual_value}</dd></div>}{item.variance != null && <div><dt>Variance</dt><dd>{item.variance}</dd></div>}</dl>}<div className={styles.exceptionFooter}><span>{item.status.replaceAll("_", " ")}</span>{item.resolution_note && <span>Reason: {item.resolution_note}</span>}</div></section>)}</div> : <p className={styles.empty}>{status?.processing_message || "No exception records were returned for this invoice."}</p>}
              <Link className={styles.textLink} href={`/dashboard/ap/exceptions?returnTo=${encodeURIComponent(processingPath)}&returnLabel=AP%20processing`}>Open exception queue <ArrowRight size={15} aria-hidden="true" /></Link>
            </article>

            <ApprovalHistoryPanel history={approvalHistory.data} loading={approvalHistory.isLoading} failed={approvalHistory.isError} processingPath={processingPath} />

            {statusAuthoritative && (apState === "coding" || apState === "coding_exception") && <GLCodingPanel invoiceId={invoiceId} currency={invoiceDoc?.currency} apStatus={apState} glCodingStatus={status?.gl_coding_status ?? null} lineItems={lineItems} onCodingSaved={() => { void refresh().catch(() => undefined); }} />}
            {readyToSubmit && <article className={styles.readyPanel}><div><h2>Ready for approval</h2><p>Matching and GL coding are complete. Submission sends this invoice for human approval; it does not initiate payment.</p></div><button type="button" className={styles.primaryButton} onClick={() => void submit()} disabled={submitting || !access.canManage || !statusAuthoritative}>{submitting ? <Loader2 size={16} /> : <Send size={16} />}{submitting ? "Submitting…" : "Submit for approval"}</button></article>}
            {readyToSubmit && !access.isLoading && !access.canManage && <p className={styles.inlineNotice} role="status">Finance management permission is required to submit this invoice.</p>}
            {submission.isSuccess && <p className={styles.inlineNotice} role="status">Submission recorded. The invoice status above confirms its approval workflow; payment remains a separate step.</p>}
            {submission.isError && <p className={styles.inlineNotice} role="alert">Submission was not confirmed. Check the invoice status before retrying.</p>}
                        {apState === "awaiting_approval" && <ApprovalDecisionPanel
              items={approvalItems}
              selectedStep={selectedApprovalStep}
              loading={!statusAuthoritative || pendingApprovals.isLoading || overdueApprovals.isLoading}
              failed={pendingApprovals.isError || overdueApprovals.isError}
              currentUserId={currentUserId}
              workspaceId={workspaceId}
              deciding={Boolean(decidingStepId) || decideApproval.isPending}
              decidingStep={decidingStepId || decideApproval.variables?.stepId}
              claiming={claimApproval.isPending}
              claimingStep={claimApproval.variables}
              identities={approvalIdentities}
              dispatchReadable={dispatchRead.readable}
              dispatchFor={(stepId) => dispatchRead.byStep.get(stepId) ?? []}
              readbackFor={(stepId) => readbackByStep[stepId] ?? null}
              readbackPendingFor={readbackPendingStep}
              refusalFor={(stepId) => (decisionRefusal?.stepId === stepId ? decisionRefusal.text : null)}
              failure={!decisionFailure ? null : decisionFailure === "__network__"
                ? NETWORK_FAILURE_GUIDANCE
                : decisionErrorGuidance(decisionFailure)}
              onClaim={(stepId) => {
                // Claiming is a workflow write on the same step, so it is bound too.
                const verdict = approvalIdentities.get(stepId);
                if (!statusAuthoritative || !isCurrentView() || !verdict?.bound) return;
                claimApproval.mutate(stepId);
              }}
              onDecide={decideStep}
              onRetry={retryStep}
              onRecheck={(item) => { void reconcileStep(item); }}
            />}
            {FINAL.has(apState) && <article className={styles.panel}><h2>Workflow status</h2><p>{status?.processing_message || `This invoice is ${apState.replaceAll("_", " ")}.`}</p><Link className={styles.textLink} href={`/dashboard/document/${invoiceId}?returnTo=${encodeURIComponent(processingPath)}&returnLabel=AP%20processing`}>Return to invoice review <ArrowRight size={15} aria-hidden="true" /></Link></article>}
          </section>
        </div>
      </main>
    </>
  );
}

function ApprovalDecisionPanel({
  items, identities, selectedStep, loading, failed, currentUserId, workspaceId, deciding, decidingStep, claiming, claimingStep,
  dispatchReadable, dispatchFor, readbackFor, readbackPendingFor, refusalFor, failure, onClaim, onDecide, onRetry, onRecheck,
}: {
  items: ApprovalQueueItem[];
  identities: Map<string, ApprovalBindingVerdict>;
  selectedStep: string | null;
  loading: boolean;
  failed: boolean;
  currentUserId?: string;
  workspaceId: string;
  deciding: boolean;
  decidingStep?: string;
  claiming: boolean;
  claimingStep?: string;
  dispatchReadable: boolean;
  dispatchFor: (stepId: string) => Array<{ key: string; record: ApprovalDispatch }>;
  readbackFor: (stepId: string) => StepReadback | null;
  readbackPendingFor: string;
  refusalFor: (stepId: string) => string | null;
  failure: { title: string; body: string } | null;
  onClaim: (stepId: string) => void;
  onDecide: (attempt: ApprovalAttempt) => Promise<void>;
  onRetry: (entry: { key: string; record: ApprovalDispatch }) => Promise<void>;
  onRecheck: (item: ApprovalQueueItem) => void;
}) {
  // A step whose identity could not be bound to this invoice is counted separately
  // so the header never implies more decidable work than the panel can offer.
  const blocked = items.filter((item) => !identities.get(item.step_id)?.bound).length;
  const decidable = items.length - blocked;
  return <article className={styles.panel}>
    <div className={styles.panelHeader}><h2>Human approval</h2><span>{items.length ? (blocked ? `${decidable} of ${items.length} actionable` : `${items.length} approval step${items.length === 1 ? "" : "s"}`) : "Pending"}</span></div>
    {!dispatchReadable && <p className={styles.approvalNotice} role="alert">This browser could not read its decision records, so approval controls stay closed. Allow site storage, then reload.</p>}
    {failure && <p className={styles.approvalNotice} role="alert"><strong>{failure.title}.</strong> {failure.body}</p>}
    {items.length ? <div className={styles.approvalTasks}>{items.map((item) => <ApprovalDecisionCard
      key={item.step_id}
      item={item}
      identity={identities.get(item.step_id) ?? { bound: false, reason: "missing-identity", detail: "" }}
      currentUserId={currentUserId}
      workspaceId={workspaceId}
      deciding={deciding}
      savingDecision={deciding && decidingStep === item.step_id}
      claiming={claiming}
      claimingThisStep={claiming && claimingStep === item.step_id}
      dispatchReadable={dispatchReadable}
      unresolved={dispatchFor(item.step_id)}
      readback={readbackFor(item.step_id)}
      readbackPending={readbackPendingFor === item.step_id}
      refusal={refusalFor(item.step_id)}
      onClaim={onClaim}
      onDecide={onDecide}
      onRetry={onRetry}
      onRecheck={onRecheck}
    />)}</div> : loading ? <p className={styles.empty} role="status">Checking approval access…</p> : failed ? <p className={styles.empty} role="alert">Approval access could not be verified. Retry from the Approvals queue.</p> : <p className={styles.empty} role="status">{selectedStep ? "This approval step is no longer assigned to your current workspace account." : "No approval step for this invoice is currently assigned to your account."}</p>}
  </article>;
}

function ApprovalDecisionCard({ item, identity, currentUserId, workspaceId, deciding, savingDecision, claiming, claimingThisStep, dispatchReadable, unresolved, readback, readbackPending, refusal, onClaim, onDecide, onRetry, onRecheck }: {
  item: ApprovalQueueItem;
  identity: ApprovalBindingVerdict;
  currentUserId?: string;
  workspaceId: string;
  deciding: boolean;
  savingDecision: boolean;
  claiming: boolean;
  claimingThisStep: boolean;
  dispatchReadable: boolean;
  unresolved: Array<{ key: string; record: ApprovalDispatch }>;
  readback: StepReadback | null;
  readbackPending: boolean;
  refusal: string | null;
  onClaim: (stepId: string) => void;
  onDecide: (attempt: ApprovalAttempt) => Promise<void>;
  onRetry: (entry: { key: string; record: ApprovalDispatch }) => Promise<void>;
  onRecheck: (item: ApprovalQueueItem) => void;
}) {
  // The note belongs to this exact step: it is restored for the same step after
  // a settings or MFA round trip, and a different step never inherits it.
  const [comment, setComment] = useState(() => {
    const store = approvalStorage();
    if (!store || !currentUserId) return "";
    return readDraft(store, workspaceId, currentUserId, item.step_id, { maxAgeMs: SAFE_STATE_IDLE_MS });
  });
  // The open confirmation, captured once with its own exact-attempt id. Nothing
  // is despatched without it, and every retry of it repeats the same id.
  const [attempt, setAttempt] = useState<ApprovalAttempt | null>(null);
  const groupStep = Boolean(item.approver_group_id);
  const claimedByMe = groupStep && Boolean(currentUserId) && item.claimed_by === currentUserId;
  const unclaimed = groupStep && !item.claimed_by;
  const claimedByOther = groupStep && Boolean(item.claimed_by) && Boolean(currentUserId) && !claimedByMe;
  const claimIdentityUnknown = groupStep && Boolean(item.claimed_by) && !currentUserId;
  // A step that is not bound to the invoice on screen is never decidable here,
  // whatever the group-claim state says.
  const identityBound = identity.bound && (!groupStep || claimedByMe);
  // The same lock the approvals queue keeps: an unresolved attempt on this exact
  // step stays closed until the approval record answers, and a browser whose
  // records could not be read claims nothing.
  const lockActive = unresolved.length > 0 || !dispatchReadable || readbackPending;
  const canDecide = identityBound && !deciding && !lockActive;
  const note = (text: string) => {
    setComment(text);
    const store = approvalStorage();
    if (store && currentUserId) saveDraft(store, { workspaceId, userId: currentUserId, stepId: item.step_id, text });
  };
  function openConfirmation(action: AttemptAction) {
    if (!canDecide) return;
    setAttempt(buildAttempt({
      workspaceId,
      userId: currentUserId ?? "",
      record: attemptRecordOf(item),
      action,
      comment,
      // One exact-attempt id per confirmation: persisted with the claim before
      // the request leaves the browser and repeated unchanged on a retry.
      attemptId: newAttemptId(),
    }));
  }

  return <section className={styles.approvalTask} aria-labelledby={`approval-step-${item.step_id}`} data-approval-bound={identity.bound ? "true" : "false"}>
    <div className={styles.approvalTaskHeader}>
      <div><h3 id={`approval-step-${item.step_id}`}>{item.step_name} · Step {item.step_number}</h3><p>{item.document_number || "Invoice"} · {item.vendor_name || "Unknown supplier"}</p></div>
      <span>{money(item.total_amount, item.currency)}</span>
    </div>
    {!identity.bound && <p className={styles.approvalNotice} role="alert" data-approval-conflict={identity.reason}>
      {identity.detail} It stays in the queue; decide it from the invoice it belongs to.
    </p>}
    {identity.bound && groupStep && <p className={styles.approvalNotice} role="status">{claimedByMe ? "Claimed by you" : unclaimed ? "Claim this group step before deciding." : claimedByOther ? "This group step is claimed by another approver." : claimIdentityUnknown ? "Claim ownership could not be verified for this account." : "Claim ownership could not be verified for this group step."}</p>}
    {identity.bound && unclaimed && <button type="button" className={styles.secondaryButton} onClick={() => onClaim(item.step_id)} disabled={claiming}>{claimingThisStep ? <Loader2 size={15} /> : null}{claimingThisStep ? "Claiming…" : "Claim approval"}</button>}
    {readbackPending && <p className={styles.approvalNotice} role="status">Checking the current state of this step…</p>}
    {unresolved.length > 0 && <p className={styles.approvalNotice} role="alert">
      A decision for this step was sent and has not been settled yet. The controls stay locked until the approval record answers.{" "}
      <button type="button" className={styles.secondaryButton} onClick={() => onRecheck(item)}>Check again</button>{" "}
      {/* The one safe repetition: the same attempt, with the same
          exact-attempt id, decision and note. Offered only when the exact
          payload can still be recovered from the record. */}
      {retryableDispatch(unresolved[0].record) && retryPayloadOf(unresolved[0].record) ? (
        <button type="button" className={styles.secondaryButton} disabled={deciding} onClick={() => { void onRetry(unresolved[0]); }}>
          {savingDecision ? "Sending…" : "Send this attempt again"}
        </button>
      ) : null}
    </p>}
    {readback && unresolved.length === 0 && <p className={styles.approvalNotice} role={readbackUnlocks(readback) ? "status" : "alert"}>{readback.detail}</p>}
    {refusal && <p className={styles.approvalNotice} role="alert">{refusal}</p>}
    <label className={styles.approvalComment}>Comment{attempt?.action === "rejected" ? " (required for rejection)" : " (optional)"}
      <textarea value={comment} onChange={(event) => note(event.target.value)} rows={2} maxLength={2000} disabled={!canDecide || deciding} />
    </label>
    <div className={styles.approvalActions}>
      <button type="button" className={styles.secondaryButton} onClick={() => openConfirmation("rejected")} disabled={!canDecide || deciding}><XCircle size={15} /> Reject</button>
      <button type="button" className={styles.primaryButton} onClick={() => openConfirmation("approved")} disabled={!canDecide || deciding}><CheckCircle2 size={15} /> Approve</button>
    </div>
    {attempt && <div className={styles.approvalConfirm} role="group" aria-label="Confirm approval decision">
      <p>Confirm {attempt.action === "approved" ? "approval" : "rejection"} for this invoice?</p>
      <button type="button" className={styles.secondaryButton} onClick={() => setAttempt(null)} disabled={deciding}>Cancel</button>
      <button type="button" className={attempt.action === "approved" ? styles.primaryButton : styles.dangerButton} disabled={!canDecide || deciding || (attempt.action === "rejected" && !comment.trim())} onClick={() => { void onDecide(attempt).then(() => setAttempt(null)).catch(() => undefined); }}>
        {savingDecision ? <Loader2 size={15} /> : null}{savingDecision ? "Saving…" : `Confirm ${attempt.action === "approved" ? "approval" : "rejection"}`}
      </button>
    </div>}
  </section>;
}

function ApprovalHistoryPanel({ history, loading, failed, processingPath }: { history?: DocumentApprovalTimeline[]; loading: boolean; failed: boolean; processingPath: string }) {
  // Kevin's finding: the panel checked only `workflow.id` and then called `.replaceAll` on
  // `workflow.workflow_type`, `workflow.status`, `step.decision` and `event.action`. One
  // sparse payload threw inside render and took the whole AP-processing route into the
  // error boundary. Every nested field is validated before it is rendered now, and
  // anything unreadable is dropped and reported as partial — never as "no history".
  const safe = readApprovalHistory(history);
  const unreadable = !loading && !failed && safe.unreadable;
  const gapNote = approvalHistoryGapNote(safe);
  return <article className={styles.panel}>
    <div className={styles.panelHeader}><h2>Approval history</h2><span>{loading ? "Loading" : unreadable ? "Unavailable" : safe.partial ? `${safe.workflows.length} workflow${safe.workflows.length === 1 ? "" : "s"} · partial` : `${safe.workflows.length} workflow${safe.workflows.length === 1 ? "" : "s"}`}</span></div>
    {failed || unreadable ? <p className={styles.empty} role="status">Approval history is unavailable for this user.</p> : safe.workflows.length ? <div className={styles.timeline}>
      {gapNote && <p className={styles.empty} role="status" data-approval-history-gap="true">{gapNote}</p>}
      {safe.workflows.map((workflow) => <section key={workflow.id} data-approval-workflow-id={workflow.id}>
        <div className={styles.timelineHeading}><strong>{workflow.workflow_type.replaceAll("_", " ")}</strong><span>{workflow.status.replaceAll("_", " ")}</span></div>
        <ol>{workflow.steps.map((step) => <li key={step.id}>
          <strong>{step.step_name}</strong>
          <span>{step.approver_role ?? "Role not returned"}{step.approver_group_id ? " · group assigned" : step.approver_id ? ` · approver ${step.approver_id.slice(0, 8)}` : " · unassigned"}</span>
          <span data-approval-step-decision={step.decision ? "recorded" : step.decision_unreadable ? "unreadable" : step.claimed_by ? "claimed" : "open"}>{step.decision ? `${step.decision.replaceAll("_", " ")}${step.decided_at ? ` · ${dateTime(step.decided_at)}` : ""}` : step.decision_unreadable ? "Decision not readable" : step.claimed_by ? "Claimed" : "Pending"}</span>
          {step.comment && <p>{step.comment}</p>}
        </li>)}</ol>
        {workflow.history.length > 0 && <div className={styles.auditEvents}><h3>Recorded decision events</h3>{workflow.history.map((event) => <div key={event.id}>
          <span>{event.action.replaceAll("_", " ")}{event.old_status || event.new_status ? ` · ${event.old_status ?? "unknown"} → ${event.new_status ?? "unknown"}` : ""}</span>
          <time>{event.created_at ? dateTime(event.created_at) : "Time not returned"}</time>
          {event.comment && <p>{event.comment}</p>}
        </div>)}</div>}
      </section>)}</div> : <p className={styles.empty}>No approval history is available. This endpoint exposes approval events; general audit-log history is not available through the current frontend API.</p>}
    <Link className={styles.textLink} href={`/dashboard/approvals?returnTo=${encodeURIComponent(processingPath)}&returnLabel=AP%20processing`}>Open approvals <ArrowRight size={15} aria-hidden="true" /></Link>
  </article>;
}

