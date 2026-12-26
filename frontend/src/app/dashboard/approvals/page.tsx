"use client";
// AP-03 — Work Queue · Approvals

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import PageHeading from "@/components/stitch/PageHeading";
import { V3Icon, SummaryCard, Pagination } from "@/components/v3";
import { MobileActionBar } from "@/components/stitch/MobileChrome";
import { useOverdueApprovals, usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useClaimApprovalStep } from "@/hooks/useAP";
import type { ApprovalQueueItem } from "@/api/approvals";
import { buildApprovalReviewHref } from "@/lib/approvalNavigation";
import { money as formatMoney } from "@/lib/money";
import { pendingApprovalSummary } from "@/lib/apDashboardData";
import { recordArray } from "@/lib/response-validation";

const PAGE_SIZE = 10;

function money(n: number | null | undefined, currency?: string | null) {
  return formatMoney(n, currency);
}

/**
 * AP-03 — Work Queue · Approvals.
 *
 * Composition from the approved board: the three Work Queue tabs with Approvals
 * selected, a Scope / Status / Search filter row, two summary cards (My
 * approvals, Overdue), the approval table and the `View history` footer bar.
 *
 * Every count is gated: a failed or malformed queue read renders `—`, never 0.
 */
export default function ApprovalsPage() {
  return (
    <Suspense fallback={<div className="sk-canvas sk-canvas--wq"><div className="sk-card"><div className="sk-skeleton" style={{ height: 240 }} /></div></div>}>
      <ApprovalsContent />
    </Suspense>
  );
}

function ApprovalsContent() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<"pending" | "overdue">(searchParams.get("view") === "overdue" ? "overdue" : "pending");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const pending = usePendingApprovals(status === "pending");
  const overdue = useOverdueApprovals(status === "overdue");
  const claim = useClaimApprovalStep();

  const active = status === "overdue" ? overdue : pending;
  const parsedItems = recordArray<ApprovalQueueItem>(active.data);
  const malformed = !active.isLoading && !active.isError && active.data !== undefined && parsedItems === null;
  const items = parsedItems ?? [];
  const authority = pendingApprovalSummary(items);
  const pendingSteps = items.length;

  /**
   * A failed or malformed queue read is not an empty queue.
   *
   * `items` falls back to `[]` so nothing renders, but a count derived from that
   * fallback would state "0 urgent" and "0 high risk" as confirmed facts about
   * the workspace. Every counter is therefore shown only when the read
   * succeeded and its payload was a list — otherwise "—".
   */
  const countsReadable = !active.isLoading && !active.isError && !malformed && parsedItems !== null;

  const filtered = query.trim()
    ? items.filter((item) => {
        const needle = query.trim().toLowerCase();
        return (
          (item.document_number ?? "").toLowerCase().includes(needle) ||
          (item.vendor_name ?? "").toLowerCase().includes(needle)
        );
      })
    : items;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <>
      <div className="sk-canvas sk-canvas--wq">
        <PageHeading title="Work Queue · Approvals" note="Review documents waiting for your decision." />

        {/* Approved tab strip — the three Work Queue tabs, Approvals selected */}
        <div className="sk-tabs">
          <div className="sk-tab-group" role="tablist" aria-label="Work Queue views">
            <Link href="/dashboard/work-queue" className="sk-tab" role="tab" aria-selected={false}>
              Invoices
            </Link>
            <Link href="/dashboard/work-queue?tab=exceptions" className="sk-tab" role="tab" aria-selected={false}>
              Exceptions
            </Link>
            <Link href="/dashboard/approvals" className="sk-tab sk-tab--active" role="tab" aria-selected>
              Approvals
            </Link>
          </div>
        </div>

        {/* Approved filter row: Scope · Status · Search */}
        <div className="v3-filter-row v3-filter-row--3" role="group" aria-label="Approval filters">
          <div className="v3-filter">
            <label htmlFor="ap03-scope" className="v3-filter-label">Scope</label>
            <div className="v3-control">
              <span className="v3-control-tile" aria-hidden="true"><V3Icon name="filter" size="sm" /></span>
              <select id="ap03-scope" className="v3-control-select" defaultValue="mine">
                <option value="mine">Assigned to me</option>
              </select>
              <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
            </div>
          </div>
          <div className="v3-filter">
            <label htmlFor="ap03-status" className="v3-filter-label">Status</label>
            <div className="v3-control">
              <span className="v3-control-tile" aria-hidden="true"><V3Icon name="filter" size="sm" /></span>
              <select
                id="ap03-status"
                className="v3-control-select"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value === "overdue" ? "overdue" : "pending");
                  setPage(0);
                }}
              >
                <option value="pending">Pending</option>
                <option value="overdue">Overdue</option>
              </select>
              <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
            </div>
          </div>
          <div className="v3-filter">
            <label htmlFor="ap03-search" className="v3-filter-label">Search</label>
            <div className="v3-control">
              <span className="v3-control-tile" aria-hidden="true"><V3Icon name="search" size="sm" /></span>
              <input
                id="ap03-search"
                className="v3-control-input"
                type="search"
                placeholder="Invoice / supplier"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </div>
          </div>
        </div>

        {/* Approved summary cards */}
        <div className="v3-summary-grid v3-summary-grid--2">
          <SummaryCard
            label="My approvals"
            value={countsReadable ? String(pendingSteps) : undefined}
            tone="warning"
            icon="check"
            unavailable={!countsReadable}
            note={countsReadable ? undefined : "Queue unreadable"}
          />
          <SummaryCard
            label="Overdue"
            value={countsReadable ? String(items.filter((i) => i.is_urgent).length) : undefined}
            tone="error"
            icon="warning"
            unavailable={!countsReadable}
            note={countsReadable ? undefined : "Queue unreadable"}
          />
        </div>

        {active.isLoading ? (
          <div className="v3-table-card" aria-busy="true">
            <div className="sk-skeleton-row"><div className="sk-skeleton" style={{ width: "30%" }} /></div>
            <div className="sk-skeleton-row"><div className="sk-skeleton" style={{ width: "45%" }} /></div>
            <div className="sk-skeleton-row"><div className="sk-skeleton" style={{ width: "38%" }} /></div>
          </div>
        ) : active.isError || malformed ? (
          <div className="v3-table-card" role="alert">
            <div className="v3-chart-empty">
              Couldn&rsquo;t load your approval queue.{" "}
              {malformed ? "The approval response was malformed, so no steps are shown." : "Please retry."}
            </div>
            <div style={{ display: "flex", justifyContent: "center", paddingBottom: 16 }}>
              <button type="button" className="v3-btn v3-btn--secondary" onClick={() => void active.refetch()}>
                Retry
              </button>
            </div>
          </div>
        ) : !visible.length ? (
          <div className="v3-table-card">
            <div className="v3-chart-empty">
              {status === "overdue"
                ? "No pending approval has slipped past its due date."
                : "New invoices will land here as soon as they are routed to you."}
            </div>
          </div>
        ) : (
          <>
            <div className="v3-table-card">
              <div className="sk-table-scroll">
                <table className="sk-table v3-ap-table">
                  <thead>
                    <tr>
                      <th>Approval</th>
                      <th>Supplier</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th aria-label="Action" />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((item) => (
                      <ApprovalRow
                        key={item.step_id}
                        item={item}
                        claim={claim}
                        returnTo={`/dashboard/approvals?view=${status}`}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="sk-wq-pager-row">
                <Pagination
                  page={page + 1}
                  pageCount={pageCount}
                  onPrevious={() => setPage((p) => Math.max(0, p - 1))}
                  onNext={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                  busy={active.isFetching}
                />
              </div>
            </div>
          </>
        )}

        <div className="v3-page-footerbar">
          <Link href="/dashboard/history" className="v3-btn v3-btn--secondary">View history</Link>
        </div>
      </div>

      <MobileActionBar primary={{ label: "Review queue", href: "/dashboard/work-queue" }} />
    </>
  );
}

/** One approval row in the approved table geometry. */
function ApprovalRow({
  item,
  claim,
  returnTo,
}: {
  item: ApprovalQueueItem;
  claim: ReturnType<typeof useClaimApprovalStep>;
  returnTo: string;
}) {
  const isClaiming = claim.isPending && claim.variables === item.step_id;
  const isGroupStep = !!item.approver_group_id;
  const isClaimed = isGroupStep && item.claimed_by != null;
  return (
    <tr data-approval-step={item.step_id}>
      <td className="v3-ap-ref">
        {item.document_number || "No invoice #"}
        {isGroupStep && isClaimed ? <span className="v3-ap-flag">Claimed</span> : null}
      </td>
      <td>{item.vendor_name || "Unknown vendor"}</td>
      <td className="v3-ap-amount">{money(item.total_amount, item.currency)}</td>
      <td>
        {item.is_urgent ? (
          <span className="v3-status v3-status--warn">Awaiting you</span>
        ) : (
          <span className="v3-status v3-status--neutral">Awaiting you</span>
        )}
      </td>
      <td className="v3-ap-action">
        {isGroupStep && !isClaimed ? (
          <button
            type="button"
            className="v3-row-link"
            disabled={isClaiming}
            onClick={() => claim.mutate(item.step_id)}
          >
            {isClaiming ? "Claiming…" : "Claim"}
          </button>
        ) : null}
        <Link href={buildApprovalReviewHref(item.document_id, item.step_id, returnTo)} className="v3-row-link">
          Review <V3Icon name="chevron-right" size="sm" />
        </Link>
      </td>
    </tr>
  );
}
