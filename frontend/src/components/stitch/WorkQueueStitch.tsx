"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { workQueueApprovalHref, workQueueExceptionHref } from "@/lib/workQueueNavigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";
import {
  useAPInvoices,
  useAPSummary,
  useAPExceptionQueue,
  useAPActionAccess,
  useVendorsList,
} from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useUrlQueryWriter } from "@/lib/useUrlQueryWriter";
import { bucketApprovalsByDue, localToday } from "@/lib/approvalDueBuckets";
import { useAppStore } from "@/store/useAppStore";
import type { APInvoiceRow, APWorkflowStage, InvoiceStatusFilter } from "@/api/ap";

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

const STATUS_OPTIONS: { value: "" | InvoiceStatusFilter; label: string }[] = [
  { value: "", label: "Status: All" },
  { value: "awaiting_approval", label: "Awaiting Approval" },
  { value: "overdue", label: "Overdue" },
  { value: "match_exception", label: "Match Exception" },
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
  exceptions: "Resolve the exceptions that are holding invoices back.",
  approvals: "Approve or return invoices that are waiting for a decision.",
};

const PAGE_SIZES = [50, 100, 250];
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

// Chart axis ticks use the compact form the design draws ($0k … $900k).
const compactMoney = (value: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return `${currency} ${Math.round(value / 1000)}k`;
  }
};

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

const daysOverdue = (iso: string | null) => {
  if (!iso) return null;
  const due = new Date(iso).getTime();
  if (Number.isNaN(due)) return null;
  const diff = Math.floor((Date.now() - due) / 86_400_000);
  return diff > 0 ? diff : null;
};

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

const stageDot = (stage?: APWorkflowStage | null) => {
  switch (stage) {
    case "payment_ready":
    case "paid":
    case "reconciled":
      return "var(--sk-success-text)";
    case "match_exception":
    case "coding_exception":
    case "rejected":
      return "var(--sk-error-text)";
    case "awaiting_approval":
    case "syncing_to_erp":
      return "var(--sk-warning-text)";
    case "validating":
    case "matching":
    case "coding":
      return "var(--sk-primary-container)";
    default:
      return "var(--sk-secondary-container)";
  }
};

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
  const [limit, setLimit] = useState(50);
  const [sortBy, setSortBy] = useState<"issue_date" | "due_date" | "amount">("issue_date");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawerRow, setDrawerRow] = useState<APInvoiceRow | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [approvalFilter, setApprovalFilter] = useState<"all" | "overdue">("all");
  const [exceptionSeverity, setExceptionSeverity] = useState("");
  const [exceptionStatus, setExceptionStatus] = useState("");
  const [exceptionFilterOpen, setExceptionFilterOpen] = useState(false);
  const [activeApproval, setActiveApproval] = useState<string | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>({
    issue: true,
    due: true,
    status: true,
    stage: true,
    priority: true,
  });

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
  const exceptionListQuery = useAPExceptionQueue({ limit: EXCEPTIONS_PAGE_SIZE }, tab === "exceptions");
  const approvalsQuery = usePendingApprovals(true);
  const accessQuery = useAPActionAccess(false);

  // The overdue count is the authoritative total of the overdue-filtered queue,
  // not a count of whichever rows the current page happens to hold.
  const overdueCountQuery = useAPInvoices({ limit: 1, status: "overdue" });
  const overdueCount = overdueCountQuery.data?.total;

  const summary = summaryQuery.data;
  // `payables_by_month` is the authoritative per-month **billed** and **paid**
  // total of invoices dated in that month (APDashboardService builds it from
  // document_date). It is a monthly movement, not a historical outstanding
  // balance — the endpoint's `open` accumulator is not returned — so the chart
  // plots exactly those two series and never invents a balance line.
  const payablesSeries = (summary?.payables_by_month ?? []).map((m) => ({
    month: m.month,
    billed: m.billed ?? 0,
    paid: m.paid ?? 0,
  }));
  const rows = useMemo(() => invoiceQuery.data?.items ?? [], [invoiceQuery.data]);
  const total = invoiceQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const approvals = approvalsQuery.data ?? [];
  const exceptionRowsAll = exceptionListQuery.data?.items ?? [];
  const exceptionRows = exceptionRowsAll
    .filter((e) => (exceptionSeverity ? (e.severity ?? "").toLowerCase() === exceptionSeverity : true))
    .filter((e) => (exceptionStatus ? (e.status ?? "").toLowerCase() === exceptionStatus : true));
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
  const approvalsValue = approvals.reduce((sum, a) => sum + (a.total_amount ?? 0), 0);
  const approvalCurrency = approvals[0]?.currency ?? summary?.currency ?? "GBP";
  // The contract exposes when each step was initiated, not a turnaround metric,
  // so the card reports the oldest pending request rather than inventing hours.
  const oldestInitiated = approvals.reduce<string | null>((oldest, a) => {
    if (!a.initiated_at) return oldest;
    if (!oldest) return a.initiated_at;
    return new Date(a.initiated_at) < new Date(oldest) ? a.initiated_at : oldest;
  }, null);
  const activeApprovalRow = approvals.find((a) => a.step_id === activeApproval) ?? shownApprovals[0] ?? null;
  const exceptionTotal = exceptionQuery.data?.page.total ?? exceptionQuery.data?.items.length ?? 0;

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

  const toggleRow = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allOnPageSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) rows.forEach((r) => next.delete(r.id));
      else rows.forEach((r) => next.add(r.id));
      return next;
    });
  };

  const sort = (field: "issue_date" | "due_date" | "amount") => {
    if (sortBy === field) setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
    else {
      setSortBy(field);
      setSortOrder("desc");
    }
    setPage(0);
  };

  // Fail closed: while the permission check is loading or has failed, approvals
  // are not offered. Only an explicit, loaded `canApprove` unlocks them.
  const permissionsKnown = !accessQuery.isLoading && !accessQuery.isError;
  const restricted = !permissionsKnown || !accessQuery.canApprove;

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
            <span className="sk-i sk-i-18">receipt_long</span>
            Invoices
            <span className="sk-tab-count">{(summary?.total_invoices ?? total).toLocaleString()}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "exceptions"}
            className={`sk-tab${tab === "exceptions" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("exceptions")}
          >
            <span className="sk-i sk-i-18">rule</span>
            Exceptions
            <span className="sk-tab-count sk-tab-count--warning">{exceptionTotal.toLocaleString()}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "approvals"}
            className={`sk-tab${tab === "approvals" ? " sk-tab--active" : ""}`}
            onClick={() => setTab("approvals")}
          >
            <span className="sk-i sk-i-18">verified</span>
            Approvals
            <span className="sk-tab-count">{approvals.length.toLocaleString()}</span>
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
      <div className="sk-kpis">
        <div className="sk-card">
          <div className="sk-kpi-top">
            <div>
              <span className="sk-kpi-label">Open invoices</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{summary ? compact(summary.open_invoices) : "—"}</span>
              </div>
            </div>
            <div className="sk-kpi-icon">
              <span className="sk-i">receipt_long</span>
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
                <span className="sk-amount-lg">{overdueCount === undefined ? "—" : compact(overdueCount)}</span>
              </div>
            </div>
            <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
              <span className="sk-i">warning</span>
            </div>
          </div>
          <div className="sk-kpi-foot">
            <span>Part of open invoices</span>
          </div>
        </div>

        <div className="sk-card">
          <div className="sk-kpi-top">
            <div>
              <span className="sk-kpi-label">Open payables</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{summary ? money(summary.open_amount, summary.currency) : "—"}</span>
              </div>
            </div>
            <div className="sk-kpi-icon">
              <span className="sk-i">account_balance_wallet</span>
            </div>
          </div>
          <div className="sk-kpi-foot">
            <span>{summary ? `${summary.currency} only` : "—"}</span>
          </div>
        </div>

        <div className="sk-card">
          <div className="sk-kpi-top">
            <div>
              <span className="sk-kpi-label">Overdue balance</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{summary ? money(summary.overdue_amount, summary.currency) : "—"}</span>
              </div>
            </div>
            <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
              <span className="sk-i">timeline</span>
            </div>
          </div>
          <div className="sk-kpi-foot">
            <span>{summary ? `${summary.currency} only` : "—"}</span>
          </div>
        </div>
      </div>

      <div className="sk-wq-row">
        <section
          className="sk-card sk-chart-card"
          aria-label={`Payables by month — billed and paid${summary ? `, ${summary.currency}` : ""}`}
        >
          <div className="sk-chart-head">
            <div>
              <div className="sk-chart-title">Payables by month</div>
              <div className="sk-chart-legend">
                <span className="sk-chart-dot sk-chart-dot--billed" aria-hidden="true" />
                Billed
                <span className="sk-chart-dot sk-chart-dot--paid" aria-hidden="true" />
                Paid{summary ? ` · ${summary.currency}` : ""}
              </div>
            </div>
            <span className="sk-chart-period">Monthly</span>
          </div>
          <div className="sk-chart-body">
            {summaryQuery.isLoading ? (
              <div className="sk-skeleton" style={{ height: "100%" }} />
            ) : summaryQuery.isError ? (
              <div className="sk-chart-empty">Payables history could not be loaded.</div>
            ) : payablesSeries.length === 0 ? (
              <div className="sk-chart-empty">
                No payables history yet. Monthly billed and paid totals appear once invoices are dated in a period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={payablesSeries} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="skPayablesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--sk-accent)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--sk-accent)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#e6ecf7" />
                  <XAxis dataKey="month" tick={{ fontSize: 8, fill: "#546484" }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 8, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    width={52}
                    tickFormatter={(v: number) => compactMoney(v, summary?.currency ?? "USD")}
                  />
                  <Area
                    type="monotone"
                    dataKey="billed"
                    name="Billed"
                    stroke="var(--sk-accent)"
                    strokeWidth={2}
                    fill="url(#skPayablesFill)"
                    dot={{ r: 2.5, fill: "var(--sk-accent)" }}
                  />
                  <Area
                    type="monotone"
                    dataKey="paid"
                    name="Paid"
                    stroke="var(--sk-success-text)"
                    strokeWidth={2}
                    fill="none"
                    dot={{ r: 2.5, fill: "var(--sk-success-text)" }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <aside className="sk-next-card" aria-label="Next to review">
          <span className="sk-next-label">NEXT TO REVIEW</span>
          {rows[0] ? (
            <>
              <span className="sk-next-vendor">{rows[0].vendor_name}</span>
              <span className="sk-next-ref">
                {rows[0].invoice_number ?? rows[0].document_id} · {money(rows[0].amount, rows[0].currency)}
              </span>
              <span className="sk-next-badge">{statusBadge(rows[0]).label}</span>
              <Link href={`/dashboard/document/${rows[0].document_id}/ap-processing`} className="sk-next-action">
                Review invoice
                <span aria-hidden="true" className="sk-i sk-i-18">arrow_forward</span>
              </Link>
            </>
          ) : (
            <span className="sk-next-empty">Nothing is waiting for review in this queue.</span>
          )}
        </aside>
      </div>
      </>

      ) : null}

      {tab === "invoices" ? (
      <div className="sk-panel">
        <div className="sk-worklist-head">
          <span className="sk-worklist-title">Work list</span>
        </div>
        <div className="sk-filters">
          <div className="sk-field sk-field--search">
            <span className="sk-i">search</span>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search vendor, invoice #, PO…"
              aria-label="Search invoices"
            />
          </div>
          <div className="sk-field sk-field--select">
            <select value={vendorId} onChange={(e) => { setVendorId(e.target.value); setPage(0); }} aria-label="Filter by vendor">
              <option value="">Vendor: All</option>
              {vendorOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            <span className="sk-i sk-select-caret">expand_more</span>
          </div>
          <div className="sk-field sk-field--select">
            <select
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
            <span className="sk-i sk-select-caret">expand_more</span>
          </div>
          <div className="sk-field sk-field--select">
            <select
              value={apStage}
              onChange={(e) => {
                setApStage(e.target.value as "" | APWorkflowStage);
                setPage(0);
              }}
              aria-label="Filter by AP stage"
            >
              {STAGE_OPTIONS.map((o) => (
                <option key={o.value || "all"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="sk-i sk-select-caret">expand_more</span>
          </div>
          <div className="sk-field sk-field--pair">
            <div style={{ position: "relative", flex: 1, display: "flex", alignItems: "center" }}>
              <select
                value={priority}
                onChange={(e) => {
                  setPriority(e.target.value as "" | "low" | "medium" | "high" | "urgent");
                  setPage(0);
                }}
                aria-label="Filter by priority"
                style={{
                  width: "100%",
                  height: 44,
                  padding: "0 32px 0 12px",
                  appearance: "none",
                  background: "var(--sk-surface-container-low)",
                  border: "1px solid transparent",
                  borderRadius: "var(--sk-r-lg)",
                  fontFamily: "inherit",
                  fontSize: 14,
                  color: "var(--sk-on-surface)",
                  cursor: "pointer",
                }}
              >
                {PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value || "all"} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <span className="sk-i sk-select-caret" style={{ right: 8 }}>expand_more</span>
            </div>
            <div style={{ position: "relative" }}>
              <button
                type="button"
                className="sk-filter-btn"
                aria-label="Choose columns"
                aria-expanded={columnsOpen}
                onClick={() => setColumnsOpen((v) => !v)}
              >
                <span className="sk-i">view_column</span>
              </button>
              {columnsOpen ? (
                <div className="sk-menu" role="menu">
                  {[
                    ["issue", "Issue date"],
                    ["due", "Due date"],
                    ["status", "Computed status"],
                    ["stage", "AP stage"],
                    ["priority", "Priority"],
                  ].map(([key, label]) => (
                    <label className="sk-menu-item" key={key}>
                      <input
                        type="checkbox"
                        className="sk-check"
                        checked={visibleColumns[key] !== false}
                        onChange={(e) => setVisibleColumns((prev) => ({ ...prev, [key]: e.target.checked }))}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="sk-chips">
          <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
            Active filters:
          </span>
          <span className="sk-chip" title="Amounts are converted into this reporting currency">
            <span className="sk-i sk-i-14" style={{ color: "var(--sk-text-secondary)" }}>payments</span>
            Currency: {summary?.currency ?? "workspace default"}
          </span>
          {activeFilters.length === 0 ? null : (
            activeFilters.map((f) => (
              <span className="sk-chip" key={f.key}>
                {f.label}
                <button type="button" className="sk-chip-x" onClick={f.clear} aria-label={`Clear ${f.label}`}>
                  <span className="sk-i">close</span>
                </button>
              </span>
            ))
          )}
          {activeFilters.length > 0 ? (
            <button type="button" className="sk-reset" onClick={resetAll}>
              <span className="sk-i sk-i-16">restart_alt</span>
              Reset all
            </button>
          ) : null}
          <span className="sk-result-count">
            Showing <strong>{compact(rows.length)}</strong> of <strong>{compact(total)}</strong> records
          </span>
        </div>
      </div>
      ) : null}

      {tab === "invoices" ? (
      <div className="sk-table-card">
        {selected.size > 0 ? (
          <div className="sk-bulk">
            <span className="sk-bulk-text">{selected.size} selected</span>
            <div className="sk-bulk-actions">
              <button type="button" className="sk-btn sk-btn--secondary" style={{ height: 32 }} onClick={() => setSelected(new Set())}>
                Clear selection
              </button>
              <button type="button" className="sk-btn sk-btn--primary" style={{ height: 32 }} disabled={restricted} title={restricted ? "Approval authority not confirmed" : undefined}>
                <span className="sk-i sk-i-16">done_all</span>
                Submit for approval
              </button>
            </div>
          </div>
        ) : null}

        <div className="sk-table-scroll">
          <table
            className="sk-table"
            data-hide-issue={visibleColumns.issue === false ? "1" : undefined}
            data-hide-due={visibleColumns.due === false ? "1" : undefined}
            data-hide-status={visibleColumns.status === false ? "1" : undefined}
            data-hide-stage={visibleColumns.stage === false ? "1" : undefined}
            data-hide-priority={visibleColumns.priority === false ? "1" : undefined}
          >
            <colgroup>
              <col style={{ width: 76 }} />
              <col style={{ width: 260 }} />
              <col style={{ width: 140 }} />
              <col style={{ width: 110 }} />
              <col style={{ width: 160 }} />
              <col style={{ width: 170 }} />
              <col style={{ width: 160 }} />
              <col style={{ width: 140 }} />
              <col style={{ width: 100 }} />
              <col style={{ width: 144 }} />
            </colgroup>
            <thead>
              <tr>
                <th className="sk-th-check">
                  <div className="sk-check-wrap" style={{ minHeight: 0, margin: 0 }}>
                    <input
                      type="checkbox"
                      className="sk-check"
                      checked={allOnPageSelected}
                      onChange={toggleAll}
                      aria-label="Select all invoices on this page"
                    />
                  </div>
                </th>
                <th className="sk-th-vendor sk-th-sort">
                  <div onClick={() => sort("issue_date")}>
                    Vendor
                    <span className="sk-i sk-i-16">unfold_more</span>
                  </div>
                </th>
                <th className="sk-th-invoice sk-th-sort">
                  <div onClick={() => sort("issue_date")}>
                    Invoice #
                    <span className="sk-i sk-i-16">{sortBy === "issue_date" ? (sortOrder === "asc" ? "arrow_upward" : "arrow_downward") : "arrow_downward"}</span>
                  </div>
                </th>
                <th className="sk-th-date">Issue date</th>
                <th className="sk-th-date">Due date</th>
                <th className="sk-th-right">Original &amp; reporting amt</th>
                <th className="sk-th-status">Computed status</th>
                <th className="sk-th-stage">AP stage</th>
                <th className="sk-th-priority">Priority</th>
                <th className="sk-th-action">Action</th>
              </tr>
            </thead>
            <tbody>
              {invoiceQuery.isLoading
                ? Array.from({ length: 6 }).map((_, i) => (
                    <tr key={`sk-${i}`}>
                      <td className="sk-td-check">
                        <div className="sk-skeleton" style={{ width: 18, height: 18 }} />
                      </td>
                      <td colSpan={9}>
                        <div className="sk-skeleton" style={{ width: `${52 + ((i * 7) % 30)}%` }} />
                      </td>
                    </tr>
                  ))
                : null}

              {invoiceQuery.isError ? (
                <tr>
                  <td colSpan={10}>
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
                  <td colSpan={10}>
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
                    // Overdue is a finance state carried by the invoice, not an
                    // inference from today's clock: the row only takes the
                    // two-line overdue treatment when the API says it is overdue.
                    const overdueDays = daysOverdue(row.due_date);
                    const overdue = row.status === "overdue";
                    const reporting = row.reporting_amount ?? null;
                    const showReporting = reporting !== null && Math.abs(reporting - row.amount) > 0.005;
                    return (
                      <tr key={row.id} className={selected.has(row.id) ? "sk-row--selected" : undefined}>
                        <td className="sk-td-check">
                          <div className="sk-check-wrap">
                            <input
                              type="checkbox"
                              className="sk-check"
                              checked={selected.has(row.id)}
                              onChange={() => toggleRow(row.id)}
                              aria-label={`Select invoice ${row.invoice_number ?? row.id}`}
                            />
                          </div>
                        </td>
                        <td>
                          <div className="sk-vendor-cell">
                            <span className="sk-vendor-mark">{initials(row.vendor_name) || "AP"}</span>
                            <span className="sk-vendor-text">
                              <span className="sk-vendor-name">{row.vendor_name}</span>
                              {row.tags.length > 0 ? (
                                <span className="sk-vendor-meta">{row.tags.slice(0, 2).join(" · ")}</span>
                              ) : null}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="sk-invoice-num">
                            <span className="sk-i sk-i-16">description</span>
                            {row.invoice_number ?? row.document_id.slice(0, 8)}
                          </div>
                        </td>
                        <td>
                          <span className="sk-date-cell">{dateLabel(row.issue_date)}</span>
                        </td>
                        <td>
                          {overdue ? (
                            <span className="sk-due-overdue">
                              <span className="sk-i sk-i-14">warning</span>
                              {dateLabel(row.due_date)} · Overdue
                            </span>
                          ) : (
                            <span className="sk-due-date">{dateLabel(row.due_date)}</span>
                          )}
                        </td>
                        <td className="sk-amount">
                          <div className="sk-amount-orig">{money(row.amount, row.currency)}</div>
                          <div className="sk-amount-rep">
                            {showReporting
                              ? `≈ ${money(reporting!, row.reporting_currency ?? row.currency)} ${row.reporting_currency ?? row.currency}`
                              : `${row.currency} ${money(row.amount, row.currency)}`}
                          </div>
                        </td>
                        <td>
                          <span className={`sk-badge sk-badge--${badge.tone}`}>
                            <span className="sk-i">{badge.icon}</span>
                            {badge.label}
                          </span>
                        </td>
                        <td>
                          <span className="sk-stage">
                            <span className="sk-stage-dot" style={{ background: stageDot(row.ap_status) }} />
                            {stageLabel(row.ap_status)}
                          </span>
                        </td>
                        <td>
                          <span className={`sk-prio sk-prio--${row.priority}`}>
                            <span className="sk-i sk-i-14">{row.priority === "urgent" ? "priority_high" : "flag"}</span>
                            {row.priority.charAt(0).toUpperCase() + row.priority.slice(1)}
                          </span>
                        </td>
                        <td>
                          <div className="sk-row-actions">
                            <Link
                              href={`/dashboard/document/${row.document_id}/ap-processing`}
                              className="sk-action-link"
                            >
                              Review
                            </Link>
                            <button
                              type="button"
                              className="sk-more"
                              onClick={() => setDrawerRow(row)}
                              aria-label={`Actions for ${row.invoice_number ?? row.id}`}
                            >
                              <span className="sk-i sk-i-18">more_vert</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                : null}
            </tbody>
          </table>
        </div>

        <div className="sk-table-foot">
          <div className="sk-foot-left">
            <span>
              Showing{" "}
              <strong style={{ color: "var(--sk-on-surface)" }}>
                {total === 0 ? 0 : page * limit + 1}–{compact(Math.min(total, page * limit + rows.length))}
              </strong>{" "}
              of <strong style={{ color: "var(--sk-on-surface)" }}>{compact(total)}</strong> invoices
            </span>
            <div className="sk-rows-per-page">
              <span>Rows per page</span>
              <span className="sk-rows-bearing">
                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(0);
                  }}
                  aria-label="Rows per page"
                >
                  {PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <span className="sk-i">expand_more</span>
              </span>
            </div>
            <span className="sk-live">
              <span className="sk-live-dot" />
              Live
            </span>
          </div>
          <div className="sk-pager">
            <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} aria-label="Previous page">
              <span className="sk-i sk-i-18">chevron_left</span>
            </button>
            {Array.from({ length: Math.min(3, pageCount) }).map((_, i) => {
              const index = Math.min(Math.max(0, page - 1), Math.max(0, pageCount - 3)) + i;
              return (
                <button
                  key={index}
                  type="button"
                  className={index === page ? "sk-pager-current" : undefined}
                  onClick={() => setPage(index)}
                >
                  {index + 1}
                </button>
              );
            })}
            {pageCount > 3 ? <span className="sk-pager-range">…</span> : null}
            <button type="button" onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1} aria-label="Next page">
              <span className="sk-i sk-i-18">chevron_right</span>
            </button>
          </div>
        </div>
      </div>
      ) : null}

      {tab === "exceptions" ? (
        <>
        <div className="sk-kpis">
          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open exceptions</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{compact(exceptionTotal)}</span>
                </div>
              </div>
              <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                <span className="sk-i">rule</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Current workspace</span>
            </div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">High severity</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">
                    {highSeverityQuery.data?.page.total === undefined ? "—" : compact(highSeverityQuery.data.page.total)}
                  </span>
                </div>
              </div>
              <div className="sk-kpi-icon" style={{ background: "var(--sk-error-bg)", color: "var(--sk-error-text)" }}>
                <span className="sk-i">priority_high</span>
              </div>
            </div>
            <div className="sk-kpi-foot">
              <span>Subset of open</span>
            </div>
          </div>
        </div>

        <div className="sk-wq-row">
          <section className="sk-card sk-chart-card" aria-label="Open exceptions by type">
            <div className="sk-chart-head">
              <div>
                <div className="sk-chart-title">Open exceptions by type</div>
                <div className="sk-chart-legend">Open cases</div>
              </div>
            </div>
            <div className="sk-chart-body">
              <div className="sk-chart-empty">
                Per-type totals are not in the exception queue contract: it returns a paged list, not a
                category breakdown. The list below carries each exception&apos;s own type.
              </div>
            </div>
          </section>

          <aside className="sk-next-card" aria-label="Next to review">
            <span className="sk-next-label">NEXT TO REVIEW</span>
            {exceptionRows[0] ? (
              <>
                <span className="sk-next-vendor">{exceptionRows[0].document?.vendor_name ?? exceptionRows[0].document_id}</span>
                <span className="sk-next-ref">
                  {exceptionRows[0].document?.document_number ?? exceptionRows[0].document_id}
                  {exceptionRows[0].document?.total_amount !== undefined && exceptionRows[0].document?.currency
                    ? ` · ${money(Number(exceptionRows[0].document.total_amount), exceptionRows[0].document.currency)}`
                    : ""}
                </span>
                <span className="sk-next-badge">{exceptionRows[0].exception_type.replace(/_/g, " ")}</span>
                <Link href={`/dashboard/document/${exceptionRows[0].document_id}/ap-processing`} className="sk-next-action">
                  Review exception
                  <span aria-hidden="true" className="sk-i sk-i-18">arrow_forward</span>
                </Link>
              </>
            ) : (
              <span className="sk-next-empty">Nothing is waiting for review in this queue.</span>
            )}
          </aside>
        </div>

        <div className="sk-exc-filters">
          <div className="sk-exc-filter-row">
            <div className="sk-field sk-field--search" style={{ gridColumn: "auto", flex: 1, minWidth: 260 }}>
              <span className="sk-i">search</span>
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                placeholder="Search exceptions"
                aria-label="Search exceptions"
              />
            </div>
            <div className="sk-field" style={{ position: "relative", width: 198 }}>
              <select aria-label="Filter by exception type" defaultValue="" onChange={() => setPage(0)}>
                <option value="">Type: All types</option>
              </select>
              <span className="sk-i sk-select-caret">expand_more</span>
            </div>
            <div className="sk-field" style={{ position: "relative", width: 224 }}>
              <select
                aria-label="Filter by severity"
                defaultValue=""
                onChange={(e) => { setExceptionSeverity(e.target.value); setPage(0); }}
              >
                <option value="">Severity: All severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <span className="sk-i sk-select-caret">expand_more</span>
            </div>
          </div>
          <div className="sk-exc-filter-row">
            <div className="sk-field" style={{ position: "relative", width: 242 }}>
              <select aria-label="Filter by exception status" defaultValue="open" onChange={() => setPage(0)}>
                <option value="open">Status: Open</option>
                <option value="in_review">Status: In review</option>
                <option value="resolved">Status: Resolved</option>
              </select>
              <span className="sk-i sk-select-caret">expand_more</span>
            </div>
            <div className="sk-field" style={{ position: "relative", width: 124 }}>
              <select
                aria-label="Filter by vendor"
                value={vendorId}
                onChange={(e) => { setVendorId(e.target.value); setPage(0); }}
              >
                <option value="">Vendor: all</option>
                {vendorOptions.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
              <span className="sk-i sk-select-caret">expand_more</span>
            </div>
            <button type="button" className="sk-control-pill" onClick={() => setSheetOpen(true)} style={{ height: 44 }}>
              <span className="sk-i sk-i-18">tune</span>
              <span className="sk-control-value" style={{ fontWeight: 500 }}>More filters</span>
            </button>
          </div>
        </div>

        <div className="sk-table-card">
          <div className="sk-table-scroll">
            <table className="sk-table sk-table--exceptions">
              <colgroup>
                <col style={{ width: 36 }} />
                <col style={{ width: 174 }} />
                <col style={{ width: 102 }} />
                <col style={{ width: 94 }} />
                <col style={{ width: 107 }} />
                <col style={{ width: 107 }} />
                <col style={{ width: 194 }} />
                <col style={{ width: 100 }} />
                <col style={{ width: 190 }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="sk-th-check" />
                  <th className="sk-th-sort"><div>Invoice &amp; vendor<span className="sk-i sk-i-16">unfold_more</span></div></th>
                  <th>Exception type &amp; summary</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th className="sk-th-right">Invoice amount</th>
                  <th>Variance / details</th>
                  <th>Timestamp</th>
                  <th className="sk-th-action">Actions</th>
                </tr>
              </thead>
              <tbody>
                {exceptionListQuery.isLoading ? (
                  <tr><td colSpan={9}><div className="sk-skeleton" style={{ height: 40, margin: 12 }} /></td></tr>
                ) : null}
                {exceptionListQuery.isError ? (
                  <tr><td colSpan={9}>
                    <div className="sk-state">
                      <div className="sk-state-icon sk-state-icon--error"><span className="sk-i">cloud_off</span></div>
                      <div className="sk-state-title">Exceptions could not be loaded</div>
                      <button type="button" className="sk-btn sk-btn--primary" onClick={() => void exceptionListQuery.refetch()}>
                        <span className="sk-i sk-i-16">refresh</span>Retry
                      </button>
                    </div>
                  </td></tr>
                ) : null}
                {!exceptionListQuery.isLoading && !exceptionListQuery.isError && exceptionRows.length === 0 ? (
                  <tr><td colSpan={9}>
                    <div className="sk-state">
                      <div className="sk-state-icon"><span className="sk-i">rule</span></div>
                      <div className="sk-state-title">No open exceptions</div>
                      <div className="sk-state-body">Everything queued for review has been resolved.</div>
                    </div>
                  </td></tr>
                ) : null}
                {exceptionRows.map((exc) => {
                  const severe = exc.severity === "high" || exc.severity === "critical";
                  return (
                    <tr key={exc.id}>
                      <td className="sk-td-check">
                        <div className="sk-check-wrap">
                          <input type="checkbox" className="sk-check" aria-label={`Select exception ${exc.id}`} />
                        </div>
                      </td>
                      <td>
                        <div className="sk-vendor-cell">
                          <span className="sk-vendor-mark">{initials(exc.document?.vendor_name ?? "EX")}</span>
                          <span className="sk-vendor-text">
                            <span className="sk-vendor-name">{exc.document?.vendor_name ?? "Unknown vendor"}</span>
                            <span className="sk-vendor-meta">{exc.document?.document_number ?? exc.id}</span>
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="sk-vendor-text">
                          <span className="sk-vendor-name" style={{ textTransform: "capitalize" }}>
                            {exc.exception_type.replace(/_/g, " ")}
                          </span>
                          <span className="sk-vendor-meta">{exc.message ?? "Review required"}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`sk-badge sk-badge--${severe ? "error" : "warn"}`}>
                          <span className="sk-i">{severe ? "priority_high" : "flag"}</span>
                          {exc.severity ? exc.severity.charAt(0).toUpperCase() + exc.severity.slice(1) : "Medium"}
                        </span>
                      </td>
                      <td><span className="sk-stage"><span className="sk-stage-dot" style={{ background: exc.status === "open" ? "var(--sk-warning-text)" : "var(--sk-primary-container)" }} />{exc.status.replace(/_/g, " ")}</span></td>
                      <td className="sk-amount">
                        <div className="sk-amount-orig">{money(Number(exc.document?.total_amount ?? 0), exc.document?.currency ?? "GBP")}</div>
                        <div className="sk-amount-rep">{exc.document?.currency ?? "GBP"}</div>
                      </td>
                      <td>
                        <div className="sk-vendor-text">
                          <span className="sk-vendor-name">{exc.expected_value ?? "—"}</span>
                          <span className="sk-vendor-meta">Actual: {exc.actual_value ?? "—"}</span>
                        </div>
                      </td>
                      <td><span className="sk-muted">{dateLabel(exc.created_at ?? null)}</span></td>
                      <td>
                        <div className="sk-row-actions">
                          <Link
                            href={workQueueExceptionHref(exc.id, exc.document_id, searchParams.toString())}
                            className="sk-action-link"
                          >
                            Review
                          </Link>
                          <button type="button" className="sk-more" aria-label={`Actions for ${exc.id}`} onClick={() => setSheetOpen(false)}>
                            <span className="sk-i sk-i-18">more_vert</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="sk-table-foot">
            <div className="sk-foot-left">
              <span>
                Showing <strong style={{ color: "var(--sk-on-surface)" }}>{compact(exceptionRows.length)}</strong> of{" "}
                <strong style={{ color: "var(--sk-on-surface)" }}>{compact(exceptionQuery.data?.page.total ?? exceptionRows.length)}</strong> exceptions
              </span>
            </div>
            <div className="sk-pager">
              <button type="button" disabled aria-label="Previous page"><span className="sk-i sk-i-18">chevron_left</span></button>
              <button type="button" className="sk-pager-current">1</button>
              <button type="button" disabled aria-label="Next page"><span className="sk-i sk-i-18">chevron_right</span></button>
            </div>
          </div>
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
                <div className="sk-stat-value">{money(approvalsValue, approvalCurrency)}</div>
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
        <div className="sk-mobile-head">
          <h1 className="sk-headline-md">Work Queue</h1>
          <Link href="/dashboard/receive-document" className="sk-mobile-cta">
            <span className="sk-i sk-i-18">add</span>
            Add
          </Link>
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

        {tab === "approvals" ? null : (
        <div className="sk-mobile-search">
          <div className="sk-field sk-mobile-search-input">
            <span className="sk-i">search</span>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search supplier or invoice #..."
              aria-label="Search supplier or invoice number"
              type="search"
            />
          </div>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="sk-mobile-filter"
              aria-label={tab === "exceptions" ? "Filter exceptions" : "Filter invoices"}
              aria-expanded={tab === "exceptions" ? exceptionFilterOpen : undefined}
              onClick={() => (tab === "exceptions" ? setExceptionFilterOpen((v) => !v) : setSheetOpen(true))}
            >
              <span className="sk-i sk-i-18">tune</span>
            </button>
            {tab === "exceptions" && exceptionFilterOpen ? (
              <div className="sk-menu sk-filter-popover" role="menu">
                <div className="sk-menu-head">
                  <span className="sk-label-sm" style={{ color: "var(--sk-text-secondary)", textTransform: "uppercase" }}>
                    Status
                  </span>
                </div>
                {[
                  ["", "All statuses"],
                  ["open", "Open"],
                  ["in_review", "In review"],
                  ["resolved", "Resolved"],
                ].map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    role="menuitem"
                    className={`sk-menu-item sk-menu-row${exceptionStatus === value ? " sk-menu-item--selected" : ""}`}
                    onClick={() => {
                      setExceptionStatus(value);
                      setExceptionFilterOpen(false);
                    }}
                  >
                    <span>{label}</span>
                    {exceptionStatus === value ? <span className="sk-i sk-i-16">check</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        )}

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

      {drawerRow ? (
        <>
          <div className="sk-scrim" onClick={() => setDrawerRow(null)} />
          <aside className="sk-drawer" role="dialog" aria-label="Invoice actions">
            <div className="sk-drawer-head">
              <div>
                <div className="sk-title-md">{drawerRow.invoice_number ?? drawerRow.document_id.slice(0, 8)}</div>
                <div className="sk-body-sm" style={{ color: "var(--sk-text-secondary)" }}>
                  {drawerRow.vendor_name}
                </div>
              </div>
              <button type="button" className="sk-more" onClick={() => setDrawerRow(null)} aria-label="Close">
                <span className="sk-i sk-i-18">close</span>
              </button>
            </div>
            <div className="sk-drawer-body">
              <dl style={{ display: "grid", gap: 12, margin: 0 }}>
                <div className="sk-drawer-row">
                  <dt>Amount</dt>
                  <dd>{money(drawerRow.amount, drawerRow.currency)}</dd>
                </div>
                <div className="sk-drawer-row">
                  <dt>Computed status</dt>
                  <dd>{statusBadge(drawerRow).label}</dd>
                </div>
                <div className="sk-drawer-row">
                  <dt>AP stage</dt>
                  <dd>{stageLabel(drawerRow.ap_status)}</dd>
                </div>
                <div className="sk-drawer-row">
                  <dt>Due date</dt>
                  <dd>{dateLabel(drawerRow.due_date)}</dd>
                </div>
                <div className="sk-drawer-row">
                  <dt>Priority</dt>
                  <dd style={{ textTransform: "capitalize" }}>{drawerRow.priority}</dd>
                </div>
                {drawerRow.health_score !== null && drawerRow.health_score !== undefined ? (
                  <div className="sk-drawer-row">
                    <dt>Health score</dt>
                    <dd>{drawerRow.health_score}</dd>
                  </div>
                ) : null}
              </dl>
              {restricted ? (
                <div className="sk-chip" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)", borderColor: "transparent" }}>
                  <span className="sk-i sk-i-14">lock</span>
                  Approval actions require AP authority
                </div>
              ) : null}
            </div>
            <div className="sk-drawer-foot">
              <Link href={`/dashboard/document/${drawerRow.document_id}/ap-processing`} className="sk-btn sk-btn--primary" style={{ flex: 1, justifyContent: "center" }}>
                Open document
              </Link>
              <button type="button" className="sk-btn sk-btn--secondary" onClick={() => setDrawerRow(null)}>
                Close
              </button>
            </div>
          </aside>
        </>
      ) : null}
    </div>
  );
}
