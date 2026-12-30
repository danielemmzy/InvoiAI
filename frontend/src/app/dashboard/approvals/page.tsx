"use client";

// AP-14 — Approval decision · /dashboard/approvals
//
// Approved composition: the record fields and decision note above two evidence
// cards, with the pinned action bar (Back / Reject / Return for correction /
// Approve). The mounted approval queue reads, claim action and decision
// mutation stay wired to this screen.

import { Suspense, useMemo, useState } from "react";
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
} from "@/lib/approvalReadiness";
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
  return (
    <Suspense fallback={<div className="sk-canvas sk-canvas--wq"><div className="sk-card"><div className="sk-skeleton" style={{ height: 240 }} /></div></div>}>
      <ApprovalDecisionBoard />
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
  const [decisionFailure, setDecisionFailure] = useState<string | null>(null);
  const [selectedStep, setSelectedStep] = useState("");
  const [note, setNote] = useState("");
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);

  const pendingRows = recordArray<ApprovalQueueItem>(pending.data);
  const overdueRows = recordArray<ApprovalQueueItem>(overdue.data);
  const malformed = (!pending.isLoading && !pending.isError && pending.data !== undefined && pendingRows === null)
    || (!overdue.isLoading && !overdue.isError && overdue.data !== undefined && overdueRows === null);
  const items = useMemo(() => {
    const combined = [...(pendingRows ?? []), ...(overdueRows ?? [])];
    return combined.filter((item, index, all) => all.findIndex((candidate) => candidate.step_id === item.step_id) === index);
  }, [pendingRows, overdueRows]);

  const requestedStep = selectedStep || searchParams.get("approvalStep") || "";
  const selected = items.find((item) => item.step_id === requestedStep) ?? items[0] ?? null;
  const loading = pending.isLoading || overdue.isLoading;
  const failed = pending.isError || overdue.isError;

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
  const failure = decisionFailure ? decisionErrorGuidance(decisionFailure, {
    canManage: readinessData?.can_manage_approval_setup === true,
  }) : null;
  const canDecide = Boolean(selected) && decisionState.allowed && !deciding;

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
      // The note stays so the same action can be retried, and the typed code
      // decides the message. A conflict or an unavailable store means the
      // screen must re-read authoritative state before another action.
      const code = decisionErrorCode(error);
      setDecisionFailure(code ?? "UNKNOWN");
      const guidance = decisionErrorGuidance(code, { canManage: readinessData?.can_manage_approval_setup === true });
      if (guidance.reload) {
        void pending.refetch();
        void overdue.refetch();
        void readiness.refetch();
      }
      setPendingDecision(null);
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
        disabled={!canDecide}
      >
        Reject
      </BoardDangerAction>
      <BoardSecondaryAction
        onClick={() => setPendingDecision("return")}
        disabled={!canDecide}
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
