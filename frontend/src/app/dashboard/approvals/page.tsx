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
  decisionRefusalIsDefinitive,
  NETWORK_FAILURE_GUIDANCE,
  readApprovalReadiness,
  secondaryDecisionState,
} from "@/lib/approvalReadiness";
import {
  attemptProblem,
  attemptProblemText,
  buildAttempt,
  claimDispatch,
  clearDispatch,
  revalidateAfterClaim,
  decisionPayload,
  dispatchKey,
  dispatchKeysForStep,
  dispatchStoreReadable,
  isDispatchInFlight,
  markDispatchInFlight,
  readAttempt,
  readDispatch,
  readDraft,
  readStepDispatches,
  releaseDispatch,
  sameDispatch,
  saveAttempt,
  saveDraft,
  settleDispatch,
  updateDispatchState,
  type ApprovalAttempt,
  type ApprovalDispatch,
  type AttemptAction,
  type AttemptRecord,
} from "@/lib/approvalAttempt";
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

function approvalStorage() {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // blocked by the browser or a policy: nothing can be remembered
  }
}

function recordOf(item: ApprovalQueueItem): AttemptRecord {
  return {
    stepId: item.step_id,
    documentId: item.document_id,
    workflowId: item.workflow_id,
    stepNumber: item.step_number,
    totalAmount: item.total_amount,
    currency: item.currency,
    initiatedAt: item.initiated_at,
    orgId: item.org_id,
    documentNumber: item.document_number,
    vendorName: item.vendor_name,
    stepName: item.step_name,
    dueDate: item.due_date,
    documentType: item.document_type,
    riskLevel: item.risk_level,
    healthScore: item.health_score,
    recommendation: item.recommendation,
  };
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
  const dispatchRead = useMemo<{ readable: boolean; records: ApprovalDispatch[] }>(() => {
    // `dispatchTick` is bumped after every dispatch record change, so the read
    // happens again; the guard keeps it a real read of the store.
    if (dispatchTick < 0) return { readable: false, records: [] };
    const store = approvalStorage();
    // A storage that is blocked or whose blob cannot be parsed cannot prove that
    // nothing is outstanding: that is "not known", and the controls stay shut.
    if (!store || !dispatchStoreReadable(store)) return { readable: false, records: [] };
    if (!workspaceId || !userId || !selectedStepId || !selected) return { readable: true, records: [] };
    return {
      readable: true,
      records: readStepDispatches(store, {
        workspaceId,
        userId,
        documentId: selected.document_id,
        workflowId: selected.workflow_id,
        stepId: selected.step_id,
      }),
    };
  }, [workspaceId, userId, selectedStepId, selected, dispatchTick]);
  const unsettled = dispatchRead.records;
  const dispatchUnreadable = !dispatchRead.readable;
  const unresolved = unsettled.length > 0 || dispatchUnreadable;

  const safeReturn = searchParams.get("returnTo");
  const returnTarget = safeReturn?.startsWith("/dashboard/") ? safeReturn : "/dashboard/work-queue";

  const isGroupStep = Boolean(selected?.approver_group_id);
  const isClaimed = Boolean(isGroupStep && selected?.claimed_by);
  const claimingThis = claim.isPending && claim.variables === selected?.step_id;
  const deciding = decide.isPending;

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
      record: recordOf(selected),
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
      record: recordOf(selected),
      action,
      comment: note,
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
   * Settle ONE exact recorded dispatch against the authoritative record.
   *
   * The rule is `settleDispatch`, and it has exactly two ways out, both of them
   * the server's answer and neither of them the client's own reasoning:
   *
   *   - the record says the step is decided or missing — the question is over;
   *   - the server answered this exact attempt with a typed client refusal.
   *
   * A pending readback, a queue refetch, a changed row, a lost response, a
   * timeout, an aborted request, a reload, a 5xx and a request that is still on
   * the wire each release nothing: every one of them is silent about whether
   * the write landed. Whether the request was still on the wire is captured
   * *before* the reads, because a read taken while the POST was in flight is not
   * evidence whatever the promise does afterwards.
   */
  async function reconcileRecord(step: ApprovalQueueItem, record: ApprovalDispatch): Promise<void> {
    const store = approvalStorage();
    const key = dispatchKey(record);
    const requestInFlight = isDispatchInFlight(key);
    setReadbackPending(true);
    const scoped = await readbackStep(step.document_id, step.workflow_id, step.step_id);
    // The queue and readiness are re-read so the screen shows the current row
    // and the current limit; neither of them is evidence about this attempt.
    await Promise.all([pending.refetch(), overdue.refetch()]);
    await readiness.refetch();
    setReadback(scoped);

    // The record may have moved while the reads were running: a route that has
    // since reported success is never settled by a read taken before it.
    const live = (store ? readDispatch(store, key) : null) ?? record;
    const verdict = settleDispatch({
      readback: scoped.state,
      recordState: live.state,
      requestInFlight,
    });
    if (store && verdict !== "locked") {
      // Cleared by the key each record is actually stored under: a record
      // written by an older build sits under a key this build would not
      // compute, and it must still be releasable.
      const scope = {
        workspaceId: record.workspaceId,
        userId: record.userId,
        documentId: record.documentId,
        workflowId: record.workflowId,
        stepId: record.stepId,
      };
      for (const stored of dispatchKeysForStep(store, scope)) {
        // Settled speaks for the whole step — every attempt on it is over. A
        // server refusal is a statement about this exact attempt only.
        const target = verdict === "settled" ? null : record;
        const storedRecord = readDispatch(store, stored);
        if (!target || sameDispatch(storedRecord, target)) await clearDispatch(store, stored);
      }
      reconciledRef.current = "";
      setDispatchTick((tick) => tick + 1);
    }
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
    void reconcileRecord(selected, unsettled[0]);
    // The unresolved dispatch for this step is the only trigger: the readback
    // itself runs once per step and is not a render dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, unsettled, workspaceId, userId]);

  async function reloadQueue() {
    if (!selected) return;
    const record = unsettled[0];
    if (record) await reconcileRecord(selected, record);
    setDecisionFailure(null);
    setBindingRefusal(null);
  }

  async function commit(bound: ApprovalAttempt) {
    if (!selected || !canConfirm) return;
    // Prove the capture still describes the record on screen before anything is
    // sent. A changed amount, another invoice or a different tenant is refused
    // here, not silently despatched.
    const live = buildAttempt({
      workspaceId,
      userId,
      record: recordOf(selected),
      action: bound.action,
      comment: bound.comment,
    });
    const problem = attemptProblem(bound, live);
    if (problem) {
      setConfirmation(null);
      setBindingRefusal({ stepId: bound.stepId, text: attemptProblemText(problem) });
      return;
    }

    // One claim, on the shared record, inside one exclusive cross-tab lock on
    // this step: two clicks in the same task and two already-open tabs cannot
    // both dispatch — whatever action or version each of them was rendering.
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
    const claimed = await claimDispatch(store, bound);
    if (!claimed.ok) {
      setConfirmation(null);
      setBindingRefusal({
        stepId: bound.stepId,
        text: claimed.reason === "already-claimed"
          ? "A decision for this step was already sent from this browser and has not been settled yet. Nothing more was sent — check the current state of the step."
          : claimed.reason === "no-coordination"
            ? "This browser cannot coordinate a decision safely with your other open tabs, so nothing was sent. Use a browser that supports cross-tab locking, or close the other tabs and confirm again."
            : "This browser could not record the decision, so nothing was sent. Allow site storage or free some space, then confirm again.",
      });
      return;
    }
    const key = claimed.claim.key;

    // The claim was awaited: a cross-tab lock and a storage round trip ran, and
    // the operator may have moved on in the meantime. The whole bound context —
    // workspace, user, invoice, workflow, step, version and authority — is read
    // again from the live screen and the live store, and any difference refuses
    // the dispatch here rather than sending a decision for a record that is no
    // longer the one the operator read.
    const nowState = useAppStore.getState();
    const liveNow = contextRef.current;
    const liveAttempt = liveNow.step
      ? buildAttempt({
          workspaceId: nowState.activeWorkspace?.id ?? "",
          userId: nowState.user?.user_id ?? "",
          record: recordOf(liveNow.step),
          action: bound.action,
          comment: bound.comment,
        })
      : null;
    const recheck = revalidateAfterClaim({
      bound,
      live: liveAttempt,
      boundEpoch: claimEpoch,
      liveEpoch: nowState.workspaceEpoch,
      allowed: bound.action === "approved" ? liveNow.approveAllowed : liveNow.secondaryAllowed,
    });
    if (!recheck.ok) {
      // Nothing was sent, so the claim is given back: it stands for a request
      // that never left the browser and must not lock this step.
      await clearDispatch(store, key);
      reconciledRef.current = "";
      setDispatchTick((tick) => tick + 1);
      setConfirmation(null);
      setBindingRefusal({ stepId: bound.stepId, text: attemptProblemText(recheck.problem) });
      return;
    }

    markDispatchInFlight(key);
    setDispatchTick((tick) => tick + 1);

    const step = liveNow.step ?? selected;
    try {
      await decide.mutateAsync(decisionPayload(bound));
      await updateDispatchState(store, key, "confirmed");
      setBindingRefusal(null);
      setDecisionFailure(null);
    } catch (error) {
      // The note stays so the same action can be retried, and the typed code (or
      // a transport failure, which is never reported as a permission problem)
      // decides the message. Actions stay locked until the approval record for
      // this invoice has actually been read back for this exact step — unless
      // the server itself refused this attempt, which ends it.
      const code = decisionErrorCode(error);
      const kind = decisionFailureKind(error);
      // A timeout, a lost response, an abort, a 5xx and any 4xx that is not a
      // published no-effect code all leave the outcome unknown: the write may
      // still land, so the lock stands.
      await updateDispatchState(store, key, decisionRefusalIsDefinitive(error) ? "refused" : "unknown");
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
    } finally {
      // The request has settled: it can no longer land behind our back.
      releaseDispatch(key);
    }
    setConfirmation(null);
    // Only now may an authoritative readback settle this exact record. A read
    // taken while the request was still in flight cannot clear it.
    const recorded = readDispatch(store, key);
    if (recorded) await reconcileRecord(step, recorded);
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
