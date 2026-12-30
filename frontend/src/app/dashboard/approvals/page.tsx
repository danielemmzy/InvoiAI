"use client";

// AP-14 — Approval decision · /dashboard/approvals
//
// Approved composition: the record fields and decision note above two evidence
// cards, with the pinned action bar (Back / Reject / Return for correction /
// Approve). The mounted approval queue reads, claim action and decision
// mutation stay wired to this screen.

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { ApprovalQueueItem } from "@/api/approvals";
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
  secondaryDecisionState,
} from "@/lib/approvalReadiness";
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

type PendingDecision = "approved" | "rejected" | "return";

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
  const pending = usePendingApprovals();
  const readiness = useApprovalReadiness();
  const overdue = useOverdueApprovals();
  const decide = useDecideApproval();
  const claim = useClaimApprovalStep();
  const workspaceId = useAppStore((s) => s.activeWorkspace?.id) ?? "";
  const userId = useAppStore((s) => s.user?.user_id) ?? "";
  const attemptKey = `invoiai:approval-attempt:${workspaceId}:${userId}`;
  const [decisionFailure, setDecisionFailure] = useState<string | null>(null);
  const [selectedStep, setSelectedStep] = useState(() => {
    try {
      const raw = typeof window === "undefined" ? null : sessionStorage.getItem(attemptKey);
      return raw ? (JSON.parse(raw) as { stepId?: string }).stepId ?? "" : "";
    } catch { return ""; }
  });
  const [note, setNote] = useState(() => {
    try {
      const raw = typeof window === "undefined" ? null : sessionStorage.getItem(attemptKey);
      return raw ? (JSON.parse(raw) as { note?: string }).note ?? "" : "";
    } catch { return ""; }
  });
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);
  const [readbackPending, setReadbackPending] = useState(false);

  // The draft comment and the chosen step are kept per workspace/user/invoice.
  useEffect(() => {
    if (!workspaceId || !userId) return;
    const stepId = selectedStep || searchParams.get("approvalStep") || "";
    if (!stepId) return;
    try {
      sessionStorage.setItem(attemptKey, JSON.stringify({ stepId, note }));
    } catch { /* ignore */ }
  }, [attemptKey, workspaceId, userId, selectedStep, note, searchParams]);

  const pendingRows = recordArray<ApprovalQueueItem>(pending.data);
  const overdueRows = recordArray<ApprovalQueueItem>(overdue.data);
  const malformed = (!pending.isLoading && !pending.isError && pending.data !== undefined && pendingRows === null)
    || (!overdue.isLoading && !overdue.isError && overdue.data !== undefined && overdueRows === null);
  const items = useMemo(() => {
    const combined = [...(pendingRows ?? []), ...(overdueRows ?? [])];
    return combined.filter((item, index, all) => all.findIndex((candidate) => candidate.step_id === item.step_id) === index);
  }, [pendingRows, overdueRows]);

  const requestedStep = selectedStep || searchParams.get("approvalStep") || "";
  // An explicitly requested or selected step is binding. If it is no longer in
  // the queue the screen says so instead of quietly showing — and deciding — a
  // different invoice.
  const loading = pending.isLoading || overdue.isLoading;
  const failed = pending.isError || overdue.isError;
  const requestedMissing = Boolean(requestedStep) && !loading && !items.some((item) => item.step_id === requestedStep);
  // With no explicit request the queue opens on its first row; once a step has
  // been requested or chosen, that step is binding and never silently swapped.
  const selected = requestedStep
    ? items.find((item) => item.step_id === requestedStep) ?? null
    : items[0] ?? null;

  const safeReturn = searchParams.get("returnTo");
  const returnTarget = safeReturn?.startsWith("/dashboard/") ? safeReturn : "/dashboard/work-queue";

  const isGroupStep = Boolean(selected?.approver_group_id);
  const isClaimed = Boolean(isGroupStep && selected?.claimed_by);
  const claimingThis = claim.isPending && claim.variables === selected?.step_id;
  const deciding = decide.isPending;

  // Readiness is advisory. It shapes what the screen may say and offer; the
  // decision route re-checks permission, authority and MFA freshness.
  const readinessData = readiness.data ?? null;
  const decisionState = approvalDecisionState(readinessData);
  const authority = authorityLabel(readinessData?.invoice.caller_authorities);
  const failure = !decisionFailure ? null : decisionFailure === "__network__"
    ? NETWORK_FAILURE_GUIDANCE
    : decisionErrorGuidance(decisionFailure, { canManage: readinessData?.can_manage_approval_setup === true });
  const secondary = secondaryDecisionState(readinessData);
  const locked = readbackPending || Boolean(decisionFailure);
  const canDecide = Boolean(selected) && decisionState.allowed && !deciding && !locked;
  const canRejectReturn = Boolean(selected) && secondary.allowed && !deciding && !locked;

  const canConfirm = Boolean(selected) && decisionState.allowed && !deciding && (
    pendingDecision === "approved"
      ? true
      : pendingDecision === "return"
        ? note.trim().length > 0
        : note.trim().length > 0
  );

  async function commit(decision: PendingDecision) {
    if (!selected || !canConfirm) return;
    try {
      const comment = decision === "return"
        ? `Returned for correction: ${note.trim()}`
        : note.trim() || undefined;
      await decide.mutateAsync({
        stepId: selected.step_id,
        documentId: selected.document_id,
        decision: decision === "approved" ? "approved" : "rejected",
        comment,
      });
      setPendingDecision(null);
      setNote("");
      setDecisionFailure(null);
    } catch (error) {
      // The note stays so the same action can be retried. The typed code (or a
      // transport failure, which is never reported as a permission problem)
      // decides the message. Actions stay locked until the authoritative read
      // has actually come back for this exact step.
      const code = decisionErrorCode(error);
      const kind = decisionFailureKind(error);
      const guidance = kind === "network"
        ? NETWORK_FAILURE_GUIDANCE
        : decisionErrorGuidance(code, { canManage: readinessData?.can_manage_approval_setup === true });
      setDecisionFailure(kind === "network" ? "__network__" : code ?? "UNKNOWN");
      setPendingDecision(null);
      if (guidance.reload) {
        setReadbackPending(true);
        try {
          await Promise.all([pending.refetch(), overdue.refetch(), readiness.refetch()]);
          // Only a successful read that still resolves this step unlocks it.
          setReadbackPending(false);
        } catch {
          setReadbackPending(false);
        }
      }
    }
  }

  const confirmLabel = pendingDecision === "approved"
    ? "Confirm approval"
    : pendingDecision === "return"
      ? "Confirm return"
      : "Confirm rejection";

  const footer = (
    <BoardActionBar>
      <BoardLinkAction href={returnTarget}>Back</BoardLinkAction>
      <BoardDangerAction
        onClick={() => setPendingDecision("rejected")}
        disabled={!canRejectReturn}
      >
        Reject
      </BoardDangerAction>
      <BoardSecondaryAction
        onClick={() => setPendingDecision("return")}
        disabled={!canRejectReturn}
      >
        Return for correction
      </BoardSecondaryAction>
      <BoardPrimaryAction
        onClick={() => setPendingDecision("approved")}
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
      mobileAction={{ label: "Approve", onClick: () => setPendingDecision("approved"), disabled: !canDecide }}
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
            <button
              type="button"
              className="ap-wiz-back"
              onClick={() => { void pending.refetch(); void overdue.refetch(); }}
            >
              Reload queue
            </button>
          </p>
        ) : null}
        {readbackPending ? (
          <p className="ap-wiz-notice" role="status">Checking the current state of this step…</p>
        ) : null}
        {selected && !decisionState.allowed && decisionState.reason ? (
          <p className="ap-wiz-notice" role="status">
            {decisionState.reason}{" "}
            {decisionState.href && decisionState.actionLabel ? (
              <Link href={decisionState.href} className="ap-wiz-back">
                {decisionState.actionLabel}
              </Link>
            ) : null}
          </p>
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
              <button
                type="button"
                className="ap-wiz-back"
                onClick={() => { void pending.refetch(); void overdue.refetch(); setDecisionFailure(null); }}
              >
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
                  disabled={!selected || deciding}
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

            {pendingDecision ? (
              <div className="ap-wiz-confirm" role="group" aria-label="Confirm approval decision">
                <p>
                  Confirm {pendingDecision === "approved" ? "approval" : pendingDecision === "return" ? "return for correction" : "rejection"} for this invoice?
                </p>
                <BoardSecondaryAction onClick={() => setPendingDecision(null)} disabled={deciding}>Cancel</BoardSecondaryAction>
                <BoardPrimaryAction onClick={() => void commit(pendingDecision)} disabled={!canConfirm}>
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
                      onClick={() => { setSelectedStep(item.step_id); setPendingDecision(null); setNote(""); }}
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
