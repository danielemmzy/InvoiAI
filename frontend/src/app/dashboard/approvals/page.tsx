"use client";
// Approvals — /dashboard/approvals

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Clock3, ShieldAlert, ExternalLink, Loader2 } from "lucide-react";
import { PageLoading, PageError, EmptyState } from "@/components/ui/PageState";
import PageHeading from "@/components/stitch/PageHeading";
import { money as formatMoney } from "@/lib/money";
import { recordArray } from "@/lib/response-validation";
import { useOverdueApprovals, usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useClaimApprovalStep } from "@/hooks/useAP";
import type { ApprovalQueueItem } from "@/api/approvals";
import { buildApprovalReviewHref } from "@/lib/approvalNavigation";

function money(n: number | null | undefined, currency?: string | null) {
  return formatMoney(n, currency);
}

function fmtDate(d: string | null) {
  if (!d) return "No due date";
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function ApprovalsPage() {
  return <Suspense fallback={<><PageLoading variant="table" rows={6} /></>}><ApprovalsContent /></Suspense>;
}

function ApprovalsContent() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<"pending" | "overdue">(() => searchParams.get("view") === "overdue" ? "overdue" : "pending");
  const pending = usePendingApprovals(tab === "pending");
  const overdue = useOverdueApprovals(tab === "overdue");
  const claim = useClaimApprovalStep();
  const query = tab === "overdue" ? overdue : pending;
  const parsedItems = recordArray<ApprovalQueueItem>(query.data);
  const malformed = !query.isLoading && !query.isError && query.data !== undefined && parsedItems === null;
  const items = parsedItems ?? [];

  return (
    <>
      <PageHeading
        eyebrow="FINANCE WORKSPACE"
        title="Approvals"
        note="Everything routed to you, ranked by how urgent it is."
        actions={
          <div className="ap-subnav">
            <button type="button" className={`ap-subnav-item${tab === "pending" ? " active" : ""}`} onClick={() => setTab("pending")}>Pending</button>
            <button type="button" className={`ap-subnav-item${tab === "overdue" ? " active" : ""}`} onClick={() => setTab("overdue")}>Overdue</button>
          </div>
        }
      />

      {query.isLoading ? (
        <PageLoading variant="table" rows={6} />
      ) : query.isError || malformed ? (
        <PageError title="Couldn't load your approval queue" onRetry={query.refetch} />
      ) : !items.length ? (
        <EmptyState
          icon={CheckCircle2}
          title={tab === "overdue" ? "Nothing overdue" : "Nothing waiting on you"}
          message={tab === "overdue" ? "No pending approval has slipped past its due date." : "New invoices will land here as soon as they're routed to you."}
        />
      ) : (
        <div className="approval-list">
          {items.map((item) => (
            <ApprovalCard
              key={item.step_id}
              item={item}
              claim={claim}
              returnTo={`/dashboard/approvals?view=${tab}`}
            />
          ))}
        </div>
      )}
    </>
  );
}

function ApprovalCard({
  item, claim, returnTo,
}: {
  item: ApprovalQueueItem;
  claim: ReturnType<typeof useClaimApprovalStep>;
  returnTo: string;
}) {
  const tone = item.risk_level === "high" ? "danger" : item.risk_level === "medium" ? "warn" : item.risk_level === "low" ? "good" : "neutral";
  const isClaiming = claim.isPending && claim.variables === item.step_id;
  const isGroupStep = !!item.approver_group_id;
  const isClaimed = isGroupStep && item.claimed_by != null;

  return (
    <div className={`approval-card${item.is_urgent ? " urgent" : ""}`}>
      <div className="approval-card-top">
        <div>
          <div className="approval-card-vendor">{item.vendor_name || "Unknown vendor"}</div>
          <div className="approval-card-meta">
            {item.document_number || "No invoice #"} · {item.step_name} · Step {item.step_number}
          </div>
        </div>
        <div className="approval-card-amount serif">{money(item.total_amount, item.currency)}</div>
      </div>

      <div className="approval-card-meta-row">
        <span className={`status-pill ${tone}`}>
          <ShieldAlert size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
          {item.risk_level ? `${item.risk_level} risk` : "Analysis pending"} · {item.health_score ?? "—"}/100
        </span>
        <span className="approval-card-due">
          <Clock3 size={12} /> {fmtDate(item.due_date)}
        </span>
        {item.is_urgent && <span className="status-pill danger">Urgent</span>}
      </div>

      <div className="approval-card-actions">
        <Link href={buildApprovalReviewHref(item.document_id, item.step_id, returnTo)} className="btn-secondary">
          <ExternalLink size={13} /> Review and decide
        </Link>
        {isGroupStep && !isClaimed && (
          <button
            type="button"
            className="btn-secondary"
            disabled={isClaiming}
            onClick={() => claim.mutate(item.step_id)}
          >
            {isClaiming ? <Loader2 size={14} className="spin" /> : null} Claim task
          </button>
        )}
        {isGroupStep && isClaimed && <span className="status-pill good">Claimed</span>}
      </div>
    </div>
  );
}
