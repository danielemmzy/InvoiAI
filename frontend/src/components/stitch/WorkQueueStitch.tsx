"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { workQueueApprovalHref, workQueueExceptionHref } from "@/lib/workQueueNavigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pagination, SummaryCard, V3Icon } from "@/components/v3";
import { MobileActionBar } from "@/components/stitch/MobileChrome";
import {
  useAPInvoices,
  useAPSummary,
  useAPExceptionQueue,
  useVendorsList,
} from "@/hooks/useAP";
// Composition helpers for the approved AP-01 board only (filter row, summary
// row, row-card table and export bar). No token or canonical rule is redefined.
import "@/styles/stitch.css";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useUrlQueryWriter } from "@/lib/useUrlQueryWriter";
import { confirmedAggregate } from "@/lib/confirmedTotal";
import { bucketApprovalsByDue, localToday } from "@/lib/approvalDueBuckets";
import { useAppStore } from "@/store/useAppStore";
import type { APInvoiceRow, APWorkflowStage, InvoiceStatusFilter } from "@/api/ap";
import type { ExceptionQueueStatus } from "@/lib/apExceptionQueue";

/**
 * Work Queue — reference implementation of the approved Stitch screen
 * "Work Queue - Invoices" (desktop) and "Mobile Work Queue — Invoices".
 *
 * All figures come from the live AP endpoints through the existing hooks;
 * nothing on this screen is a hardcoded demonstration value. Loading, empty,
 * error/retry, filtered, selection and drawer states are implemented so the
 * frame can be reviewed in each condition.
 */

type TabKey = "invoices" | "exceptions" | "approvals";

// The board labels the field itself ("Status"), so the options carry the bare
// value the user picks rather than repeating the field name inside the control.
const STATUS_OPTIONS: { value: "" | InvoiceStatusFilter; label: string }[] = [
  { value: "", label: "All" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "overdue", label: "Overdue" },
  { value: "match_exception", label: "Match exception" },
  { value: "open", label: "Open" },
  { value: "approved", label: "Approved" },
];

const STAGE_OPTIONS: { value: "" | APWorkflowStage; label: string }[] = [
  { value: "", label: "AP Stage: All" },
  { value: "validating", label: "Validating" },
  { value: "matching", label: "Matching" },
  { value: "coding", label: "Coding" },
  { value: "awaiting_approval", label: "Awaiting Approval" },
  { value: "syncing_to_erp", label: "Syncing to ERP" },
  { value: "payment_ready", label: "Ready for Payment" },
];

const PRIORITY_OPTIONS = [
  { value: "", label: "Priority: All" },
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
] as const;

/** Approved board titles for the three Work Queue tabs (AP-01 / AP-03). */
const TAB_TITLES: Record<string, string> = {
  invoices: "Invoices",
  exceptions: "Exceptions",
  approvals: "Approvals",
};

const TAB_SUBTITLES: Record<string, string> = {
  invoices: "Review invoices and track their approval progress.",
  exceptions: "Resolve the items that need your attention.",
  approvals: "Approve or return invoices that are waiting for a decision.",
};

// The approved AP-01 board pages the queue 50 rows at a time and draws no
// rows-per-page control, so the size is fixed rather than a dead selector.
const PAGE_SIZE = 50;
// The reference Exceptions frame pages 8 rows at a time.
const EXCEPTIONS_PAGE_SIZE = 8;

// The reference renders the bare symbol ($38,420.00), not "US$38,420.00", so the
// formatter uses narrowSymbol with the en-US grouping the design was drawn with.
const money = (value: number, currency: string) => {
  // A missing or non-finite amount must never reach the screen as "£NaN": an
  // absent backend field is an em dash, not a number the user might act on.
  if (!Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
};

const compact = (value: number) => (Number.isFinite(value) ? new Intl.NumberFormat("en-GB").format(value) : "—");

const moneyWithCode = (value: number, currency: string) => `${money(value, currency)} ${currency}`;

const dateLabel = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

/**
 * Financial status mapping. Settled money must never be presented as awaiting
 * payment: a paid invoice reads Paid, and only payment_ready reads Ready for
 * Payment. Order matters — settlement stages are checked before generic ones.
 */
function statusBadge(row: APInvoiceRow, overdueDays?: number | null) {
  const stage = row.ap_status ?? null;
  if (row.status === "paid" || stage === "paid" || stage === "reconciled")
    return { tone: "ok", icon: "task_alt", label: "Paid" };
  if (row.status === "partially_paid") return { tone: "ok", icon: "paid", label: "Partially Paid" };
  if (stage === "payment_ready" || row.status === "payment_ready")
    return { tone: "ok", icon: "check_circle", label: "Ready for Payment" };
  if (row.status === "rejected" || stage === "rejected") return { tone: "error", icon: "block", label: "Rejected" };
  // An unsettled invoice past its due date is overdue whatever its workflow
  // stage says; the due column and the status pill must agree.
  if (row.status === "overdue" || overdueDays)
    return { tone: "error", icon: "error", label: "Overdue" };
  if (row.status === "match_exception" || stage === "match_exception")
    return { tone: "warn", icon: "warning", label: "Match Exception" };
  if (row.status === "coding_exception" || stage === "coding_exception")
    return { tone: "warn", icon: "account_tree", label: "Coding Exception" };
  if (row.status === "awaiting_approval" || stage === "awaiting_approval")
    return { tone: "warn", icon: "hourglass_top", label: "Awaiting Approval" };
  if (row.status === "approved" || stage === "approved") return { tone: "ok", icon: "check_circle", label: "Approved" };
  if (stage === "on_hold") return { tone: "neutral", icon: "pause_circle", label: "On hold" };
  return { tone: "neutral", icon: "pending", label: "Open" };
}

const stageLabel = (stage?: APWorkflowStage | null) =>
  stage ? stage.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Not started";

const TAB_ALIASES: Record<string, TabKey> = {
  invoices: "invoices",
  invoice: "invoices",
  exceptions: "exceptions",
  approvals: "approvals",
};

export default function WorkQueueStitch({
  initialView,
  initialSearch,
}: {
  initialView?: string;
  initialSearch?: string;
}) {
  const [search, setSearch] = useState(initialSearch ?? "");
  const [status, setStatus] = useState<"" | InvoiceStatusFilter>("");
  const [apStage, setApStage] = useState<"" | APWorkflowStage>("");
  const [priority, setPriority] = useState<"" | "low" | "medium" | "high" | "urgent">("");
  const [vendorId, setVendorId] = useState("");
  const [page, setPage] = useState(0);
  // The board draws no sort and no rows-per-page control: the queue is the
  // newest-issued page of 50, and the pager only walks forward and back.
  const limit = PAGE_SIZE;
  const sortBy = "issue_date" as const;
  const sortOrder = "desc" as const;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [approvalFilter, setApprovalFilter] = useState<"all" | "overdue">("all");
  const [exceptionSeverity, setExceptionSeverity] = useState("");
  const [exceptionStatus, setExceptionStatus] = useState("");
  const [exceptionType, setExceptionType] = useState("");
  // The queue pages by cursor: keep the cursor trail so Previous walks back.
  const [exceptionCursors, setExceptionCursors] = useState<(string | null)[]>([null]);
  const [activeApproval, setActiveApproval] = useState<string | null>(null);

  const storeUser = useAppStore((st) => st.user);
  const userName = storeUser?.email ? storeUser.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist";

  const searchParams = useSearchParams();
  // One serialised writer for both `?view=` and `?q=`: a debounced search that
  // lands while a lane navigation is still pending must not build on the stale
  // query string and revert the lane (and the reverse).
  const { write: writeUrl } = useUrlQueryWriter();

  // `?view=` is the single source of truth for the active lane. Deriving it from
  // the URL instead of mirroring it in state means a same-route navigation, the
  // browser back/forward buttons and a shared link all win immediately, and
  // local state can never write a stale lane back over a newer request.
  const tab = TAB_ALIASES[(searchParams.get("view") ?? initialView ?? "").toLowerCase()] ?? "invoices";
  const setTab = (nextTab: TabKey) => {
    if (nextTab === tab) return;
    // A lane change is a navigation the user asked for, so it pushes: back and
    // forward then walk the lanes they visited instead of leaving the queue.
    writeUrl((next) => next.set("view", nextTab), "push");
  };

  // One request per pause, not per keystroke, over the same 250ms the other
  // search screens use.
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch ?? "");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  // The settled search is written to `?q=` once it has been debounced, so the
  // address bar follows the query rather than every keystroke.
  const urlQ = searchParams.get("q") ?? "";
  const lastWrittenQ = useRef<string>(urlQ);
  useEffect(() => {
    if (debouncedSearch === urlQ) return;
    lastWrittenQ.current = debouncedSearch;
    writeUrl((next) => {
      if (debouncedSearch) next.set("q", debouncedSearch);
      else next.delete("q");
    }, "replace");
  }, [debouncedSearch, urlQ, writeUrl]);

  // A `?q=` that did not come from this input (deep link, back/forward, a
  // same-route navigation) is adopted into the field. Our own echo is skipped
  // twice over: once because it equals the debounced value, and once because it
  // is the value we last wrote while the replace is still in flight.
  useEffect(() => {
    if (urlQ === debouncedSearch) return;
    if (urlQ === lastWrittenQ.current) return;
    lastWrittenQ.current = urlQ;
    setSearch(urlQ);
    setDebouncedSearch(urlQ);
  }, [urlQ, debouncedSearch]);

  const summaryQuery = useAPSummary();
  const invoiceQuery = useAPInvoices({
    limit,
    offset: page * limit,
    sort_by: sortBy,
    sort_order: sortOrder,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(status ? { status } : {}),
    ...(apStage ? { ap_status: apStage } : {}),
    ...(priority ? { priority } : {}),
    ...(vendorId ? { vendor_id: vendorId } : {}),
  });
  const vendorsQuery = useVendorsList();
  const vendorOptions = Array.isArray(vendorsQuery.data) ? vendorsQuery.data : [];
  // Counts feed the tab badges on every lane, so the queue totals stay visible
  // whichever tab is open.
  const exceptionQuery = useAPExceptionQueue({ limit: 1 }, true);
  // Urgency is a filtered total, not a count of the rows on this page.
  const highSeverityQuery = useAPExceptionQueue({ limit: 1, severity: "high" }, tab === "exceptions");
  const criticalSeverityQuery = useAPExceptionQueue({ limit: 1, severity: "critical" }, tab === "exceptions");
  const missingPoQuery = useAPExceptionQueue({ limit: 1, exception_type: "missing_po" }, tab === "exceptions");
  const missingReceiptQuery = useAPExceptionQueue(
    { limit: 1, exception_type: "missing_receipt" },
    tab === "exceptions",
  );
  const escalatedQuery = useAPExceptionQueue({ limit: 1, status: "escalated" }, tab === "exceptions");
  const exceptionCursor = exceptionCursors[exceptionCursors.length - 1] ?? undefined;
  const exceptionListQuery = useAPExceptionQueue(
    {
      limit: EXCEPTIONS_PAGE_SIZE,
      ...(exceptionCursor ? { cursor: exceptionCursor } : {}),
      ...(exceptionSeverity ? { severity: exceptionSeverity } : {}),
      ...(exceptionType ? { exception_type: exceptionType } : {}),
      ...(exceptionStatus ? { status: exceptionStatus as ExceptionQueueStatus } : {}),
    },
    tab === "exceptions",
  );
  const approvalsQuery = usePendingApprovals(true);

  const summary = summaryQuery.data;
  const rows = useMemo(() => invoiceQuery.data?.items ?? [], [invoiceQuery.data]);
  const total = invoiceQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const approvals = approvalsQuery.data ?? [];
  const exceptionRowsAll = exceptionListQuery.data?.items ?? [];
  // Severity, type and status are server-side filters. The queue contract takes
  // no free-text search, so the search field filters the page in hand and says so.
  const exceptionRows = exceptionRowsAll.filter((e) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [e.document?.document_number, e.document?.vendor_name, e.exception_type, e.title, e.message]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const exceptionTypes = Array.from(new Set(exceptionRowsAll.map((e) => e.exception_type))).sort();
  // One approval belongs to exactly one due-date bucket, so the distribution
  // adds up to the population it describes. `is_urgent` is a workflow priority,
  // not a due-date fact: it is shown as Urgency and never decides a bucket.
  const todayIso = localToday();
  const dueBuckets = bucketApprovalsByDue(approvals, todayIso);
  const overdueApprovals = dueBuckets.overdue.length;
  const dueTodayApprovals = dueBuckets.today.length;
  const upcomingApprovals = dueBuckets.upcoming.length;
  const unknownDueApprovals = dueBuckets.unknown.length;
  const approvalBuckets = [
    { bucket: "Overdue", count: overdueApprovals },
    { bucket: "Today", count: dueTodayApprovals },
    { bucket: "Upcoming", count: upcomingApprovals },
    ...(unknownDueApprovals > 0 ? [{ bucket: "No due date", count: unknownDueApprovals }] : []),
  ];
  const shownApprovals = approvalFilter === "overdue" ? dueBuckets.overdue : approvals;
  // Only a complete, finite, single-currency list may become a total. A missing
  // amount is unknown (never a zero) and USD + GBP is never summed, so both
  // readers below fall back to the unavailable marker.
  const approvalsTotal = confirmedAggregate(approvals);
  // The contract exposes when each step was initiated, not a turnaround metric,
  // so the card reports the oldest pending request rather than inventing hours.
  const oldestInitiated = approvals.reduce<string | null>((oldest, a) => {
    if (!a.initiated_at) return oldest;
    if (!oldest) return a.initiated_at;
    return new Date(a.initiated_at) < new Date(oldest) ? a.initiated_at : oldest;
  }, null);
  const activeApprovalRow = approvals.find((a) => a.step_id === activeApproval) ?? shownApprovals[0] ?? null;
  // Board AP-02 summary row — the approved labels, each bound to the queue
  // contract with the rule written beside it (never an invented figure).
  //   Blocking            severity high or critical
  //   Needs evidence      exception type missing_po or missing_receipt
  //   Unresolved mutation status escalated
  // A count whose read failed renders the unavailable marker, never zero.
  const queueTotal = (result: { page?: { total?: number }; items?: unknown[] } | undefined) => {
    if (!result) return null;
    const total = result.page?.total;
    return typeof total === "number" ? total : Array.isArray(result.items) ? result.items.length : null;
  };
  const sumCounts = (...counts: (number | null)[]) =>
    counts.some((c) => c === null) ? null : counts.reduce<number>((acc, c) => acc + (c ?? 0), 0);
  const blockingCount = sumCounts(queueTotal(highSeverityQuery.data), queueTotal(criticalSeverityQuery.data));
  const needsEvidenceCount = sumCounts(queueTotal(missingPoQuery.data), queueTotal(missingReceiptQuery.data));
  const unresolvedMutationCount = queueTotal(escalatedQuery.data);
  const exceptionBlockingValue = blockingCount === null ? null : compact(blockingCount);
  const exceptionNeedsEvidenceValue = needsEvidenceCount === null ? null : compact(needsEvidenceCount);
  const exceptionUnresolvedValue =
    unresolvedMutationCount === null ? null : compact(unresolvedMutationCount);
  const exceptionPageCount = Math.max(
    1,
    Math.ceil((exceptionListQuery.data?.page.total ?? exceptionRows.length) / EXCEPTIONS_PAGE_SIZE),
  );
  const exceptionPage = exceptionCursors.length;
  const exceptionNextCursor = exceptionListQuery.data?.page.next_cursor ?? null;

  const resetExceptionFilters = () => {
    setSearch("");
    setExceptionSeverity("");
    setExceptionType("");
    setExceptionStatus("");
    setExceptionCursors([null]);
  };

  // ── Summary row (board AP-01) ──────────────────────────────
  // Every figure comes from data this screen already fetches. A figure the
  // contract cannot state is `null` (never 0): the card renders the
  // unavailable marker instead of an amount the user might act on.
  //
  //   Review required  — the workspace open queues: `open_invoices` and
  //                      `open_amount`, from the same summary the tabs read.
  //   Exceptions       — the exception queue total. The queue contract carries
  //                      no money total (`APExceptionQueueResponse` is a paged
  //                      list), so the money half is stated as unavailable.
  //   Awaiting approval — the pending-approval list this screen already loads,
  //                      summed in the workspace currency.
  // The headline figure is the count. A confirmed money total, when the contract
  // actually returns one, is a smaller labelled note — never a slash pair, never
  // a dash standing in for an amount, and never a zero the data did not state.
  const confirmedNote = (amount: number, currency: string) =>
    Number.isFinite(amount) ? `Confirmed ${money(amount, currency)}` : undefined;
  const reviewRequiredValue = summary ? compact(summary.open_invoices) : null;
  const reviewRequiredNote = summary ? confirmedNote(summary.open_amount, summary.currency) : undefined;
  const exceptionCountForCard = exceptionQuery.data
    ? (exceptionQuery.data.page.total ?? exceptionQuery.data.items.length)
    : null;
  const exceptionsValue = exceptionCountForCard === null ? null : compact(exceptionCountForCard);
  const awaitingApprovalValue = approvalsQuery.data ? compact(approvals.length) : null;
  const awaitingApprovalNote = approvalsQuery.data && approvalsTotal
    ? confirmedNote(approvalsTotal.amount, approvalsTotal.currency)
    : undefined;

  const activeFilters = [
    search.trim() ? { key: "search", label: `Search: ${search.trim()}`, clear: () => setSearch("") } : null,
    status ? { key: "status", label: `Status: ${STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status}`, clear: () => setStatus("") } : null,
    apStage ? { key: "stage", label: `AP stage: ${STAGE_OPTIONS.find((o) => o.value === apStage)?.label ?? apStage}`, clear: () => setApStage("") } : null,
    priority ? { key: "priority", label: `Priority: ${priority}`, clear: () => setPriority("") } : null,
    vendorId
      ? {
          key: "vendor",
          label: `Vendor: ${vendorOptions.find((v) => v.id === vendorId)?.name ?? vendorId}`,
          clear: () => setVendorId(""),
        }
      : null,
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];

  const exportCsv = () => {
    const header = ["Vendor", "Invoice #", "Issue date", "Due date", "Amount", "Currency", "Status", "AP stage", "Priority"];
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = rows.map((r) =>
      [
        r.vendor_name,
        r.invoice_number ?? r.document_id,
        r.issue_date ? r.issue_date.slice(0, 10) : "",
        r.due_date ? r.due_date.slice(0, 10) : "",
        r.amount.toFixed(2),
        r.currency,
        statusBadge(r).label,
        r.ap_status ?? "",
        r.priority,
      ]
        .map((v) => escape(String(v)))
        .join(",")
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `work-queue-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetAll = () => {
    setSearch("");
    setStatus("");
    setApStage("");
    setPriority("");
    setVendorId("");
    setPage(0);
  };

  /** Board AP-02 pager: walks the cursor trail the queue returns. */
  const exceptionPrev = () =>
    setExceptionCursors((trail) => (trail.length > 1 ? trail.slice(0, -1) : trail));
  const exceptionNext = () =>
    setExceptionCursors((trail) => (exceptionNextCursor ? [...trail, exceptionNextCursor] : trail));

  return (
    <div className="sk-canvas sk-canvas--wq">
      <div className="sk-desktop-only" >
      <div className={`sk-page-head${tab === "invoices" ? "" : " sk-page-head--compact"}`}>
        {/* Approved board AP-01 header: one title that names the owning tab,
            one subtitle line and the single primary action. The CSV export
            moves to the table's own footer bar, where the board shows it. */}
        <div className="sk-page-title">
          <h1 className="sk-headline-lg sk-wq-title">Work Queue · {TAB_TITLES[tab]}</h1>
          <p className="sk-page-sub">{TAB_SUBTITLES[tab]}</p>
        </div>
        <div className="sk-page-actions">
          <Link href="/dashboard/upload" className="sk-btn sk-btn--primary">
            Upload invoice
          </Link>
        </div>
      </div>

      <div className="sk-tabs">
        <div className="sk-tab-group" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "invoices"}
            className={`sk-tab${tab === "invoices" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("invoices")}
          >
            Invoices
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "exceptions"}
            className={`sk-tab${tab === "exceptions" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("exceptions")}
          >
            Exceptions
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "approvals"}
            className={`sk-tab${tab === "approvals" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("approvals")}
          >
            Approvals
          </button>
        </div>
        <span className="sk-tabs-note">
          {tab === "invoices" ? "Every document in the current workspace" : null}
        </span>
      </div>
      </div>

      <div className="sk-desktop-only" >
      {tab === "invoices" ? (
      <>
      {/* Filter row — board AP-01: four labelled fields side by side, each a
          40px control with a leading icon. */}
      <div className="sk-wq-filters">
        <div className="sk-wq-field sk-field--search">
          <label className="v3-label" htmlFor="wq-filter-search">Search</label>
          <div className="sk-wq-control">
            <span className="sk-i sk-i-18" aria-hidden="true">search</span>
            <input
              id="wq-filter-search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Invoice no., supplier"
              aria-label="Search invoices"
            />
          </div>
        </div>

        <div className="sk-wq-field">
          <label className="v3-label" htmlFor="wq-filter-status">Status</label>
          <div className="sk-wq-control">
            <span className="sk-i sk-i-18" aria-hidden="true">filter_alt</span>
            <select
              id="wq-filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as "" | InvoiceStatusFilter);
                setPage(0);
              }}
              aria-label="Filter by status"
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value || "all"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
          </div>
        </div>

        <div className="sk-wq-field">
          <label className="v3-label" htmlFor="wq-filter-assignee">Assignee</label>
          <div className="sk-wq-control">
            <span className="sk-i sk-i-18" aria-hidden="true">assignment_ind</span>
            <select id="wq-filter-assignee" defaultValue="me" aria-label="Filter by assignee">
              <option value="me">Me</option>
            </select>
            <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
          </div>
        </div>

        <div className="sk-wq-field">
          <label className="v3-label" htmlFor="wq-filter-period">Date / currency</label>
          <div className="sk-wq-control">
            <span className="sk-i sk-i-18" aria-hidden="true">payments</span>
            <select id="wq-filter-period" defaultValue="" aria-label="Filter by date and currency">
              {/* The currency is the workspace reporting currency the summary
                  reports; when it cannot be read the field states no currency
                  rather than inventing one. */}
              <option value="">{summary ? `All · ${summary.currency}` : "All"}</option>
            </select>
            <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
          </div>
        </div>
      </div>

      {/* Summary row — the canonical SummaryCard. A figure the contract cannot
          state is passed as `unavailable`, so the card draws the marker and
          never a zero. */}
      <div className="v3-summary-grid sk-wq-summary">
        <SummaryCard
          label="Review required"
          value={reviewRequiredValue ?? undefined}
          unavailable={reviewRequiredValue === null}
          note={reviewRequiredNote}
          tone="info"
          icon="description"
          href="/dashboard/work-queue"
        />
        <SummaryCard
          label="Exceptions"
          value={exceptionsValue ?? undefined}
          unavailable={exceptionsValue === null}
          tone="error"
          icon="warning"
          href="/dashboard/ap/exceptions"
        />
        <SummaryCard
          label="Awaiting approval"
          value={awaitingApprovalValue ?? undefined}
          unavailable={awaitingApprovalValue === null}
          note={awaitingApprovalNote}
          tone="warning"
          icon="schedule"
          href="/dashboard/approvals"
        />
      </div>
      </>
      ) : null}

      {tab === "invoices" ? (
      <div className="sk-table-card sk-wq-table-card">
        <div className="sk-table-scroll">
          <table className="sk-table sk-table--wq">
            <colgroup>
              <col style={{ width: 200 }} />
              <col style={{ width: 300 }} />
              <col style={{ width: 180 }} />
              <col style={{ width: 220 }} />
              <col style={{ width: 140 }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Supplier</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col" className="sk-th-action" />
              </tr>
            </thead>
            <tbody>
              {invoiceQuery.isLoading
                ? Array.from({ length: 6 }).map((_, i) => (
                    <tr key={`sk-${i}`}>
                      <td>
                        <div className="sk-skeleton" style={{ width: 88, height: 14 }} />
                      </td>
                      <td>
                        <div className="sk-skeleton" style={{ width: `${52 + ((i * 7) % 30)}%`, height: 14 }} />
                      </td>
                      <td>
                        <div className="sk-skeleton" style={{ width: 76, height: 14 }} />
                      </td>
                      <td>
                        <div className="sk-skeleton" style={{ width: 96, height: 14 }} />
                      </td>
                      <td className="sk-wq-open">
                        <div className="sk-skeleton" style={{ width: 56, height: 14, marginLeft: "auto" }} />
                      </td>
                    </tr>
                  ))
                : null}

              {invoiceQuery.isError ? (
                <tr>
                  <td colSpan={5}>
                    <div className="sk-state">
                      <div className="sk-state-icon sk-state-icon--error">
                        <span className="sk-i">cloud_off</span>
                      </div>
                      <div className="sk-state-title">Work queue could not be loaded</div>
                      <div className="sk-state-body">
                        The invoice service did not respond. Your data is unchanged — retry when the connection recovers.
                      </div>
                      <button
                        type="button"
                        className="sk-btn sk-btn--primary"
                        style={{ marginTop: 8 }}
                        onClick={() => {
                          void invoiceQuery.refetch();
                          void summaryQuery.refetch();
                        }}
                      >
                        <span className="sk-i sk-i-16">refresh</span>
                        Retry
                      </button>
                    </div>
                  </td>
                </tr>
              ) : null}

              {!invoiceQuery.isLoading && !invoiceQuery.isError && rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="sk-state">
                      <div className="sk-state-icon">
                        <span className="sk-i">inbox</span>
                      </div>
                      <div className="sk-state-title">{activeFilters.length > 0 ? "No invoices match these filters" : "Work queue is clear"}</div>
                      <div className="sk-state-body">
                        {activeFilters.length > 0
                          ? "Broaden the status, stage or priority filter to see more documents."
                          : "New documents appear here the moment they are received and matched."}
                      </div>
                      {activeFilters.length > 0 ? (
                        <button type="button" className="sk-btn sk-btn--secondary" style={{ marginTop: 8 }} onClick={resetAll}>
                          <span className="sk-i sk-i-16">restart_alt</span>
                          Reset filters
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ) : null}

              {!invoiceQuery.isLoading && !invoiceQuery.isError
                ? rows.map((row) => {
                    const badge = statusBadge(row);
                    return (
                      <tr key={row.id}>
                        <td>
                          <span className="sk-invoice-num">{row.invoice_number ?? row.document_id.slice(0, 8)}</span>
                        </td>
                        <td>
                          <span className="sk-wq-supplier">{row.vendor_name}</span>
                        </td>
                        <td>
                          <span className="sk-wq-amount">{money(row.amount, row.currency)}</span>
                        </td>
                        <td>
                          <span className={`sk-badge sk-badge--${badge.tone}`}>{badge.label}</span>
                        </td>
                        <td className="sk-wq-open">
                          <Link
                            href={`/dashboard/document/${row.document_id}/ap-processing`}
                            className="sk-action-link"
                          >
                            Open
                            <span className="sk-i sk-i-16" aria-hidden="true">chevron_right</span>
                          </Link>
                        </td>
                      </tr>
                    );
                  })
                : null}
            </tbody>
          </table>
        </div>

        {/* Pager — the canonical Pagination in the board's strip under the
            table: `‹ Previous  Page 1 of N  Next ›`. */}
        <div className="sk-wq-pager-row">
          <Pagination
            page={page + 1}
            pageCount={pageCount}
            onPrevious={() => setPage((p) => Math.max(0, p - 1))}
            onNext={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            busy={invoiceQuery.isFetching}
          />
        </div>
      </div>
      ) : null}

      {tab === "invoices" ? (
        <div className="sk-wq-export">
          <button type="button" className="sk-wq-export-link" onClick={exportCsv}>
            Export view
          </button>
        </div>
      ) : null}

      {tab === "exceptions" ? (
        <>
        {/* Filter row — board AP-02: four labelled fields. Severity, Type and
            Status are server-side queue filters; the contract takes no
            free-text search, so Search filters the page in hand (stated in the
            field hint, never a silent no-op). */}
        <div className="sk-wq-filters">
          <div className="sk-wq-field sk-field--search">
            <label className="v3-label" htmlFor="wq-exc-search">Search</label>
            <div className="sk-wq-control">
              <span className="sk-i sk-i-18" aria-hidden="true">search</span>
              <input
                id="wq-exc-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Supplier or reference"
                aria-label="Search exceptions on this page"
              />
            </div>
          </div>

          <div className="sk-wq-field">
            <label className="v3-label" htmlFor="wq-exc-severity">Severity</label>
            <div className="sk-wq-control">
              <span className="sk-i sk-i-18" aria-hidden="true">filter_alt</span>
              <select
                id="wq-exc-severity"
                value={exceptionSeverity}
                onChange={(e) => {
                  setExceptionSeverity(e.target.value);
                  setExceptionCursors([null]);
                }}
                aria-label="Filter by severity"
              >
                <option value="">All</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
            </div>
          </div>

          <div className="sk-wq-field">
            <label className="v3-label" htmlFor="wq-exc-type">Type</label>
            <div className="sk-wq-control">
              <span className="sk-i sk-i-18" aria-hidden="true">filter_alt</span>
              <select
                id="wq-exc-type"
                value={exceptionType}
                onChange={(e) => {
                  setExceptionType(e.target.value);
                  setExceptionCursors([null]);
                }}
                aria-label="Filter by exception type"
              >
                <option value="">All types</option>
                {exceptionTypes.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
              <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
            </div>
          </div>

          <div className="sk-wq-field">
            <label className="v3-label" htmlFor="wq-exc-status">Status</label>
            <div className="sk-wq-control">
              <span className="sk-i sk-i-18" aria-hidden="true">assignment_ind</span>
              <select
                id="wq-exc-status"
                value={exceptionStatus}
                onChange={(e) => {
                  setExceptionStatus(e.target.value);
                  setExceptionCursors([null]);
                }}
                aria-label="Filter by exception status"
              >
                <option value="">Any</option>
                <option value="open">Open</option>
                <option value="in_review">In review</option>
                <option value="escalated">Escalated</option>
              </select>
              <span className="sk-i sk-select-caret" aria-hidden="true">expand_more</span>
            </div>
          </div>
        </div>

        {/* Summary row — three contract-backed counts; a missing count renders
            the unavailable marker, never zero. */}
        <div className="v3-summary-grid sk-wq-summary">
          <SummaryCard
            label="Blocking"
            value={exceptionBlockingValue ?? undefined}
            unavailable={exceptionBlockingValue === null}
            tone="error"
            icon="warning"
            href="/dashboard/work-queue?view=exceptions"
          />
          <SummaryCard
            label="Needs evidence"
            value={exceptionNeedsEvidenceValue ?? undefined}
            unavailable={exceptionNeedsEvidenceValue === null}
            tone="warning"
            icon="document"
            href="/dashboard/work-queue?view=exceptions"
          />
          <SummaryCard
            label="Unresolved mutation"
            value={exceptionUnresolvedValue ?? undefined}
            unavailable={exceptionUnresolvedValue === null}
            tone="violet"
            icon="clock"
            href="/dashboard/work-queue?view=exceptions"
          />
        </div>

        <div className="sk-table-card sk-wq-table-card">
          <div className="sk-table-scroll">
            <table className="sk-table sk-table--exc">
              <colgroup>
                <col style={{ width: 220 }} />
                <col style={{ width: 360 }} />
                <col style={{ width: 260 }} />
                <col style={{ width: 160 }} />
                <col style={{ width: 140 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Exception</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Severity</th>
                  <th scope="col" className="sk-th-action" />
                </tr>
              </thead>
              <tbody>
                {exceptionListQuery.isLoading
                  ? Array.from({ length: 5 }).map((_, i) => (
                      <tr key={`sk-exc-${i}`}>
                        <td><div className="sk-skeleton" style={{ width: 90, height: 14 }} /></td>
                        <td><div className="sk-skeleton" style={{ width: `${54 + ((i * 7) % 28)}%`, height: 14 }} /></td>
                        <td><div className="sk-skeleton" style={{ width: `${46 + ((i * 5) % 24)}%`, height: 14 }} /></td>
                        <td><div className="sk-skeleton" style={{ width: 70, height: 14 }} /></td>
                        <td className="sk-wq-open"><div className="sk-skeleton" style={{ width: 56, height: 14, marginLeft: "auto" }} /></td>
                      </tr>
                    ))
                  : null}

                {exceptionListQuery.isError ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="sk-state">
                        <div className="sk-state-icon sk-state-icon--error"><span className="sk-i">cloud_off</span></div>
                        <div className="sk-state-title">Exceptions could not be loaded</div>
                        <div className="sk-state-body">
                          The exception queue did not respond. Your data is unchanged — retry when the connection recovers.
                        </div>
                        <button
                          type="button"
                          className="sk-btn sk-btn--primary"
                          style={{ marginTop: 8 }}
                          onClick={() => void exceptionListQuery.refetch()}
                        >
                          <span className="sk-i sk-i-16">refresh</span>
                          Retry
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!exceptionListQuery.isLoading && !exceptionListQuery.isError && exceptionRows.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="sk-state">
                        <div className="sk-state-icon"><span className="sk-i">rule</span></div>
                        <div className="sk-state-title">
                          {exceptionSeverity || exceptionType || exceptionStatus || search.trim()
                            ? "No exceptions match these filters"
                            : "No open exceptions"}
                        </div>
                        <div className="sk-state-body">
                          {exceptionSeverity || exceptionType || exceptionStatus || search.trim()
                            ? "Broaden the severity, type or status filter to see more cases."
                            : "Everything queued for review has been resolved."}
                        </div>
                        {exceptionSeverity || exceptionType || exceptionStatus || search.trim() ? (
                          <button
                            type="button"
                            className="sk-btn sk-btn--secondary"
                            style={{ marginTop: 8 }}
                            onClick={resetExceptionFilters}
                          >
                            <span className="sk-i sk-i-16">restart_alt</span>
                            Clear filters
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!exceptionListQuery.isLoading && !exceptionListQuery.isError
                  ? exceptionRows.map((exc) => {
                      const severe = exc.severity === "high" || exc.severity === "critical";
                      return (
                        <tr key={exc.id}>
                          <td>
                            <span className="sk-invoice-num">{exc.document?.document_number ?? exc.document_id.slice(0, 8)}</span>
                          </td>
                          <td>
                            <span className="sk-wq-supplier" style={{ textTransform: "capitalize" }}>
                              {exc.exception_type.replace(/_/g, " ")}
                            </span>
                          </td>
                          <td>
                            <span className="sk-wq-supplier">{exc.document?.vendor_name ?? "Unknown vendor"}</span>
                          </td>
                          <td>
                            <span className={`sk-badge sk-badge--${severe ? "error" : "warn"}`}>
                              {exc.severity ? exc.severity.charAt(0).toUpperCase() + exc.severity.slice(1) : "Medium"}
                            </span>
                          </td>
                          <td className="sk-wq-open">
                            <Link
                              href={workQueueExceptionHref(exc.id, exc.document_id, searchParams.toString())}
                              className="sk-action-link"
                            >
                              Review
                              <span className="sk-i sk-i-16" aria-hidden="true">chevron_right</span>
                            </Link>
                          </td>
                        </tr>
                      );
                    })
                  : null}
              </tbody>
            </table>
          </div>

          {/* Pager — the canonical Pagination over the queue's cursor trail. */}
          <div className="sk-wq-pager-row">
            <Pagination
              page={exceptionPage}
              pageCount={exceptionPageCount}
              onPrevious={exceptionPrev}
              onNext={exceptionNext}
              busy={exceptionListQuery.isFetching}
            />
          </div>
        </div>

        {/* Board AP-02 footer bar: the single contextual action. */}
        <div className="sk-wq-export">
          <button type="button" className="sk-wq-export-link" onClick={resetExceptionFilters}>
            Clear filters
          </button>
        </div>
        </>
      ) : null}

      {tab === "approvals" ? (
        <>
          <div className="sk-kpis">
            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Pending approval</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{approvals.length.toLocaleString()}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon">
                  <span className="sk-i">verified</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>Current workspace</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Overdue</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{overdueApprovals.toLocaleString()}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-error-bg)", color: "var(--sk-error-text)" }}>
                  <span className="sk-i">priority_high</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>Subset of pending</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Due today</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{dueTodayApprovals.toLocaleString()}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                  <span className="sk-i">today</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>Subset of pending</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Upcoming</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{upcomingApprovals.toLocaleString()}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon">
                  <span className="sk-i">event</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>Subset of pending</span>
              </div>
            </div>
          </div>

          <div className="sk-wq-row">
            <section className="sk-card sk-chart-card" aria-label="Pending approvals by due date">
              <div className="sk-chart-head">
                <div>
                  <div className="sk-chart-title">Pending approvals by due date</div>
                  <div className="sk-chart-legend">Pending decisions</div>
                </div>
              </div>
              <div className="sk-chart-body">
                {approvalsQuery.isLoading ? (
                  <div className="sk-skeleton" style={{ height: "100%" }} />
                ) : (
                  <div className="sk-buckets">
                    {approvalBuckets.map((b) => {
                      const max = Math.max(1, ...approvalBuckets.map((x) => x.count));
                      return (
                        <div className="sk-bucket" key={b.bucket}>
                          <span className="sk-bucket-count">{b.count}</span>
                          <span className="sk-bucket-bar" style={{ height: `${Math.round((b.count / max) * 100)}%` }} />
                          <span className="sk-bucket-label">{b.bucket}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <aside className="sk-next-card" aria-label="Next to review">
              <span className="sk-next-label">NEXT TO REVIEW</span>
              {activeApprovalRow ? (
                <>
                  <span className="sk-next-vendor">{activeApprovalRow.vendor_name}</span>
                  <span className="sk-next-ref">
                    {activeApprovalRow.document_number ?? activeApprovalRow.document_id} ·{" "}
                    {money(activeApprovalRow.total_amount ?? NaN, activeApprovalRow.currency ?? "")}
                  </span>
                  <span className="sk-next-badge">Awaiting approval</span>
                  <Link href={`/dashboard/document/${activeApprovalRow.document_id}/ap-processing`} className="sk-next-action">
                    Review approval
                    <span aria-hidden="true" className="sk-i sk-i-18">arrow_forward</span>
                  </Link>
                </>
              ) : (
                <span className="sk-next-empty">Nothing is waiting for review in this queue.</span>
              )}
            </aside>
          </div>

          <div className="sk-assign-banner">
            <span className="sk-assign-icon"><span className="sk-i sk-i-18">assignment_ind</span></span>
            <span className="sk-assign-text">
              <strong>{userName}</strong>
              <span className="sk-assign-sub">Assigned &amp; eligible groups</span>
            </span>
            <span className="sk-assign-meta">{approvals.length} tasks in scope</span>
          </div>

          <div className="sk-approval-controls">
            <div className="sk-seg-inline">
              <button type="button" className={`sk-seg-btn${approvalFilter === "all" ? " sk-seg-btn--active" : ""}`} onClick={() => setApprovalFilter("all")}>
                All Tasks
                <span className="sk-seg-count">{approvals.length}</span>
              </button>
              <button type="button" className={`sk-seg-btn${approvalFilter === "overdue" ? " sk-seg-btn--active" : ""}`} onClick={() => setApprovalFilter("overdue")}>
                Overdue Tasks
                <span className="sk-seg-count sk-seg-count--error">{overdueApprovals}</span>
              </button>
            </div>
            <div className="sk-control-divider" />
            {[
              { label: "Group:", value: "All eligible" },
              { label: "Amount:", value: "Any value" },
              { label: "Vendor:", value: "All vendors" },
            ].map((c) => (
              <button key={c.label} type="button" className="sk-control-pill">
                <span className="sk-control-key">{c.label}</span>
                <span className="sk-control-value">{c.value}</span>
                <span className="sk-i sk-i-18">arrow_drop_down</span>
              </button>
            ))}
            <span className="sk-control-spacer" />
            <span className="sk-control-hint">
              {shownApprovals.length} of {approvals.length} shown
            </span>
          </div>

          <div className="sk-approval-split">
            <div className="sk-table-card">
              <div className="sk-table-scroll">
                <table className="sk-table sk-table--approvals">
                  <colgroup>
                    <col style={{ width: 204 }} />
                    <col style={{ width: 115 }} />
                    <col style={{ width: 96 }} />
                    <col style={{ width: 115 }} />
                    <col style={{ width: 104 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Vendor &amp; invoice</th>
                      <th className="sk-th-right">Amount (gross)</th>
                      <th>Approval step</th>
                      <th>Due &amp; urgency</th>
                      <th className="sk-th-action">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {approvalsQuery.isLoading ? (
                      <tr><td colSpan={5}><div className="sk-skeleton" style={{ height: 40, margin: 12 }} /></td></tr>
                    ) : null}
                    {approvalsQuery.isError ? (
                      <tr><td colSpan={5}>
                        <div className="sk-state">
                          <div className="sk-state-icon sk-state-icon--error"><span className="sk-i">cloud_off</span></div>
                          <div className="sk-state-title">Approvals could not be loaded</div>
                          <button type="button" className="sk-btn sk-btn--primary" onClick={() => void approvalsQuery.refetch()}>
                            <span className="sk-i sk-i-16">refresh</span>Retry
                          </button>
                        </div>
                      </td></tr>
                    ) : null}
                    {!approvalsQuery.isLoading && !approvalsQuery.isError && shownApprovals.length === 0 ? (
                      <tr><td colSpan={5}>
                        <div className="sk-state">
                          <div className="sk-state-icon"><span className="sk-i">verified</span></div>
                          <div className="sk-state-title">Nothing awaiting your approval</div>
                          <div className="sk-state-body">Documents routed to you appear here with their step and due date.</div>
                        </div>
                      </td></tr>
                    ) : null}
                    {shownApprovals.map((ap, index) => (
                      <tr
                        key={`${ap.workflow_id}-${ap.step_id}`}
                        className={index === 0 ? "sk-row--selected" : undefined}
                        onClick={() => setActiveApproval(ap.step_id)}
                      >
                        <td>
                          <div className="sk-vendor-cell">
                            <span className="sk-vendor-mark">{initials(ap.vendor_name ?? "AP")}</span>
                            <span className="sk-vendor-text">
                              <span className="sk-vendor-name">{ap.vendor_name ?? "Unknown vendor"}</span>
                              <span className="sk-vendor-meta">{ap.document_number ?? ap.document_id}</span>
                            </span>
                          </div>
                        </td>
                        <td className="sk-amount">
                          <div className="sk-amount-orig">{money(ap.total_amount, ap.currency)}</div>
                          <div className="sk-amount-rep">{ap.currency}</div>
                        </td>
                        <td>
                          <div className="sk-vendor-text">
                            <span className="sk-vendor-name">Step {ap.step_number}</span>
                            <span className="sk-vendor-meta">{ap.step_name}</span>
                          </div>
                        </td>
                        <td>
                          <div className="sk-due-cell">
                            <span className="sk-due-date">{dateLabel(ap.due_date)}</span>
                            {ap.is_urgent ? (
                              <span className="sk-due-overdue"><span className="sk-i sk-i-14">warning</span>Urgent</span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <div className="sk-row-actions">
                            <Link
                              href={workQueueApprovalHref(ap.step_id, ap.document_id, searchParams.toString())}
                              className="sk-action-link"
                            >
                              Decide
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="sk-table-foot">
                <div className="sk-foot-left">
                  <span>
                    Showing <strong style={{ color: "var(--sk-on-surface)" }}>{compact(shownApprovals.length)}</strong> of{" "}
                    <strong style={{ color: "var(--sk-on-surface)" }}>{compact(approvals.length)}</strong> approval steps
                  </span>
                </div>
                <div className="sk-pager">
                  <button type="button" disabled aria-label="Previous page"><span className="sk-i sk-i-18">chevron_left</span></button>
                  <button type="button" className="sk-pager-current">1</button>
                  <button type="button" disabled aria-label="Next page"><span className="sk-i sk-i-18">chevron_right</span></button>
                </div>
              </div>
            </div>

            <aside className="sk-approval-detail">
              {activeApprovalRow ? (
                <>
                  <div className="sk-detail-head">
                    <span className="sk-kpi-label">Action required</span>
                    <div className="sk-detail-title">{activeApprovalRow.document_number ?? activeApprovalRow.document_id}</div>
                    <div className="sk-detail-vendor">{activeApprovalRow.vendor_name ?? "Unknown vendor"}</div>
                    <div className="sk-detail-amount">{money(activeApprovalRow.total_amount, activeApprovalRow.currency)}</div>
                  </div>
                  <div className="sk-detail-block">
                    <span className="sk-kpi-label">Current stage</span>
                    <div className="sk-detail-stage">Step {activeApprovalRow.step_number}: {activeApprovalRow.step_name}</div>
                  </div>
                  <dl className="sk-detail-list">
                    <div className="sk-drawer-row"><dt>Due</dt><dd>{dateLabel(activeApprovalRow.due_date)}</dd></div>
                    <div className="sk-drawer-row"><dt>Urgency</dt><dd>{activeApprovalRow.is_urgent ? "Urgent" : "Standard"}</dd></div>
                    <div className="sk-drawer-row"><dt>Risk</dt><dd>{activeApprovalRow.risk_level ?? "—"}</dd></div>
                    <div className="sk-drawer-row"><dt>Health score</dt><dd>{activeApprovalRow.health_score ?? "—"}</dd></div>
                  </dl>
                  <div className="sk-detail-actions">
                    <Link href={`/dashboard/document/${activeApprovalRow.document_id}/ap-processing`} className="sk-btn sk-btn--primary" style={{ flex: 1, justifyContent: "center" }}>
                      Open document
                    </Link>
                  </div>
                </>
              ) : (
                <div className="sk-state">
                  <div className="sk-state-icon"><span className="sk-i">verified</span></div>
                  <div className="sk-state-title">Select an approval</div>
                </div>
              )}
            </aside>
          </div>

          <div className="sk-approval-stats">
            <div className="sk-stat">
              <span className="sk-stat-icon"><span className="sk-i">pending_actions</span></span>
              <div>
                <span className="sk-kpi-label">Pending approval value</span>
                <div className="sk-stat-value">{approvalsTotal ? money(approvalsTotal.amount, approvalsTotal.currency) : "—"}</div>
              </div>
            </div>
            <div className="sk-stat">
              <span className="sk-stat-icon sk-stat-icon--error"><span className="sk-i">alarm_on</span></span>
              <div>
                <span className="sk-kpi-label">Overdue approvals</span>
                <div className="sk-stat-value">{overdueApprovals} <span className="sk-stat-unit">tasks</span></div>
              </div>
            </div>
            <div className="sk-stat">
              <span className="sk-stat-icon"><span className="sk-i">speed</span></span>
              <div>
                <span className="sk-kpi-label">Oldest pending since</span>
                <div className="sk-stat-value">{oldestInitiated ? dateLabel(oldestInitiated) : "—"}</div>
              </div>
            </div>
            <div className="sk-stat">
              <span className="sk-stat-icon"><span className="sk-i">verified_user</span></span>
              <div>
                <span className="sk-kpi-label">Steps in this queue</span>
                <div className="sk-stat-value">{approvals.length}</div>
              </div>
            </div>
          </div>
        </>
      ) : null}
      </div>

      {/* ── mobile card list ─────────────────────────────────────
          Frame: "Mobile Work Queue — Invoices" (b82bcae9…) — the variant whose
          cards carry the secondary AP-stage badge. Measured geometry: 60px bar,
          44px head with a primary-container action, 54px segmented tabs, 44px
          white search field with a 1px border-strong outline, 123px cards
          (16px padding, 6px and 12px/10px row rhythm). */}
      <div className="sk-mobile-only">
        {/* Approved MOBILE composition (AP-01 panel): title + subtitle, the
            three-tab segment, a 2×2 labelled filter arrangement and the three
            summary cards in the approved two-column grid. */}
        <div className="sk-mobile-head">
          <div style={{ minWidth: 0 }}>
            <h1 className="sk-headline-md">Work Queue · {tab === "exceptions" ? "Exceptions" : tab === "approvals" ? "Approvals" : "Invoices"}</h1>
            <p className="sk-page-sub">
              {tab === "exceptions"
                ? "Resolve what the pipeline could not settle on its own."
                : tab === "approvals"
                  ? "Review documents waiting for your decision."
                  : "Review invoices and track their approval progress."}
            </p>
          </div>
        </div>

        <div className="sk-segment" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "invoices"} className={`sk-segment-btn${tab === "invoices" ? " sk-segment-btn--active" : ""}`} onClick={() => setTab("invoices")}>
            Invoices
          </button>
          <button type="button" role="tab" aria-selected={tab === "exceptions"} className={`sk-segment-btn${tab === "exceptions" ? " sk-segment-btn--active" : ""}`} onClick={() => setTab("exceptions")}>
            Exceptions
          </button>
          <button type="button" role="tab" aria-selected={tab === "approvals"} className={`sk-segment-btn${tab === "approvals" ? " sk-segment-btn--active" : ""}`} onClick={() => setTab("approvals")}>
            Approvals
          </button>
        </div>

        {tab === "approvals" ? null : (
          <div className="v3-filter-row v3-filter-row--pair" role="group" aria-label="Invoice filters">
            <div className="v3-filter">
              <label className="v3-filter-label" htmlFor="wq-m-search">Search</label>
              <div className="v3-control">
                <span className="v3-control-tile" aria-hidden="true"><V3Icon name="search" size="sm" /></span>
                <input
                  id="wq-m-search"
                  className="v3-control-input"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  placeholder="Invoice no., supplier"
                  type="search"
                />
              </div>
            </div>
            <div className="v3-filter">
              <label className="v3-filter-label" htmlFor="wq-m-status">Status</label>
              <div className="v3-control">
                <span className="v3-control-tile" aria-hidden="true"><V3Icon name="filter" size="sm" /></span>
                <select
                  id="wq-m-status"
                  className="v3-control-select"
                  value={status}
                  onChange={(e) => { setStatus(e.target.value as "" | InvoiceStatusFilter); setPage(0); }}
                >
                  {STATUS_OPTIONS.map((o) => (
                    <option key={o.value || "all"} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
              </div>
            </div>
            <div className="v3-filter">
              <label className="v3-filter-label" htmlFor="wq-m-assignee">Assignee</label>
              <div className="v3-control">
                <span className="v3-control-tile" aria-hidden="true"><V3Icon name="filter" size="sm" /></span>
                <select id="wq-m-assignee" className="v3-control-select" value={vendorId} onChange={(e) => { setVendorId(e.target.value); setPage(0); }}>
                  <option value="">Me</option>
                  {vendorOptions.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </select>
                <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
              </div>
            </div>
            <div className="v3-filter">
              <label className="v3-filter-label" htmlFor="wq-m-period">Date / currency</label>
              <div className="v3-control">
                <span className="v3-control-tile" aria-hidden="true"><V3Icon name="calendar" size="sm" /></span>
                {/*
                  Board AP-01 mobile prints `All · GBP` here. The queue summary is
                  reported in the workspace reporting currency and the contract
                  carries no alternative window, so the field states that currency
                  and never invents one it cannot read. An AP-stage filter is a
                  different filter: it stays in the filter drawer under its own name.
                */}
                <select id="wq-m-period" className="v3-control-select" defaultValue="" aria-label="Filter by date and currency">
                  <option value="">{summary ? `All · ${summary.currency}` : "All"}</option>
                </select>
                <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
              </div>
            </div>
          </div>
        )}

        {tab === "approvals" ? (
          <div className="sk-segment sk-segment--secondary" role="tablist" aria-label="Approval scope">
            <button
              type="button"
              role="tab"
              aria-selected={approvalFilter === "all"}
              className={`sk-segment-btn${approvalFilter === "all" ? " sk-segment-btn--active" : ""}`}
              onClick={() => setApprovalFilter("all")}
            >
              Pending
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={approvalFilter === "overdue"}
              className={`sk-segment-btn${approvalFilter === "overdue" ? " sk-segment-btn--active" : ""}`}
              onClick={() => setApprovalFilter("overdue")}
            >
              Overdue
            </button>
          </div>
        ) : null}

        <div className="v3-summary-grid">
          <SummaryCard
            label="Review required"
            value={reviewRequiredValue ?? undefined}
            unavailable={reviewRequiredValue === null}
            tone="info"
            icon="document"
            href="/dashboard/work-queue"
          />
          <SummaryCard
            label="Exceptions"
            value={exceptionsValue ?? undefined}
            unavailable={exceptionsValue === null}
            tone="error"
            icon="warning"
            href="/dashboard/ap/exceptions"
          />
          <SummaryCard
            label="Awaiting approval"
            value={awaitingApprovalValue ?? undefined}
            unavailable={awaitingApprovalValue === null}
            tone="warning"
            icon="clock"
            href="/dashboard/approvals"
          />
        </div>

        <MobileActionBar primary={{ label: "Upload invoice", href: "/dashboard/upload" }} />

        <div className="sk-mobile-list">
          {tab === "invoices" ? (
            <>
              {invoiceQuery.isLoading ? (
                <div className="sk-mobile-card">
                  <div className="sk-skeleton" style={{ width: "60%", height: 14 }} />
                  <div className="sk-skeleton" style={{ width: "40%", height: 12, marginTop: 10 }} />
                </div>
              ) : null}

              {invoiceQuery.isError ? (
                <div className="sk-state">
                  <div className="sk-state-icon sk-state-icon--error">
                    <span className="sk-i">cloud_off</span>
                  </div>
                  <div className="sk-state-title">Could not load</div>
                  <button type="button" className="sk-btn sk-btn--primary" onClick={() => void invoiceQuery.refetch()}>
                    <span className="sk-i sk-i-16">refresh</span>
                    Retry
                  </button>
                </div>
              ) : null}

              {!invoiceQuery.isLoading && !invoiceQuery.isError && rows.length === 0 ? (
                <div className="sk-state">
                  <div className="sk-state-icon">
                    <span className="sk-i">inbox</span>
                  </div>
                  <div className="sk-state-title">Nothing in the queue</div>
                  <div className="sk-state-body">New documents appear here as soon as they are received.</div>
                </div>
              ) : null}

              {rows.map((row) => {
                const badge = statusBadge(row);
                return (
                  <Link key={row.id} href={`/dashboard/document/${row.document_id}/ap-processing`} className="sk-mobile-card">
                    <div className="sk-mobile-card-top">
                      <span className="sk-mobile-vendor">{row.vendor_name}</span>
                      <span className="sk-mobile-amount">{moneyWithCode(row.amount, row.currency)}</span>
                    </div>
                    <div className="sk-mobile-card-meta">
                      <span>{row.invoice_number ?? row.document_id.slice(0, 8)}</span>
                      <span>Due {dateLabel(row.due_date)}</span>
                    </div>
                    <div className="sk-mobile-card-foot">
                      <div className="sk-mobile-badges">
                        <span className={`sk-mobile-badge sk-mobile-badge--${badge.tone}`}>
                          <span className="sk-i sk-i-14">{badge.icon}</span>
                          {badge.label}
                        </span>
                        {row.ap_status ? (
                          <span className="sk-mobile-badge sk-mobile-badge--stage">{stageLabel(row.ap_status)}</span>
                        ) : null}
                      </div>
                      <span className="sk-i sk-i-chev">chevron_right</span>
                    </div>
                  </Link>
                );
              })}
            </>
          ) : null}

          {tab === "exceptions" ? (
            <>
              {exceptionQuery.isLoading ? <div className="sk-skeleton" style={{ height: 96 }} /> : null}
              {exceptionQuery.isError ? (
                <div className="sk-state">
                  <div className="sk-state-icon sk-state-icon--error">
                    <span className="sk-i">cloud_off</span>
                  </div>
                  <div className="sk-state-title">Exceptions could not be loaded</div>
                  <button type="button" className="sk-btn sk-btn--primary" onClick={() => void exceptionQuery.refetch()}>
                    <span className="sk-i sk-i-16">refresh</span>
                    Retry
                  </button>
                </div>
              ) : null}
              {!exceptionQuery.isLoading && !exceptionQuery.isError && exceptionRows.length === 0 ? (
                <div className="sk-state">
                  <div className="sk-state-icon">
                    <span className="sk-i">rule</span>
                  </div>
                  <div className="sk-state-title">No open exceptions</div>
                  <div className="sk-state-body">Everything queued for review has been resolved.</div>
                </div>
              ) : null}
              {exceptionRows.map((exc) => (
                <Link
                  key={exc.id}
                  href={workQueueExceptionHref(exc.id, exc.document_id, searchParams.toString())}
                  className="sk-mobile-card sk-mcard--exc"
                >
                  <div className="sk-exc-card-top">
                    <span className={`sk-mobile-badge sk-mobile-badge--${exc.severity === "critical" ? "error" : exc.severity === "high" ? "warn" : "neutral"}`}>
                      <span className="sk-i sk-i-14">warning</span>
                      {exc.status.replace(/_/g, " ").toUpperCase()}
                    </span>
                    <span className="sk-exc-code">{exc.id.slice(0, 12).toUpperCase()}</span>
                    <span className="sk-i sk-i-chev">chevron_right</span>
                  </div>
                  <div className="sk-exc-title">{exc.title ?? exc.message ?? exc.exception_type.replace(/_/g, " ")}</div>
                  <div className="sk-exc-meta">
                    {exc.document?.document_number ?? "—"} · {exc.document?.vendor_name ?? "Unknown vendor"}
                  </div>
                </Link>
              ))}
            </>
          ) : null}

          {tab === "approvals" ? (
            <>
              {approvalsQuery.isLoading ? <div className="sk-skeleton" style={{ height: 96 }} /> : null}
              {approvalsQuery.isError ? (
                <div className="sk-state">
                  <div className="sk-state-icon sk-state-icon--error">
                    <span className="sk-i">cloud_off</span>
                  </div>
                  <div className="sk-state-title">Approvals could not be loaded</div>
                  <button type="button" className="sk-btn sk-btn--primary" onClick={() => void approvalsQuery.refetch()}>
                    <span className="sk-i sk-i-16">refresh</span>
                    Retry
                  </button>
                </div>
              ) : null}
              {!approvalsQuery.isLoading && !approvalsQuery.isError && shownApprovals.length === 0 ? (
                <div className="sk-state">
                  <div className="sk-state-icon">
                    <span className="sk-i">verified</span>
                  </div>
                  <div className="sk-state-title">Nothing awaiting your approval</div>
                  <div className="sk-state-body">Documents routed to you appear here with their step and due date.</div>
                </div>
              ) : null}
              {shownApprovals.map((ap) => (
                <Link
                  key={`${ap.workflow_id}-${ap.step_id}`}
                  href={workQueueApprovalHref(ap.step_id, ap.document_id, searchParams.toString())}
                  className="sk-mobile-card sk-mcard--appr"
                >
                  <div className="sk-appr-head">
                    <div className="sk-appr-who">
                      <span className="sk-mobile-vendor">{ap.vendor_name ?? "Unknown vendor"}</span>
                      <span className="sk-appr-sub">
                        {ap.document_number ?? ap.document_id} · {ap.document_type}
                      </span>
                    </div>
                    <span className="sk-mobile-amount">{moneyWithCode(ap.total_amount, ap.currency)}</span>
                  </div>
                  <div className="sk-appr-step">
                    <span className="sk-appr-step-name">{ap.step_name} (Step {ap.step_number})</span>
                    <span className="sk-appr-step-meta">
                      Due {dateLabel(ap.due_date)} · Initiated {dateLabel(ap.initiated_at)}
                    </span>
                  </div>
                  <div className="sk-appr-foot">
                    <span className={`sk-mobile-badge sk-mobile-badge--${ap.is_urgent ? "error" : "warn"}`}>
                      {ap.is_urgent ? "OVERDUE" : "PENDING"}
                    </span>
                    <span className="sk-appr-actions">
                      <span className="sk-action-link sk-action-link--quiet">Claim approval</span>
                      <span className="sk-i sk-i-chev">chevron_right</span>
                    </span>
                  </div>
                </Link>
              ))}
            </>
          ) : null}
        </div>
      </div>

      {sheetOpen ? (
        <>
          <div className="sk-scrim" onClick={() => setSheetOpen(false)} />
          <aside className="sk-drawer sk-sheet" role="dialog" aria-label="Filter invoices">
            <div className="sk-drawer-head">
              <div>
                <div className="sk-title-md">Filters</div>
                <div className="sk-body-sm" style={{ color: "var(--sk-text-secondary)" }}>
                  {compact(total)} invoices in scope
                </div>
              </div>
              <button type="button" className="sk-more" onClick={() => setSheetOpen(false)} aria-label="Close filters">
                <span className="sk-i sk-i-18">close</span>
              </button>
            </div>
            <div className="sk-drawer-body">
              <div className="sk-field sk-field--select" style={{ gridColumn: "auto" }}>
                <select value={vendorId} onChange={(e) => { setVendorId(e.target.value); setPage(0); }} aria-label="Filter by vendor">
                  <option value="">Vendor: All</option>
                  {vendorOptions.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </select>
                <span className="sk-i sk-select-caret">expand_more</span>
              </div>
              <div className="sk-field sk-field--select" style={{ gridColumn: "auto" }}>
                <select value={status} onChange={(e) => { setStatus(e.target.value as "" | InvoiceStatusFilter); setPage(0); }} aria-label="Filter by status">
                  {STATUS_OPTIONS.map((o) => (
                    <option key={o.value || "all"} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <span className="sk-i sk-select-caret">expand_more</span>
              </div>
              <div className="sk-field sk-field--select" style={{ gridColumn: "auto" }}>
                <select value={apStage} onChange={(e) => { setApStage(e.target.value as "" | APWorkflowStage); setPage(0); }} aria-label="Filter by AP stage">
                  {STAGE_OPTIONS.map((o) => (
                    <option key={o.value || "all"} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <span className="sk-i sk-select-caret">expand_more</span>
              </div>
              <div className="sk-field sk-field--select" style={{ gridColumn: "auto" }}>
                <select value={priority} onChange={(e) => { setPriority(e.target.value as "" | "low" | "medium" | "high" | "urgent"); setPage(0); }} aria-label="Filter by priority">
                  {PRIORITY_OPTIONS.map((o) => (
                    <option key={o.value || "all"} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <span className="sk-i sk-select-caret">expand_more</span>
              </div>
            </div>
            <div className="sk-drawer-foot">
              <button type="button" className="sk-btn sk-btn--secondary" style={{ flex: 1, justifyContent: "center" }} onClick={resetAll}>
                <span className="sk-i sk-i-16">restart_alt</span>
                Reset
              </button>
              <button type="button" className="sk-btn sk-btn--primary" style={{ flex: 1, justifyContent: "center" }} onClick={() => setSheetOpen(false)}>
                Apply
              </button>
            </div>
          </aside>
        </>
      ) : null}
    </div>
  );
}
