"use client";

// AP-14 — Approval decision · /dashboard/approvals
//
// Approved composition: the record fields and decision note above two evidence
// cards, with the pinned action bar (Back / Reject / Return for correction /
// Approve). The mounted approval queue reads, claim action and decision
// mutation stay wired to this screen.
//
// One decision is one immutable attempt: the workspace, user, invoice, workflow,
// step, record version, action and draft comment are captured when the operator
// opens the confirmation, and the confirmation is despatched only while that
// capture still describes the record on screen. An uncertain response is never
// guessed at — the screen awaits an authoritative readback of that exact step
// and keeps the controls locked until the record says it is still awaiting a
// decision.

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { approvalsApi, type ApprovalQueueItem } from "@/api/approvals";
import {
  useDecideApproval,
  useOverdueApprovals,
  usePendingApprovals,
  useApprovalReadiness,
} from "@/hooks/useApprovalsInsightsPO";
import { useClaimApprovalStep } from "@/hooks/useAP";
import {
  approvalDecisionState,
  authorityLabel,
  decisionErrorCode,
  decisionErrorGuidance,
  decisionFailureKind,
  NETWORK_FAILURE_GUIDANCE,
  readApprovalReadiness,
  secondaryDecisionState,
} from "@/lib/approvalReadiness";
import {
  attemptProblem,
  attemptProblemText,
  approvalStorage,
  attemptRecordOf,
  buildAttempt,
  dispatchKeysForStep,
  dispatchStoreReadable,
  isDispatchInFlight,
  newAttemptId,
  readAttempt,
  readDraft,
  readStepDispatchEntries,
  retryableDispatch,
  retryPayloadOf,
  saveAttempt,
  saveDraft,
  type ApprovalAttempt,
  type ApprovalDispatch,
  type AttemptAction,
} from "@/lib/approvalAttempt";
import { retryDispatch, runDispatch, settleStepRecords } from "@/lib/approvalDecisionFlow";
import {
  classifyStepReadback,
  readbackUnlocks,
  type StepReadback,
} from "@/lib/approvalReadback";
import { useAppStore } from "@/store/useAppStore";
import { money as formatMoney } from "@/lib/money";
import { recordArray } from "@/lib/response-validation";
import { SAFE_STATE_IDLE_MS } from "@/lib/safeState";
import {
  BoardActionBar,
  BoardCardGrid,
  BoardDangerAction,
  BoardLinkAction,
  BoardPage,
  BoardPrimaryAction,
  BoardSecondaryAction,
} from "@/components/supplier-procurement/BoardKit";
import {
  AP_WIZARD_CSS,
  ApEvidenceCard,
  ApField,
} from "@/components/documents/APMatchingPanel";

function money(n: number | null | undefined, currency?: string | null) {
  return formatMoney(n, currency);
}


/** The readback that resolved a decision, and the exact step it resolved. */
interface ScopedReadback extends StepReadback {
  stepId: string;
}

export default function ApprovalsPage() {
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id) ?? "";
  const userId = useAppStore((s) => s.user?.user_id) ?? "";
  // Keyed on the exact workspace and user: a workspace or session change remounts
  // the board, so no draft, selection or pending confirmation survives into
  // another tenant.
  return (
    <Suspense fallback={<div className="sk-canvas sk-canvas--wq"><div className="sk-card"><div className="sk-skeleton" style={{ height: 240 }} /></div></div>}>
      <ApprovalDecisionBoard key={`${workspaceId}:${userId}`} />
    </Suspense>
  );
}

function ApprovalDecisionBoard() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const pending = usePendingApprovals();
  const readiness = useApprovalReadiness();
  const overdue = useOverdueApprovals();
  const decide = useDecideApproval();
  const claim = useClaimApprovalStep();
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id) ?? "";
  const userId = useAppStore((s) => s.user?.user_id) ?? "";

  const urlStep = searchParams.get("approvalStep") ?? "";
  // The step this workspace and user were last on, before a settings or MFA
  // round trip. The draft itself is kept per step, separately.
  const restored = useMemo<ApprovalAttempt | null>(() => {
    const store = approvalStorage();
    if (!store) return null;
    // Restored for this exact workspace and user, and only while it is fresh:
    // an untouched selection past the idle window does not reopen by itself.
    return readAttempt(store, workspaceId, userId, { maxAgeMs: SAFE_STATE_IDLE_MS });
  }, [workspaceId, userId]);

  // An explicit request in the URL outranks the stored selection, and the stored
  // selection outranks the queue's own first row. A step that has been bound is
  // never silently swapped for another invoice.
  const [chosenStepId, setChosenStepId] = useState(() => (urlStep ? "" : restored?.stepId || ""));
  const [pinnedStepId, setPinnedStepId] = useState("");
  // The immutable confirmation that is open. Nothing is despatched without it,
  // and it is only despatched while it still matches the record on screen.
  const [confirmation, setConfirmation] = useState<ApprovalAttempt | null>(null);
  const [decisionFailure, setDecisionFailure] = useState<string | null>(null);
  const [readback, setReadback] = useState<ScopedReadback | null>(null);
  const [readbackPending, setReadbackPending] = useState(false);
  const [bindingRefusal, setBindingRefusal] = useState<{ stepId: string; text: string } | null>(null);
  // The note typed for one exact step. A note is never carried across steps.
  const [noteState, setNoteState] = useState<{ stepId: string; text: string }>({ stepId: "", text: "" });
  // Bumped whenever a dispatch record changes, so the lock re-renders.
  const [dispatchTick, setDispatchTick] = useState(0);
  // A dispatch in progress: the claim, the send and the settled state.
  const [dispatching, setDispatching] = useState(false);
  const reconciledRef = useRef("");
  // The context a confirmation is bound to, kept as it is *now*. Awaiting the
  // claim is asynchronous, so the decision may only be sent while the screen
  // that opened it is still showing the same tenant, user, step and authority.
  const contextRef = useRef<{
    step: ApprovalQueueItem | null;
    approveAllowed: boolean;
    secondaryAllowed: boolean;
  }>({ step: null, approveAllowed: false, secondaryAllowed: false });

  const pendingRows = recordArray<ApprovalQueueItem>(pending.data);
  const overdueRows = recordArray<ApprovalQueueItem>(overdue.data);
  const malformed = (!pending.isLoading && !pending.isError && pending.data !== undefined && pendingRows === null)
    || (!overdue.isLoading && !overdue.isError && overdue.data !== undefined && overdueRows === null);
  const items = useMemo(() => {
    const combined = [...(pendingRows ?? []), ...(overdueRows ?? [])];
    return combined.filter((item, index, all) => all.findIndex((candidate) => candidate.step_id === item.step_id) === index);
  }, [pendingRows, overdueRows]);

  // A step that was requested — by the URL, by the operator, or pinned as the
  // queue's first row — is binding. If it is not in the queue the screen says
  // so; it never falls through to another invoice in its place.
  const loading = pending.isLoading || overdue.isLoading;
  const failed = pending.isError || overdue.isError;
  const requestedStep = urlStep || chosenStepId || pinnedStepId;
  const requestedMissing = Boolean(requestedStep) && !loading && !items.some((item) => item.step_id === requestedStep);
  const selected = requestedStep
    ? items.find((item) => item.step_id === requestedStep) ?? null
    : null;

  // The queue opens on its first row and that row is then pinned, so a later
  // refetch cannot swap the invoice under the operator's hands.
  /* eslint-disable react-hooks/set-state-in-effect -- a latch, written once the
     queue has actually been read; it is the row the operator is bound to. */
  useEffect(() => {
    if (pinnedStepId || urlStep || chosenStepId) return;
    if (loading || failed || malformed || items.length === 0) return;
    setPinnedStepId(items[0].step_id);
  }, [pinnedStepId, urlStep, chosenStepId, loading, failed, malformed, items]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // ── The note belongs to the exact step on screen ──────────────────────────
  // A URL step, a queue click or a refetch never inherits the note written for
  // a different step: the draft is read for this step only.
  const selectedStepId = selected?.step_id ?? "";
  const storedDraft = useMemo(() => {
    const store = approvalStorage();
    if (!store || !workspaceId || !userId || !selectedStepId) return "";
    return readDraft(store, workspaceId, userId, selectedStepId, { maxAgeMs: SAFE_STATE_IDLE_MS });
  }, [workspaceId, userId, selectedStepId]);
  const note = selectedStepId && noteState.stepId === selectedStepId ? noteState.text : storedDraft;
  function setNote(text: string) {
    if (!selectedStepId) return;
    setNoteState({ stepId: selectedStepId, text });
    const store = approvalStorage();
    if (store && workspaceId && userId) {
      saveDraft(store, { workspaceId, userId, stepId: selectedStepId, text });
    }
  }

  // ── Unresolved dispatches recorded for this exact step ────────
  // A decision that may already have been written stays locked until the
  // approval record says what happened to it — across a reload, a step switch,
  // an MFA round trip or a restart.
  const dispatchRead = useMemo<{
    readable: boolean;
    entries: Array<{ key: string; record: ApprovalDispatch }>;
  }>(() => {
    // `dispatchTick` is bumped after every dispatch record change, so the read
    // happens again; the guard keeps it a real read of the store.
    if (dispatchTick < 0) return { readable: false, entries: [] };
    const store = approvalStorage();
    // A storage that is blocked or whose blob cannot be parsed cannot prove that
    // nothing is outstanding: that is "not known", and the controls stay shut.
    if (!store || !dispatchStoreReadable(store)) return { readable: false, entries: [] };
    if (!workspaceId || !userId || !selectedStepId || !selected) return { readable: true, entries: [] };
    return {
      readable: true,
      entries: readStepDispatchEntries(store, {
        workspaceId,
        userId,
        documentId: selected.document_id,
        workflowId: selected.workflow_id,
        stepId: selected.step_id,
      }),
    };
  }, [workspaceId, userId, selectedStepId, selected, dispatchTick]);
  const unsettled = dispatchRead.entries;
  const dispatchUnreadable = !dispatchRead.readable;
  const unresolved = unsettled.length > 0 || dispatchUnreadable;

  const safeReturn = searchParams.get("returnTo");
  const returnTarget = safeReturn?.startsWith("/dashboard/") ? safeReturn : "/dashboard/work-queue";

  const isGroupStep = Boolean(selected?.approver_group_id);
  const isClaimed = Boolean(isGroupStep && selected?.claimed_by);
  const claimingThis = claim.isPending && claim.variables === selected?.step_id;
  const deciding = decide.isPending || dispatching;

  // Readiness is advisory. It shapes what the screen may say and offer; the
  // decision route re-checks permission, authority and MFA freshness.
  // A readiness body that is not the published shape is "not known", never a
  // confident answer and never a crash on the decision screen.
  const readinessData = readApprovalReadiness(readiness.data);
  const decisionState = approvalDecisionState(readinessData, null, { loading: readiness.isLoading });
  const authority = authorityLabel(readinessData?.invoice.caller_authorities);
  const failure = !decisionFailure ? null : decisionFailure === "__network__"
    ? NETWORK_FAILURE_GUIDANCE
    : decisionErrorGuidance(decisionFailure, { canManage: readinessData?.can_manage_approval_setup === true });
  const secondary = secondaryDecisionState(readinessData);

  const readbackForThisStep = readback && selected && readback.stepId === selected.step_id ? readback : null;
  const refusalForThisStep = bindingRefusal && selected && bindingRefusal.stepId === selected.step_id
    ? bindingRefusal
    : null;
  // The controls stay locked while a readback is in flight, while the record
  // says this step is decided, missing or unreadable, and while an unresolved
  // dispatch for this exact step has not been reconciled yet.
  const lockActive = readbackPending
    || Boolean(readbackForThisStep && !readbackUnlocks(readbackForThisStep))
    || Boolean(refusalForThisStep)
    || unresolved
    || dispatchUnreadable;

  const canDecide = Boolean(selected) && decisionState.allowed && !deciding && !lockActive;
  const canRejectReturn = Boolean(selected) && secondary.allowed && !deciding && !lockActive;
  // The confirmation is gated by the same rule as its own action: Reject and
  // Return need permission and a fresh step-up, never a monetary approval limit.
  const confirmAllowed = !confirmation
    ? false
    : confirmation.action === "approved"
      ? decisionState.allowed
      : secondary.allowed;
  const canConfirm = Boolean(confirmation)
    && Boolean(selected)
    && confirmAllowed
    && !deciding
    && !lockActive
    && (confirmation?.action === "approved" || (confirmation?.comment.trim().length ?? 0) > 0);

  // A ref, not state, so it holds the live context without re-rendering: a
  // decision that was awaited mid-flight is compared with the screen that is
  // on it now, not with the one that opened the confirmation.
  useEffect(() => {
    contextRef.current = {
      step: selected,
      approveAllowed: decisionState.allowed,
      secondaryAllowed: secondary.allowed,
    };
  });

  // Keep the exact step through a settings or MFA round trip. The draft itself
  // lives per step; this record only says which step the operator was on.
  useEffect(() => {
    const store = approvalStorage();
    if (!store || !workspaceId || !userId || !selected) return;
    saveAttempt(store, buildAttempt({
      workspaceId,
      userId,
      record: attemptRecordOf(selected),
      action: confirmation?.action ?? "approved",
      comment: note,
    }));
  }, [workspaceId, userId, selected, confirmation, note]);

  function openDecision(action: AttemptAction) {
    if (!selected) return;
    setBindingRefusal(null);
    setReadback(null);
    const snapshot = buildAttempt({
      workspaceId,
      userId,
      record: attemptRecordOf(selected),
      action,
      comment: note,
      // One exact-attempt id per confirmation: generated here, persisted with
      // the dispatch record before the request leaves the browser, and repeated
      // unchanged by every retry of this same confirmation.
      attemptId: newAttemptId(),
    });
    setConfirmation(snapshot);
  }

  function chooseStep(stepId: string) {
    setChosenStepId(stepId);
    setConfirmation(null);
    setReadback(null);
    setBindingRefusal(null);
    setDecisionFailure(null);
    // The note is not touched here: each step keeps its own draft, so moving to
    // another step can never hand it the note written for this one.
    // Keep the choice in the URL so a reload or an MFA round trip returns to the
    // same step rather than to whichever row happens to be first.
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    params.set("approvalStep", stepId);
    router.replace(`${pathname}?${params.toString()}`);
  }

  function showQueue() {
    setChosenStepId("");
    setPinnedStepId("");
    setConfirmation(null);
    setReadback(null);
    setBindingRefusal(null);
    setDecisionFailure(null);
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    params.delete("approvalStep");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  /**
   * Re-read the approval record for this invoice and classify exactly this step
   * in its exact workflow. Nothing else settles the question: not a background
   * queue refetch, and not another row appearing in the queue.
   */
  async function readbackStep(
    documentId: string,
    workflowId: string,
    stepId: string,
  ): Promise<ScopedReadback> {
    const context = { documentId, workflowId, stepId };
    try {
      const timeline = await approvalsApi.getHistory(documentId);
      return { ...classifyStepReadback(timeline, context), stepId };
    } catch {
      // A readback that never arrived answers nothing, and keeps the lock.
      return { ...classifyStepReadback(null, context), stepId };
    }
  }

  /**
   * Settle the unresolved attempts of ONE exact step against the record.
   *
   * The rule is `settleDispatch` (through `settleStepRecords`, the one
   * implementation both decision screens call), and it has exactly two ways
   * out, both of them the server's answer and neither of them the client's own
   * reasoning:
   *
   *   - the record says the step is decided or missing — the question is over;
   *   - the server answered this exact attempt with a published no-effect refusal.
   *
   * A pending readback, a queue refetch, a changed row, a lost response, a
   * timeout, an aborted request, a reload, a 5xx and a request that is still on
   * the wire each release nothing: every one of them is silent about whether
   * the write landed. Whether the request was still on the wire is captured
   * *before* the reads, because a read taken while the POST was in flight is not
   * evidence whatever the promise does afterwards.
   */
  async function reconcileRecord(step: ApprovalQueueItem): Promise<void> {
    const store = approvalStorage();
    if (!store) return;
    const scope = {
      workspaceId,
      userId,
      documentId: step.document_id,
      workflowId: step.workflow_id,
      stepId: step.step_id,
    };
    // Captured before anything is read: a read taken while this tab's request
    // is still on the wire settles nothing.
    const inFlight = new Set(dispatchKeysForStep(store, scope).filter(isDispatchInFlight));
    setReadbackPending(true);
    const scoped = await readbackStep(step.document_id, step.workflow_id, step.step_id);
    // The queue and readiness are re-read so the screen shows the current row
    // and the current limit; neither of them is evidence about this attempt.
    await Promise.all([pending.refetch(), overdue.refetch()]);
    await readiness.refetch();
    setReadback(scoped);
    const settled = await settleStepRecords({
      storage: store,
      scope,
      readback: scoped.state,
      inFlight: (key) => inFlight.has(key),
    });
    if (settled.cleared.length > 0) reconciledRef.current = "";
    setDispatchTick((tick) => tick + 1);
    setReadbackPending(false);
  }

  /* Restore the lock. An unresolved dispatch recorded for this exact step is
     reconciled against the record as soon as the step is on screen again —
     after a reload, a navigation, an invoice switch or an MFA round trip.
     Nothing about it is trusted from the browser: the lock only lifts when the
     approval record says what happened. */
  useEffect(() => {
    if (!selected || unsettled.length === 0) return;
    const key = `${workspaceId}:${userId}:${selected.step_id}`;
    if (reconciledRef.current === key) return;
    reconciledRef.current = key;
    // The exact recorded key is reconciled; whether the rule above lets it go
    // is `settleDispatch`'s answer, never this read on its own.
    void reconcileRecord(selected);
    // The unresolved dispatch for this step is the only trigger: the readback
    // itself runs once per step and is not a render dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, unsettled, workspaceId, userId]);

  async function reloadQueue() {
    if (!selected) return;
    if (unsettled.length > 0) await reconcileRecord(selected);
    setDecisionFailure(null);
    setBindingRefusal(null);
  }

  /**
   * Repeat ONE unresolved attempt — the same step, decision, note and
   * exact-attempt id — so the route answers a replay of the attempt that may
   * already have been recorded, instead of deciding the invoice twice.
   */
  async function retryRecording(entry: { key: string; record: ApprovalDispatch }) {
    const store = approvalStorage();
    if (!store || !selected) return;
    const result = await retryDispatch({
      storage: store,
      key: entry.key,
      record: entry.record,
      send: (payload) => decide.mutateAsync(payload).then((answer) => answer.outcome ?? null),
      // A retry repeats the original bound financial version and payload only
      // while the screen still shows the same tenant, invoice, step, version
      // and action. Anything else keeps the lock and sends nothing.
      live: () => {
        const nowState = useAppStore.getState();
        const liveNow = contextRef.current;
        return {
          attempt: liveNow.step
            ? buildAttempt({
                workspaceId: nowState.activeWorkspace?.id ?? "",
                userId: nowState.user?.user_id ?? "",
                record: attemptRecordOf(liveNow.step),
                action: entry.record.action,
                comment: entry.record.payloadComment,
              })
            : null,
          allowed: entry.record.action === "approved" ? liveNow.approveAllowed : liveNow.secondaryAllowed,
        };
      },
    });
    if (result.kind === "answered") {
      setBindingRefusal(null);
      setDecisionFailure(null);
    } else if (result.kind === "unanswered") {
      const code = decisionErrorCode(result.error);
      const kind = decisionFailureKind(result.error);
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
    } else if (result.kind === "no-retry" && result.reason === "binding") {
      setBindingRefusal({ stepId: entry.record.stepId, text: attemptProblemText(result.problem ?? "record-missing") });
    } else if (result.kind === "no-retry" && result.reason === "no-coordination") {
      setBindingRefusal({
        stepId: entry.record.stepId,
        text: "This browser cannot coordinate a retry safely with your other open tabs, so nothing was sent. The step stays locked until its record answers.",
      });
    }
    setDispatchTick((tick) => tick + 1);
    // Only the record's own answer settles what is left of it.
    await reconcileRecord(selected);
  }

  async function commit(bound: ApprovalAttempt) {
    if (!selected || !canConfirm) return;
    // Prove the capture still describes the record on screen before anything is
    // sent. A changed amount, another invoice or a different tenant is refused
    // here, not silently despatched.
    const live = buildAttempt({
      workspaceId,
      userId,
      record: attemptRecordOf(selected),
      action: bound.action,
      comment: bound.comment,
    });
    const problem = attemptProblem(bound, live);
    if (problem) {
      setConfirmation(null);
      setBindingRefusal({ stepId: bound.stepId, text: attemptProblemText(problem) });
      return;
    }

    // One claim, on the shared record, inside the one lock every writer of
    // those records takes: two clicks in the same task and two already-open
    // tabs cannot both dispatch — whatever action or version each of them was
    // rendering. The claim, the post-claim re-check, the send and the settled
    // state are the shared implementation, so both decision screens behave
    // identically.
    const store = approvalStorage();
    if (!store) {
      setConfirmation(null);
      setBindingRefusal({
        stepId: bound.stepId,
        text: "This browser could not record the decision, so nothing was sent. Allow site storage or free some space, then confirm again.",
      });
      return;
    }
    // The epoch is captured before the claim is awaited, the way every other
    // submission boundary in this app does it: a workspace switch while the
    // claim waits makes this decision somebody else's screen.
    const claimEpoch = useAppStore.getState().workspaceEpoch;
    setDispatching(true);
    let result: Awaited<ReturnType<typeof runDispatch>>;
    try {
      result = await runDispatch({
        storage: store,
        bound,
        boundEpoch: claimEpoch,
        // Read *after* the claim was awaited: the whole bound context —
        // workspace, user, invoice, workflow, step, version and authority — is
        // compared with the screen that is on it now, and any difference refuses
        // the dispatch rather than sending a decision for a record the operator
        // is no longer reading.
        live: () => {
          const nowState = useAppStore.getState();
          const liveNow = contextRef.current;
          return {
            attempt: liveNow.step
              ? buildAttempt({
                  workspaceId: nowState.activeWorkspace?.id ?? "",
                  userId: nowState.user?.user_id ?? "",
                  record: attemptRecordOf(liveNow.step),
                  action: bound.action,
                  comment: bound.comment,
                })
              : null,
            epoch: nowState.workspaceEpoch,
            allowed: bound.action === "approved" ? liveNow.approveAllowed : liveNow.secondaryAllowed,
          };
        },
        send: (payload) => decide.mutateAsync(payload).then((answer) => answer.outcome ?? null),
        // The claim is on the shared records now: lock the screen on it and read
        // the approval record while the request is still on the wire.
        onClaimed: () => setDispatchTick((tick) => tick + 1),
      });
    } finally {
      setDispatching(false);
    }

    if (result.kind === "refused-claim") {
      setConfirmation(null);
      setBindingRefusal({
        stepId: bound.stepId,
        text: result.reason === "already-claimed"
          ? "A decision for this step was already sent from this browser and has not been settled yet. Nothing more was sent — check the current state of the step."
          : result.reason === "no-coordination"
            ? "This browser cannot coordinate a decision safely with your other open tabs, so nothing was sent. Use a browser that supports cross-tab locking, or close the other tabs and confirm again."
            : "This browser could not record the decision, so nothing was sent. Allow site storage or free some space, then confirm again.",
      });
      return;
    }
    if (result.kind === "refused-binding") {
      // Nothing was sent, so the claim was given back: it stood for a request
      // that never left the browser and must not lock this step.
      reconciledRef.current = "";
      setDispatchTick((tick) => tick + 1);
      setConfirmation(null);
      setBindingRefusal({ stepId: bound.stepId, text: attemptProblemText(result.problem) });
      return;
    }

    setDispatchTick((tick) => tick + 1);
    if (result.kind === "answered") {
      setBindingRefusal(null);
      setDecisionFailure(null);
    } else {
      // The note stays so this same attempt can be repeated, and the typed code
      // (or a transport failure, which is never reported as a permission problem)
      // decides the message. Actions stay locked until the approval record for
      // this invoice has been read back for this exact step — unless the route
      // itself refused this attempt with a published no-effect pair.
      const code = decisionErrorCode(result.error);
      const kind = decisionFailureKind(result.error);
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
    }
    setConfirmation(null);
    // Only now may the authoritative readback settle what is left of this
    // attempt. A read taken while the request was still in flight cannot.
    await reconcileRecord(selected);
  }

  const confirmLabel = confirmation?.action === "approved"
    ? "Confirm approval"
    : confirmation?.action === "return"
      ? "Confirm return"
      : "Confirm rejection";

  const footer = (
    <BoardActionBar>
      <BoardLinkAction href={returnTarget}>Back</BoardLinkAction>
      <BoardDangerAction
        onClick={() => openDecision("rejected")}
        disabled={!canRejectReturn}
      >
        Reject
      </BoardDangerAction>
      <BoardSecondaryAction
        onClick={() => openDecision("return")}
        disabled={!canRejectReturn}
      >
        Return for correction
      </BoardSecondaryAction>
      <BoardPrimaryAction
        onClick={() => openDecision("approved")}
        disabled={!canDecide}
      >
        Approve
      </BoardPrimaryAction>
    </BoardActionBar>
  );

  return (
    <BoardPage
      title="Approval decision"
      subtitle="Review the record, related evidence and available actions."
      footer={footer}
      mobileAction={{ label: "Approve", onClick: () => openDecision("approved"), disabled: !canDecide }}
      mobileSecondary={{ label: "Back", href: returnTarget }}
    >
      <style>{AP_WIZARD_CSS}</style>
      <div className="ap-wiz">
        {failed || malformed ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            Couldn&rsquo;t load your approval queue.{" "}
            {malformed ? "The approval response was malformed, so no steps are shown." : "Please retry."}{" "}
            <button
              type="button"
              className="ap-wiz-back"
              onClick={() => { void pending.refetch(); void overdue.refetch(); }}
            >
              Retry
            </button>
          </p>
        ) : null}
        {loading ? (
          <p className="ap-wiz-notice" role="status"><Loader2 size={15} className="spin" /> Loading approval queue…</p>
        ) : null}
        {!loading && !failed && !malformed && items.length === 0 ? (
          <p className="ap-wiz-notice" role="status">
            New invoices will land here as soon as they are routed to you.
          </p>
        ) : null}
        {/* Why the decision controls are closed, in the customer's words, with the
            one place they can go: the rules area for a setup holder, the
            authenticator for an expired step-up, an owner/admin otherwise. */}
        {requestedMissing ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="status">
            That approval step is no longer in your queue — it was already decided or has moved on.{" "}
            <button type="button" className="ap-wiz-back" onClick={showQueue}>
              Show my queue
            </button>
          </p>
        ) : null}
        {dispatchUnreadable ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            This browser could not read its decision records, so the controls stay closed. Allow site storage, then reload.
          </p>
        ) : null}
        {readbackPending ? (
          <p className="ap-wiz-notice" role="status">Checking the current state of this step…</p>
        ) : null}
        {readbackForThisStep ? (
          <p
            className={`ap-wiz-notice${readbackUnlocks(readbackForThisStep) && unsettled.length === 0 ? "" : " ap-wiz-notice--error"}`}
            role={readbackUnlocks(readbackForThisStep) && unsettled.length === 0 ? "status" : "alert"}
          >
            {/* A record that is still open outranks the record's own words: the
                step is not settled until the record confirms this attempt. */}
            {unsettled.length > 0 && readbackUnlocks(readbackForThisStep)
              ? "A decision for this step was sent and has not been settled yet. The controls stay locked until the approval record answers."
              : readbackForThisStep.detail}{" "}
            {!readbackUnlocks(readbackForThisStep) || unsettled.length > 0 ? (
              <button type="button" className="ap-wiz-back" onClick={() => void reloadQueue()}>
                Check again
              </button>
            ) : null}{" "}
            {/* The one safe repetition: the same attempt, with the same
                exact-attempt id, decision and note, so the route answers a
                replay instead of recording a second decision. Offered only when
                the exact payload can still be recovered from the record. */}
            {unsettled.length > 0
              && retryableDispatch(unsettled[0].record)
              && retryPayloadOf(unsettled[0].record) ? (
              <button
                type="button"
                className="ap-wiz-back"
                disabled={deciding}
                onClick={() => void retryRecording(unsettled[0])}
              >
                {deciding ? "Sending…" : "Send this attempt again"}
              </button>
            ) : null}
          </p>
        ) : null}
        {refusalForThisStep ? (
          <p className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            {refusalForThisStep.text}
          </p>
        ) : null}
        {selected && !decisionState.allowed && decisionState.reason ? (
          <p className="ap-wiz-notice" role="status">
            {decisionState.reason}{" "}
            {/* A readiness read that has not answered can be retried. */}
            {decisionState.block === "unknown" && !readiness.isLoading ? (
              <button type="button" className="ap-wiz-back" onClick={() => void readiness.refetch()}>
                Reload
              </button>
            ) : null}
            {decisionState.href && decisionState.actionLabel ? (
              <Link href={decisionState.href} className="ap-wiz-back">
                {decisionState.actionLabel}
              </Link>
            ) : null}
          </p>
        ) : null}
        {selected && secondary.reason && secondary.block !== decisionState.block ? (
          <p className="ap-wiz-notice" role="status">{secondary.reason}</p>
        ) : null}
        {selected && authority ? (
          <p className="ap-wiz-notice" role="note">Your approval limit: {authority}</p>
        ) : null}
        {failure ? (
          <div className="ap-wiz-notice ap-wiz-notice--error" role="alert">
            <strong>{failure.title}.</strong> {failure.body}{" "}
            {failure.href && failure.actionLabel ? (
              <Link href={failure.href} className="ap-wiz-back">{failure.actionLabel}</Link>
            ) : failure.actionLabel ? (
              <button type="button" className="ap-wiz-back" onClick={() => void reloadQueue()}>
                {failure.actionLabel}
              </button>
            ) : null}
          </div>
        ) : null}
        {selected && isGroupStep && !isClaimed ? (
          <p className="ap-wiz-notice" role="status">
            This group step must be claimed before it can be decided.{" "}
            <button type="button" className="ap-wiz-back" disabled={claim.isPending} onClick={() => claim.mutate(selected.step_id)}>
              {claimingThis ? "Claiming…" : "Claim approval"}
            </button>
          </p>
        ) : null}

        <div className="ap-wiz-layout" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          <div className="ap-wiz-col">
            <div className="ap-wiz-grid-2">
              <ApField label="Invoice / workflow version" htmlFor="ap-decision-invoice">
                {/* The invoice the decision binds to, and nothing else: the
                    field shows the whole identity at 320px whatever its length,
                    so the number is never clipped on a phone. "Server version"
                    stays as the field's own description. */}
                <input
                  id="ap-decision-invoice"
                  className="v3-input"
                  value={selected ? selected.document_number || "No invoice #" : ""}
                  placeholder="INV-1001"
                  title="Invoice / workflow version — this is the server's record of the invoice"
                  readOnly
                />
              </ApField>
              <ApField label="Decision note" htmlFor="ap-decision-note">
                <textarea
                  id="ap-decision-note"
                  className="v3-textarea"
                  rows={2}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Explain rejection/return"
                  disabled={!selected || deciding || Boolean(confirmation)}
                />
              </ApField>
            </div>
            <div className="ap-wiz-grid-2">
              <ApField label="Amount" htmlFor="ap-decision-amount">
                {/* The figure alone, so it is never clipped at 320px; what it
                    means stays as the field's own description. */}
                <input
                  id="ap-decision-amount"
                  className="v3-input"
                  value={selected && selected.total_amount != null
                    ? money(selected.total_amount, selected.currency)
                    : ""}
                  placeholder="GBP 9,000"
                  title="The amount proposed if this invoice is approved"
                  readOnly
                />
              </ApField>
              <div />
            </div>

            {confirmation ? (
              <div className="ap-wiz-confirm" role="group" aria-label="Confirm approval decision">
                <p>
                  Confirm {confirmation.action === "approved" ? "approval" : confirmation.action === "return" ? "return for correction" : "rejection"}{" "}
                  for {selected?.document_number || "this invoice"}?
                  {confirmation.comment.trim() ? (
                    <span className="ap-wiz-note"> Note: “{confirmation.comment.trim()}”</span>
                  ) : null}
                </p>
                <BoardSecondaryAction onClick={() => setConfirmation(null)} disabled={deciding}>Cancel</BoardSecondaryAction>
                <BoardPrimaryAction onClick={() => void commit(confirmation)} disabled={!canConfirm}>
                  {deciding ? "Saving…" : confirmLabel}
                </BoardPrimaryAction>
              </div>
            ) : null}

            <BoardCardGrid>
              <ApEvidenceCard icon="check" tone="brand" title="Approval evidence" note="Invoice, matching, GL and unresolved risk">
                {selected ? (
                  <p className="ap-wiz-note">
                    {selected.step_name} · Step {selected.step_number} · {selected.vendor_name || "Unknown supplier"}
                  </p>
                ) : null}
              </ApEvidenceCard>
              <ApEvidenceCard icon="document" tone="violet" title="Workflow history" note="Current approver and prior events">
                {selected ? (
                  <p className="ap-wiz-note">
                    {selected.document_number || "Invoice"} · {selected.workflow_id}
                  </p>
                ) : null}
              </ApEvidenceCard>
            </BoardCardGrid>

            {items.length > 1 ? (
              <details className="ap-wiz-card">
                <summary className="ap-wiz-back">Approval queue ({items.length} steps)</summary>
                <div className="ap-wiz-form" style={{ marginTop: 10 }}>
                  {items.map((item) => (
                    <button
                      key={item.step_id}
                      type="button"
                      className="ap-wiz-back"
                      style={{ textAlign: "left" }}
                      onClick={() => chooseStep(item.step_id)}
                    >
                      {item.document_number || "No invoice #"} · {item.vendor_name || "Unknown vendor"} · {money(item.total_amount, item.currency)}
                    </button>
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        </div>
      </div>
    </BoardPage>
  );
}
