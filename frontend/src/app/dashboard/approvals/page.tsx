"use client";
// Approvals — /dashboard/approvals

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Clock3, ShieldAlert, ExternalLink, Loader2 } from "lucide-react";
import PageHeading from "@/components/stitch/PageHeading";
import { useOverdueApprovals, usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useClaimApprovalStep } from "@/hooks/useAP";
import type { ApprovalQueueItem } from "@/api/approvals";
import { buildApprovalReviewHref } from "@/lib/approvalNavigation";
import { money as formatMoney } from "@/lib/money";
import { pendingApprovalSummary } from "@/lib/apDashboardData";
import { recordArray } from "@/lib/response-validation";

function money(n: number | null | undefined, currency?: string | null) {
  return formatMoney(n, currency);
}

function fmtDate(d: string | null) {
  if (!d) return "No due date";
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default function ApprovalsPage() {
  return (
    <Suspense fallback={<div className="sk-canvas sk-canvas--wq"><div className="sk-card"><div className="sk-skeleton" style={{ height: 240 }} /></div></div>}>
      <ApprovalsContent />
    </Suspense>
  );
}

function ApprovalsContent() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<"pending" | "overdue">(() => (searchParams.get("view") === "overdue" ? "overdue" : "pending"));
  const pending = usePendingApprovals(tab === "pending");
  const overdue = useOverdueApprovals(tab === "overdue");
  const claim = useClaimApprovalStep();
  const query = tab === "overdue" ? overdue : pending;
  const parsedItems = recordArray<ApprovalQueueItem>(query.data);
  const malformed = !query.isLoading && !query.isError && query.data !== undefined && parsedItems === null;
  const items = parsedItems ?? [];
  const authority = pendingApprovalSummary(items);
  const pendingSteps = items.length;
  const uniqueInvoices = authority.available ? authority.uniqueInvoices : null;
  /**
   * A failed or malformed queue read is not an empty queue.
   *
   * `items` falls back to `[]` so nothing renders, but a count derived from that
   * fallback would state "0 urgent" and "0 high risk" as confirmed facts about
   * the workspace. Urgency and risk counts are therefore shown only when the
   * read succeeded and its payload was a list — otherwise "—".
   */
  const countsReadable = !query.isLoading && !query.isError && !malformed && parsedItems !== null;
  const urgentCount = items.filter((item) => item.is_urgent).length;
  const highRisk = items.filter((item) => item.risk_level === "high").length;

  return (
    <div className="sk-canvas sk-canvas--wq">
      <PageHeading
        eyebrow="FINANCE WORKSPACE"
        title="Approvals"
        note="Everything routed to you, ranked by how urgent it is."
      />

      <div className="sk-tabs" role="tablist" aria-label="Approval queues">
        <div className="sk-tab-group" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pending"}
            className={`sk-tab${tab === "pending" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("pending")}
          >
            Pending <span className="sk-tab-count">{tab === "pending" && authority.available && countsReadable ? pendingSteps : "—"}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "overdue"}
            className={`sk-tab${tab === "overdue" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("overdue")}
          >
            Overdue <span className="sk-tab-count">{tab === "overdue" && authority.available && countsReadable ? pendingSteps : "—"}</span>
          </button>
        </div>
      </div>

      <div className="sk-kpis">
        <div className="sk-card">
          <span className="sk-kpi-label">Approval steps in this view</span>
          <div className="sk-kpi-value"><span className="sk-amount-lg">{authority.available && countsReadable ? pendingSteps : "—"}</span></div>
          <div className="sk-kpi-foot"><span>{tab === "overdue" ? "Overdue steps routed to you" : "Pending steps routed to you"}</span></div>
        </div>
        <div className="sk-card">
          <span className="sk-kpi-label">Unique invoices</span>
          <div className="sk-kpi-value"><span className="sk-amount-lg">{countsReadable ? uniqueInvoices ?? "—" : "—"}</span></div>
          <div className="sk-kpi-foot"><span>{authority.available ? (authority.duplicateSteps ? "Duplicate steps collapsed" : "Distinct document identities") : "Approval authority unavailable"}</span></div>
        </div>
        <div className="sk-card">
          <span className="sk-kpi-label">Urgent</span>
          <div className="sk-kpi-value"><span className="sk-amount-lg">{countsReadable ? urgentCount : "—"}</span></div>
          <div className="sk-kpi-foot"><span>{countsReadable ? "Flagged urgent by the server" : "Queue unreadable"}</span></div>
        </div>
        <div className="sk-card">
          <span className="sk-kpi-label">High risk</span>
          <div className="sk-kpi-value"><span className="sk-amount-lg">{countsReadable ? highRisk : "—"}</span></div>
          <div className="sk-kpi-foot"><span>{countsReadable ? "Analysis risk level high" : "Queue unreadable"}</span></div>
        </div>
      </div>

      {query.isLoading ? (
        <div className="sk-card">
          <div className="sk-skeleton" style={{ height: 24, marginBottom: 12 }} />
          <div className="sk-skeleton" style={{ height: 24, marginBottom: 12 }} />
          <div className="sk-skeleton" style={{ height: 24 }} />
        </div>
      ) : query.isError || malformed ? (
        <div className="sk-card sk-chart-card" role="alert">
          <div className="sk-chart-empty">
            Couldn&rsquo;t load your approval queue. {malformed ? "The approval response was malformed, so no steps are shown." : "Please retry."}
          </div>
          <div style={{ display: "flex", justifyContent: "center", paddingBottom: 16 }}>
            <button type="button" className="sk-btn sk-btn--secondary" onClick={() => void query.refetch()}>Retry</button>
          </div>
        </div>
      ) : !items.length ? (
        <div className="sk-card sk-attention-card">
          <div className="sk-attention-row">
            <div>
              <div className="sk-attention-title">{tab === "overdue" ? "Nothing overdue" : "Nothing waiting on you"}</div>
              <div className="sk-attention-sub">{tab === "overdue" ? "No pending approval has slipped past its due date." : "New invoices will land here as soon as they're routed to you."}</div>
            </div>
            <CheckCircle2 size={20} aria-hidden="true" />
          </div>
        </div>
      ) : (
        <div className="sk-card sk-attention-card" aria-label="Approval queue">
          {items.map((item) => (
            <ApprovalRow key={item.step_id} item={item} claim={claim} returnTo={`/dashboard/approvals?view=${tab}`} />
          ))}
        </div>
      )}
    </div>
  );
}

function ApprovalRow({
  item, claim, returnTo,
}: {
  item: ApprovalQueueItem;
  claim: ReturnType<typeof useClaimApprovalStep>;
  returnTo: string;
}) {
  const isClaiming = claim.isPending && claim.variables === item.step_id;
  const isGroupStep = !!item.approver_group_id;
  const isClaimed = isGroupStep && item.claimed_by != null;
  return (
    <div className="sk-attention-row sk-approval-row" data-approval-step={item.step_id}>
      <div style={{ minWidth: 0 }}>
        <div className="sk-attention-title">{item.vendor_name || "Unknown vendor"}</div>
        <div className="sk-attention-sub">
          {item.document_number || "No invoice #"} · {item.step_name} · Step {item.step_number}
        </div>
        <div className="sk-attention-sub" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
          <span className="sk-pill">
            <ShieldAlert size={11} aria-hidden="true" />
            {item.risk_level ? `${item.risk_level} risk` : "Analysis pending"} · {item.health_score ?? "—"}/100
          </span>
          <span className="sk-pill"><Clock3 size={11} aria-hidden="true" /> {fmtDate(item.due_date)}</span>
          {item.is_urgent && <span className="sk-pill sk-pill--danger">Urgent</span>}
          {isGroupStep && isClaimed && <span className="sk-pill">Claimed</span>}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8, flexShrink: 0 }}>
        <div className="sk-attention-title" style={{ fontFamily: "var(--sk-font-display)", fontSize: 16 }}>{money(item.total_amount, item.currency)}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
          <Link href={buildApprovalReviewHref(item.document_id, item.step_id, returnTo)} className="sk-btn sk-btn--secondary">
            <ExternalLink size={13} aria-hidden="true" /> Review and decide
          </Link>
          {isGroupStep && !isClaimed && (
            <button type="button" className="sk-btn sk-btn--secondary" disabled={isClaiming} onClick={() => claim.mutate(item.step_id)}>
              {isClaiming ? <Loader2 size={14} className="spin" aria-hidden="true" /> : null} Claim task
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
