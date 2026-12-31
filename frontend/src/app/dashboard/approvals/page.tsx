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

import { Suspense, useEffect, useMemo, useState } from "react";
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
  buildAttempt,
  decisionPayload,
  readAttempt,
  saveAttempt,
  type ApprovalAttempt,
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
  // The attempt kept for this workspace and user — the exact step and draft the
  // operator was on before a settings or MFA round trip.
  const restored = useMemo<ApprovalAttempt | null>(() => {
    if (typeof window === "undefined") return null;
    return readAttempt(window.sessionStorage, workspaceId, userId);
  }, [workspaceId, userId]);

  // An explicit request in the URL outranks the stored selection, and the stored
  // selection outranks the queue's own first row. A step that has been bound is
  // never silently swapped for another invoice.
  const [chosenStepId, setChosenStepId] = useState(() => (urlStep ? "" : restored?.stepId || ""));
  const [pinnedStepId, setPinnedStepId] = useState("");
  const [note, setNote] = useState(() => restored?.comment ?? "");
  // The immutable confirmation that is open. Nothing is despatched without it,
  // and it is only despatched while it still matches the record on screen.
  const [confirmation, setConfirmation] = useState<ApprovalAttempt | null>(null);
  const [decisionFailure, setDecisionFailure] = useState<string | null>(null);
  const [readback, setReadback] = useState<ScopedReadback | null>(null);
  const [readbackPending, setReadbackPending] = useState(false);
  const [bindingRefusal, setBindingRefusal] = useState<{ stepId: string; text: string } | null>(null);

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
  // says this step is decided, missing or unreadable, and while the last
  // despatched attempt no longer matches the record on screen.
  const lockActive = readbackPending
    || Boolean(readbackForThisStep && !readbackUnlocks(readbackForThisStep))
    || Boolean(refusalForThisStep);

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

  // Keep the exact step and draft through a settings or MFA round trip.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!workspaceId || !userId || !selected) return;
    saveAttempt(window.sessionStorage, buildAttempt({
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
    if (typeof window !== "undefined") saveAttempt(window.sessionStorage, snapshot);
  }

  function chooseStep(stepId: string) {
    setChosenStepId(stepId);
    setConfirmation(null);
    setReadback(null);
    setBindingRefusal(null);
    setDecisionFailure(null);
    setNote("");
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
   * Re-read the approval record for this invoice and classify exactly this step.
   * Nothing else settles the question: not a background queue refetch, and not
   * another row appearing in the queue.
   */
  async function readbackStep(documentId: string, stepId: string): Promise<ScopedReadback> {
    try {
      const timeline = await approvalsApi.getHistory(documentId);
      return { ...classifyStepReadback(timeline, stepId), stepId };
    } catch {
      // A readback that never arrived answers nothing, and keeps the lock.
      return { ...classifyStepReadback(null, stepId), stepId };
    }
  }

  async function reloadQueue() {
    setReadbackPending(true);
    const scoped = selected ? await readbackStep(selected.document_id, selected.step_id) : null;
    void pending.refetch();
    void overdue.refetch();
    void readiness.refetch();
    setReadback(scoped);
    setDecisionFailure(null);
    setBindingRefusal(null);
    setReadbackPending(false);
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
    try {
      await decide.mutateAsync(decisionPayload(bound));
      setConfirmation(null);
      setNote("");
      setDecisionFailure(null);
      setReadback(null);
      setBindingRefusal(null);
    } catch (error) {
      // The note stays so the same action can be retried, and the typed code (or
      // a transport failure, which is never reported as a permission problem)
      // decides the message. Actions stay locked until the approval record for
      // this invoice has actually been read back for this exact step.
      const code = decisionErrorCode(error);
      const kind = decisionFailureKind(error);
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
      setConfirmation(null);
      setReadbackPending(true);
      const scoped = await readbackStep(bound.documentId, bound.stepId);
      setReadback(scoped);
      setReadbackPending(false);
    }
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
        {readbackPending ? (
          <p className="ap-wiz-notice" role="status">Checking the current state of this step…</p>
        ) : null}
        {readbackForThisStep ? (
          <p
            className={`ap-wiz-notice${readbackUnlocks(readbackForThisStep) ? "" : " ap-wiz-notice--error"}`}
            role={readbackUnlocks(readbackForThisStep) ? "status" : "alert"}
          >
            {readbackForThisStep.detail}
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
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "var(--v3-space-4)" }}>
              <ApField label="Invoice / workflow version" htmlFor="ap-decision-invoice">
                <input
                  id="ap-decision-invoice"
                  className="v3-input"
                  value={selected ? `${selected.document_number || "No invoice #"} • server version` : ""}
                  placeholder="INV-1001 • server version"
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
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "var(--v3-space-4)" }}>
              <ApField label="Amount" htmlFor="ap-decision-amount">
                <input
                  id="ap-decision-amount"
                  className="v3-input"
                  value={selected && selected.total_amount != null
                    ? `${money(selected.total_amount, selected.currency)} proposed if approved allocation`
                    : ""}
                  placeholder="GBP 9,000 proposed if approved allocation"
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
