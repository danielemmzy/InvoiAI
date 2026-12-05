"use client";

import { type FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FileText, ListTodo, Plus, Search, ShieldAlert, SlidersHorizontal } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { EmptyState, PageError, PageLoading } from "@/components/ui/PageState";
import { useAPExceptionQueue, useAPInvoices, useAPSummary, useVendorsList } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import type { APDashboardFilters, APInvoiceRow, APWorkflowStage, InvoiceStatusFilter } from "@/api/ap";
import type { ExceptionQueueFilters, ExceptionQueueStatus } from "@/lib/apExceptionQueue";
import { buildApprovalReviewHref } from "@/lib/approvalNavigation";
import styles from "./WorkQueueScreen.module.css";

type QueueView = "invoices" | "exceptions" | "approvals";
type InvoiceSort = "issue_date:desc" | "issue_date:asc" | "created_at:desc" | "due_date:asc" | "amount:desc" | "amount:asc";

const PAGE_SIZE = 20;
const EMPTY_FILTERS: APDashboardFilters = {};
const STATUS_OPTIONS: { value: InvoiceStatusFilter | ""; label: string }[] = [
  { value: "", label: "All invoice statuses" },
  { value: "open", label: "Open" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "overdue", label: "Overdue" },
  { value: "partially_paid", label: "Partially paid" },
  { value: "match_exception", label: "Match exception" },
  { value: "coding_exception", label: "Coding exception" },
  { value: "approved", label: "Approved" },
  { value: "payment_ready", label: "Payment ready" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
];
const STAGE_OPTIONS: { value: APWorkflowStage | ""; label: string }[] = [
  { value: "", label: "All AP stages" },
  { value: "received", label: "Received" },
  { value: "extracting", label: "Extracting" },
  { value: "validating", label: "Validating" },
  { value: "matching", label: "Matching" },
  { value: "coding", label: "Coding" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "approved", label: "Approved" },
  { value: "syncing_to_erp", label: "Syncing to accounting" },
  { value: "payment_ready", label: "Payment ready" },
  { value: "match_exception", label: "Match exception" },
  { value: "coding_exception", label: "Coding exception" },
  { value: "paid", label: "Paid" },
  { value: "reconciled", label: "Reconciled" },
  { value: "rejected", label: "Rejected" },
  { value: "on_hold", label: "On hold" },
];
const PRIORITY_OPTIONS = ["", "urgent", "high", "medium", "low"] as const;
const SORT_OPTIONS: { value: InvoiceSort; label: string }[] = [
  { value: "issue_date:desc", label: "Issue date · newest" },
  { value: "issue_date:asc", label: "Issue date · oldest" },
  { value: "created_at:desc", label: "Recently added" },
  { value: "due_date:asc", label: "Due date · soonest" },
  { value: "amount:desc", label: "Amount · highest" },
  { value: "amount:asc", label: "Amount · lowest" },
];
const EXCEPTION_TYPES = ["price_mismatch", "quantity_mismatch", "missing_po", "missing_receipt", "duplicate_invoice", "unknown_vendor", "bank_account_change", "invalid_tax", "gl_coding_required", "budget_exceeded", "currency_mismatch", "amount_exceeds_po", "vendor_blocked", "compliance_violation"];

function formatMoney(value: number | null | undefined, currency: string) {
  if (value === null || value === undefined) return "—";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString()}`;
  }
}

function formatDate(value: string | null | undefined, year = false) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function label(value: string | null | undefined) {
  if (!value) return "Unknown";
  return value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function statusTone(value: string) {
  if (["paid", "reconciled", "approved", "low"].includes(value)) return styles.success;
  if (["overdue", "match_exception", "coding_exception", "rejected", "on_hold", "high", "critical", "error"].includes(value)) return styles.danger;
  if (["awaiting_approval", "payment_ready", "syncing_to_erp", "medium", "warning", "in_review", "escalated"].includes(value)) return styles.warning;
  return styles.neutral;
}

function InvoiceCard({ invoice }: { invoice: APInvoiceRow }) {
  const returnTo = "/dashboard/work-queue";
  const invoiceHref = `/dashboard/document/${invoice.document_id}?ap=1&returnTo=${encodeURIComponent(returnTo)}&returnLabel=Work%20Queue`;

  return (
    <article className={styles.record}>
      <div className={styles.recordTop}>
        <div className={styles.recordIdentity}>
          <span className={styles.recordIcon} aria-hidden="true"><FileText size={17} /></span>
          <div className={styles.identityText}>
            <strong title={invoice.vendor_name}>{invoice.vendor_name || "Unknown supplier"}</strong>
            <span>{invoice.invoice_number || "Invoice number unavailable"}</span>
          </div>
        </div>
        <div className={styles.amount}>
          <strong>{formatMoney(invoice.amount, invoice.currency)}</strong>
          {invoice.reporting_amount != null && invoice.reporting_currency && invoice.reporting_currency !== invoice.currency && (
            <span>Reporting {formatMoney(invoice.reporting_amount, invoice.reporting_currency)}</span>
          )}
        </div>
      </div>
      <div className={styles.recordMeta}>
        <span className={`${styles.badge} ${statusTone(invoice.status)}`}>{label(invoice.status)}</span>
        {invoice.ap_status && <span className={`${styles.badge} ${styles.stage}`}>{label(invoice.ap_status)}</span>}
        <span className={`${styles.badge} ${styles.priority} ${styles[`priority_${invoice.priority}`]}`}>{label(invoice.priority)} priority</span>
      </div>
      <div className={styles.recordBottom}>
        <div className={styles.dates}>
          <span><small>Issued</small>{formatDate(invoice.issue_date)}</span>
          <span><small>Due</small>{formatDate(invoice.due_date)}</span>
        </div>
        <Link href={invoiceHref} className={styles.openLink} aria-label={`Open invoice ${invoice.invoice_number || "details"} from ${invoice.vendor_name || "unknown supplier"}`}>
          Open invoice <ChevronRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

export default function WorkQueueScreen({ initialView = "invoices" }: { initialView?: QueueView }) {
  const [view, setView] = useState<QueueView>(initialView);
  const [filters, setFilters] = useState<APDashboardFilters>(EMPTY_FILTERS);
  const [exceptionFilters, setExceptionFilters] = useState<ExceptionQueueFilters>({ limit: 25 });
  const [exceptionCursor, setExceptionCursor] = useState<string | undefined>();
  const [exceptionCursorHistory, setExceptionCursorHistory] = useState<(string | undefined)[]>([]);
  const [apStage, setApStage] = useState<APWorkflowStage | "">("");
  const [sort, setSort] = useState<InvoiceSort>("issue_date:desc");
  const [pendingSearch, setPendingSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const workspaceCurrency = useAppStore((state) => state.activeWorkspace?.currency?.toUpperCase() ?? "USD");

  const [sortBy, sortOrder] = sort.split(":") as ["issue_date" | "created_at" | "due_date" | "amount", "asc" | "desc"];
  const effectiveFilters = useMemo(() => ({
    ...filters,
    reporting_currency: filters.reporting_currency ?? workspaceCurrency,
  }), [filters, workspaceCurrency]);
  const invoices = useAPInvoices({ ...effectiveFilters, ap_status: apStage || undefined, sort_by: sortBy, sort_order: sortOrder, limit: PAGE_SIZE, offset });
  const summary = useAPSummary({
    date_from: effectiveFilters.date_from,
    date_to: effectiveFilters.date_to,
    currency: effectiveFilters.currency,
    reporting_currency: effectiveFilters.reporting_currency,
  });
  const vendors = useVendorsList();
  const exceptionRequest = useMemo(() => ({ ...exceptionFilters, cursor: exceptionCursor }), [exceptionFilters, exceptionCursor]);
  const exceptions = useAPExceptionQueue(exceptionRequest);
  const approvals = usePendingApprovals();
  const activeExceptionFilters = [
    exceptionFilters.status ? `Status: ${label(exceptionFilters.status)}` : undefined,
    exceptionFilters.exception_type ? `Type: ${label(exceptionFilters.exception_type)}` : undefined,
    exceptionFilters.severity ? `Severity: ${label(exceptionFilters.severity)}` : undefined,
    exceptionFilters.vendor_id ? `Vendor: ${vendors.data?.find((vendor) => vendor.id === exceptionFilters.vendor_id)?.name ?? "Selected"}` : undefined,
  ].filter((item): item is string => !!item);

  const hasFilters = Object.values(filters).some(Boolean) || !!apStage;
  const currencyOptions = useMemo(() => {
    const values = new Set((summary.data?.by_currency ?? []).map((item) => item.currency));
    if (workspaceCurrency) values.add(workspaceCurrency);
    return [...values].sort();
  }, [summary.data?.by_currency, workspaceCurrency]);

  function updateFilter<K extends keyof APDashboardFilters>(key: K, value: APDashboardFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value || undefined }));
    setOffset(0);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateFilter("search", pendingSearch.trim() || undefined);
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setApStage("");
    setPendingSearch("");
    setOffset(0);
  }

  return (
    <DashboardLayout>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.eyebrow}>Accounts payable</div>
            <h1>Work Queue</h1>
            <p>Review invoices, exceptions, and approvals.</p>
          </div>
          <Link className={styles.addButton} href="/dashboard/upload"><Plus size={17} aria-hidden="true" />Add invoice</Link>
        </header>

        <nav className={styles.tabs} aria-label="Work queue sections" role="group">
          <button type="button" aria-pressed={view === "invoices"} className={view === "invoices" ? styles.tabActive : styles.tab} onClick={() => setView("invoices")}>
            <FileText size={17} aria-hidden="true" />Invoices
          </button>
          <button type="button" aria-pressed={view === "exceptions"} className={view === "exceptions" ? styles.tabActive : styles.tab} onClick={() => setView("exceptions")}>
            <ShieldAlert size={17} aria-hidden="true" />Exceptions{exceptions.data && !Object.entries(exceptionFilters).some(([key, value]) => key !== "limit" && !!value) && <span className={styles.tabCount}>{exceptions.data.page.total.toLocaleString()}</span>}
          </button>
          <button type="button" aria-pressed={view === "approvals"} className={view === "approvals" ? styles.tabActive : styles.tab} onClick={() => setView("approvals")}>
            <CheckCircle2 size={17} aria-hidden="true" />Approvals
          </button>
        </nav>

        <section className={`${styles.portfolio} ${view === "exceptions" ? styles.portfolioExceptions : ""}`} aria-labelledby="portfolio-heading">
          <div className={styles.sectionHeading}>
              <div><h2 id="portfolio-heading">AP portfolio</h2><span>{filters.date_from || filters.date_to ? "Selected issue date range" : "Rolling 12 months"} · {summary.data?.currency ?? effectiveFilters.reporting_currency}</span></div>
          </div>
          {summary.isLoading ? (
            <PageLoading variant="cards" cards={3} />
          ) : summary.isError ? (
            <PageError compact title="Portfolio summary unavailable" onRetry={summary.refetch} />
          ) : (
            <div className={styles.metrics}>
              <Metric label="Invoices" value={(summary.data?.total_invoices ?? 0).toLocaleString()} icon={<FileText size={17} />} />
              <Metric label="Outstanding" value={formatMoney(summary.data?.open_amount, summary.data?.currency ?? workspaceCurrency)} icon={<ListTodo size={17} />} />
              <Metric label="Overdue" value={formatMoney(summary.data?.overdue_amount, summary.data?.currency ?? workspaceCurrency)} icon={<AlertCircle size={17} />} tone="overdue" />
            </div>
          )}
        </section>

        <section className={styles.queue} aria-labelledby="queue-heading">
          <div className={styles.queueHeading}>
            <div>
              <div className={styles.eyebrow}>Work queue</div>
              <h2 id="queue-heading">{view === "invoices" ? "Invoices" : view === "exceptions" ? "Exceptions" : "Approvals"}</h2>
            </div>
            {view === "invoices" && invoices.data && <span className={styles.total}>{invoices.data.total.toLocaleString()} results</span>}
          </div>

          {view === "invoices" && (
            <>
              <div className={styles.filters}>
                <form className={styles.search} onSubmit={submitSearch} role="search">
                  <Search size={17} aria-hidden="true" />
                  <input value={pendingSearch} onChange={(event) => setPendingSearch(event.target.value)} placeholder="Search supplier or invoice" aria-label="Search supplier or invoice number" />
                  <button type="submit">Search</button>
                </form>
                <div className={styles.filterGrid}>
                  <label><span>Supplier</span><select value={filters.vendor_id ?? ""} onChange={(event) => updateFilter("vendor_id", event.target.value)}><option value="">All suppliers</option>{(vendors.data ?? []).map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.name}</option>)}</select></label>
                  <label><span>Invoice status</span><select value={filters.status ?? ""} onChange={(event) => updateFilter("status", event.target.value as InvoiceStatusFilter | undefined)}>{STATUS_OPTIONS.map((item) => <option value={item.value} key={item.value || "all"}>{item.label}</option>)}</select></label>
                  <label><span>AP stage</span><select value={apStage} onChange={(event) => { setApStage(event.target.value as APWorkflowStage | ""); setOffset(0); }}>{STAGE_OPTIONS.map((item) => <option value={item.value} key={item.value || "all"}>{item.label}</option>)}</select></label>
                  <label><span>Priority</span><select value={filters.priority ?? ""} onChange={(event) => updateFilter("priority", event.target.value as APDashboardFilters["priority"])}>{PRIORITY_OPTIONS.map((value) => <option value={value} key={value}>{value ? label(value) : "All priorities"}</option>)}</select></label>
                  <label><span>Sort by</span><select value={sort} onChange={(event) => { setSort(event.target.value as InvoiceSort); setOffset(0); }}>{SORT_OPTIONS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
                  <label className={styles.dateFilter}><span><CalendarDays size={13} aria-hidden="true" />From</span><input type="date" value={filters.date_from ?? ""} onChange={(event) => updateFilter("date_from", event.target.value)} aria-label="Issue date from" /></label>
                  <label className={styles.dateFilter}><span><CalendarDays size={13} aria-hidden="true" />To</span><input type="date" value={filters.date_to ?? ""} onChange={(event) => updateFilter("date_to", event.target.value)} aria-label="Issue date to" /></label>
                  <label><span>Original currency</span><select value={filters.currency ?? ""} onChange={(event) => updateFilter("currency", event.target.value)}><option value="">All currencies</option>{currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>
                  <label><span>Reporting currency</span><select value={filters.reporting_currency ?? workspaceCurrency} onChange={(event) => updateFilter("reporting_currency", event.target.value)}>{currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>
                </div>
                {hasFilters && <button type="button" className={styles.clearFilters} onClick={clearFilters}><SlidersHorizontal size={14} aria-hidden="true" />Clear filters</button>}
              </div>

              {invoices.isLoading ? <PageLoading variant="table" rows={5} /> : invoices.isError ? <PageError title="Couldn't load invoices" onRetry={invoices.refetch} /> : !invoices.data?.items.length ? (
                <EmptyState icon={CheckCircle2} title={hasFilters ? "No invoices match" : "No invoices yet"} message={hasFilters ? "Clear a filter or adjust your search." : "New supplier invoices will appear here after intake."} action={hasFilters ? <button className={styles.clearEmpty} onClick={clearFilters}>Clear filters</button> : undefined} />
              ) : (
                <>
                  <InvoiceTable invoices={invoices.data.items} />
                  <div className={`${styles.records} ${styles.invoiceCards}`}>
                    {invoices.data.items.map((invoice) => <InvoiceCard key={invoice.id} invoice={invoice} />)}
                  </div>
                  <div className={styles.pagination}>
                    <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, invoices.data.total)} of {invoices.data.total.toLocaleString()}</span>
                    <div>
                      <button type="button" onClick={() => setOffset((current) => Math.max(0, current - PAGE_SIZE))} disabled={offset === 0} aria-label="Previous invoice page"><ChevronLeft size={18} /></button>
                      <button type="button" onClick={() => setOffset((current) => current + PAGE_SIZE)} disabled={offset + PAGE_SIZE >= invoices.data.total} aria-label="Next invoice page"><ChevronRight size={18} /></button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {view === "exceptions" && (
            <>
              <div className={styles.exceptionFilters} aria-label="Filter exceptions">
                <label><span>Type</span><select value={exceptionFilters.exception_type ?? ""} onChange={(event) => { setExceptionFilters((current) => ({ ...current, exception_type: event.target.value || undefined })); setExceptionCursor(undefined); setExceptionCursorHistory([]); }}><option value="">All types</option>{EXCEPTION_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}</select></label>
                <label><span>Severity</span><select value={exceptionFilters.severity ?? ""} onChange={(event) => { setExceptionFilters((current) => ({ ...current, severity: event.target.value || undefined })); setExceptionCursor(undefined); setExceptionCursorHistory([]); }}><option value="">All severities</option>{["critical", "warning"].map((severity) => <option key={severity} value={severity}>{label(severity)}</option>)}</select></label>
                <label><span>Status</span><select value={exceptionFilters.status ?? ""} onChange={(event) => { setExceptionFilters((current) => ({ ...current, status: (event.target.value || undefined) as ExceptionQueueStatus | undefined })); setExceptionCursor(undefined); setExceptionCursorHistory([]); }}><option value="">All active statuses</option>{["open", "in_review", "escalated"].map((status) => <option key={status} value={status}>{label(status)}</option>)}</select></label>
                <label><span>Vendor</span><select value={exceptionFilters.vendor_id ?? ""} onChange={(event) => { setExceptionFilters((current) => ({ ...current, vendor_id: event.target.value || undefined })); setExceptionCursor(undefined); setExceptionCursorHistory([]); }}><option value="">All vendors</option>{(vendors.data ?? []).map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></label>
                {Object.entries(exceptionFilters).some(([key, value]) => key !== "limit" && !!value) && <button type="button" className={styles.clearFilters} onClick={() => { setExceptionFilters({ limit: 25 }); setExceptionCursor(undefined); setExceptionCursorHistory([]); }}>Clear filters</button>}
              </div>
              {activeExceptionFilters.length > 0 && <div className={styles.activeExceptionFilters}><span>Active filters:</span>{activeExceptionFilters.map((filter) => <span className={styles.activeExceptionFilter} key={filter}>{filter}</span>)}</div>}
              {exceptions.isLoading ? <PageLoading variant="table" rows={4} /> : exceptions.isError ? <PageError title="Couldn't load exceptions" onRetry={exceptions.refetch} /> : !exceptions.data?.items.length ? (
                <EmptyState icon={CheckCircle2} title="No open exceptions" message="Exceptions needing review will appear here." />
              ) : (
                <>
                  <div className={styles.exceptionTableWrap}>
                    <table className={styles.exceptionTable}>
                      <thead><tr><th>Invoice &amp; vendor</th><th>Exception type &amp; summary</th><th>Severity</th><th>Status</th><th>Invoice amount</th><th>Variance / details</th><th>Updated</th><th>Actions</th></tr></thead>
                      <tbody>{exceptions.data.items.map((exception) => {
                        const returnTo = "/dashboard/work-queue?view=exceptions";
                        const invoiceHref = `/dashboard/document/${encodeURIComponent(exception.document_id)}/ap-processing?exceptionId=${encodeURIComponent(exception.id)}&returnTo=${encodeURIComponent(returnTo)}&returnLabel=Work%20Queue`;
                        const document = exception.document;
                        return <tr key={exception.id}>
                          <td><div className={styles.exceptionInvoice}><strong>{document?.vendor_name || "Vendor unavailable"}</strong><span>{document?.document_number || document?.file_name || `Invoice ${exception.document_id.slice(0, 8)}`}</span></div></td>
                          <td><strong className={styles.exceptionType}>{exception.title || label(exception.exception_type)}</strong>{exception.description && <span className={styles.exceptionDetail}>{exception.description}</span>}</td>
                          <td><span className={`${styles.badge} ${statusTone(exception.severity || "warning")}`}>{label(exception.severity || "Review")}</span></td>
                          <td><span className={`${styles.badge} ${statusTone(exception.status)}`}>{label(exception.status)}</span></td>
                          <td className={styles.exceptionAmount}>{document?.total_amount == null ? "—" : formatMoney(Number(document.total_amount), document.currency || workspaceCurrency)}</td>
                          <td className={styles.exceptionVariance}>{exception.variance ? <strong>{exception.variance}</strong> : exception.description || "—"}</td>
                          <td className={styles.exceptionTimestamp}>{formatDateTime(exception.updated_at || exception.created_at)}</td>
                          <td><Link href={invoiceHref} className={styles.openLink}>Review <ChevronRight size={15} aria-hidden="true" /></Link></td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                  <div className={styles.pagination}>
                    <span>{exceptions.data.page.total.toLocaleString()} active exceptions</span>
                    <div>
                      <button type="button" onClick={() => { const previous = exceptionCursorHistory.at(-1); setExceptionCursor(previous); setExceptionCursorHistory((history) => history.slice(0, -1)); }} disabled={exceptionCursorHistory.length === 0} aria-label="Previous exception page"><ChevronLeft size={18} /></button>
                      <button type="button" onClick={() => { const next = exceptions.data?.page.next_cursor; if (next) { setExceptionCursorHistory((history) => [...history, exceptionCursor]); setExceptionCursor(next); } }} disabled={!exceptions.data.page.has_more} aria-label="Next exception page"><ChevronRight size={18} /></button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {view === "approvals" && (
            approvals.isLoading ? <PageLoading variant="table" rows={4} /> : approvals.isError ? <PageError title="Couldn't load approvals" onRetry={approvals.refetch} /> : !approvals.data?.length ? (
              <EmptyState icon={CheckCircle2} title="No approvals waiting" message="Approval requests visible to you will appear here." />
            ) : (
              <div className={styles.records}>
                {approvals.data.map((approval) => {
                  const invoiceHref = buildApprovalReviewHref(
                    approval.document_id,
                    approval.step_id,
                    "/dashboard/work-queue?view=approvals",
                    "Work Queue",
                  );
                  return <article className={styles.record} key={approval.step_id}>
                    <div className={styles.recordTop}>
                      <div className={styles.identityText}><strong>{approval.vendor_name || "Unknown supplier"}</strong><span>{approval.document_number || "Invoice number unavailable"} · {approval.step_name}</span></div>
                      <div className={styles.amount}><strong>{formatMoney(approval.total_amount, approval.currency)}</strong></div>
                    </div>
                    <div className={styles.recordMeta}><span className={`${styles.badge} ${approval.is_urgent ? styles.danger : styles.neutral}`}>{approval.is_urgent ? "Urgent" : `Step ${approval.step_number}`}</span>{approval.due_date && <span className={styles.due}>Due {formatDate(approval.due_date, true)}</span>}{approval.risk_level && <span className={`${styles.badge} ${statusTone(approval.risk_level)}`}>{label(approval.risk_level)} risk</span>}</div>
                    <div className={styles.recordBottom}><span className={styles.exceptionMessage}>Human review required</span><Link href={invoiceHref} className={styles.openLink}>Review invoice <ChevronRight size={16} aria-hidden="true" /></Link></div>
                  </article>;
                })}
              </div>
            )
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}

function InvoiceTable({ invoices }: { invoices: APInvoiceRow[] }) {
  return <div className={styles.tableWrap}>
    <table className={styles.invoiceTable}>
      <thead><tr><th scope="col">Supplier / invoice</th><th scope="col">Amount</th><th scope="col">Issued</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col">AP stage</th><th scope="col">Priority</th><th scope="col"><span className={styles.srOnly}>Open</span></th></tr></thead>
      <tbody>{invoices.map((invoice) => {
        const href = `/dashboard/document/${invoice.document_id}?ap=1&returnTo=${encodeURIComponent("/dashboard/work-queue")}&returnLabel=Work%20Queue`;
        return <tr key={invoice.id}>
          <td><div className={styles.tableSupplier}><strong title={invoice.vendor_name}>{invoice.vendor_name || "Unknown supplier"}</strong><span>{invoice.invoice_number || "Invoice number unavailable"}</span></div></td>
          <td className={styles.tableAmount}>{formatMoney(invoice.amount, invoice.currency)}{invoice.reporting_amount != null && invoice.reporting_currency && invoice.reporting_currency !== invoice.currency && <small>Reporting {formatMoney(invoice.reporting_amount, invoice.reporting_currency)}</small>}</td>
          <td>{formatDate(invoice.issue_date)}</td><td>{formatDate(invoice.due_date)}</td>
          <td><span className={`${styles.badge} ${statusTone(invoice.status)}`}>{label(invoice.status)}</span></td>
          <td>{invoice.ap_status ? <span className={`${styles.badge} ${styles.stage}`}>{label(invoice.ap_status)}</span> : "—"}</td>
          <td><span className={`${styles.badge} ${styles.priority} ${styles[`priority_${invoice.priority}`]}`}>{label(invoice.priority)}</span></td>
          <td><Link href={href} className={styles.openLink} aria-label={`Open invoice ${invoice.invoice_number || "details"} from ${invoice.vendor_name || "unknown supplier"}`}>Open <ChevronRight size={16} aria-hidden="true" /></Link></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function Metric({ label: metricLabel, value, icon, tone }: { label: string; value: string; icon: React.ReactNode; tone?: "overdue" }) {
  return <article className={`${styles.metric} ${tone === "overdue" ? styles.metricOverdue : ""}`}>
    <span className={styles.metricIcon} aria-hidden="true">{icon}</span>
    <div><span className={styles.metricLabel}>{metricLabel}</span><strong className={styles.metricValue}>{value}</strong></div>
  </article>;
}
