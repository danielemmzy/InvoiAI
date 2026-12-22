"use client";
// AP Invoices register — /dashboard/ap (`?view=invoices`, the default view).
//
// Composition: Kevin's Consistent Customer Desktop p7 (Invoices) mounted in the
// canonical shell — eyebrow + title, AP tab strip, four authoritative KPI cards,
// the monthly billed/paid chart, the "Next to review" card and the work-list
// panel with its canonical table, pager and states.
//
// Everything on this screen reads the authoritative AP contracts. No figure is
// taken from the design's sample data, the summary's reporting currency never
// labels another endpoint's amounts, and an unreported currency is labelled
// rather than guessed as USD.

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { X, Tag, ShieldAlert, ShieldCheck, ArrowRight, ExternalLink } from "lucide-react";
import { useAPInvoices, useAPSummary } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import type { APDashboardFilters, APInvoiceRow, InvoiceStatusFilter } from "@/api/ap";
import PageHeading from "@/components/stitch/PageHeading";
import { AP_TABS } from "@/components/stitch/ap/apTabs";
import { compactMoney, CURRENCY_NOT_REPORTED, money, shortDate } from "@/lib/money";
import { payablesSeries, reportedCurrency } from "@/lib/apDashboardData";
import { useUrlQueryWriter } from "@/lib/useUrlQueryWriter";
import styles from "./ApInvoiceRegister.module.css";

const STATUS_OPTIONS: { value: InvoiceStatusFilter | ""; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "approved", label: "Approved" },
  { value: "match_exception", label: "Match exception" },
  { value: "coding_exception", label: "Coding exception" },
  { value: "payment_ready", label: "Payment ready" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
];

const PRIORITY_OPTIONS = [
  { value: "", label: "Any priority" },
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

/** Integer counts only — never money. */
const count = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? new Intl.NumberFormat("en-GB").format(value) : "—";

/** Amounts render through the shared formatter; an unreported currency is
 *  labelled, never guessed as USD (see `src/lib/money.ts`). */
function amount(n: number | null | undefined, currency?: string | null) {
  return money(n, currency, { maximumFractionDigits: 0 });
}

const fmtDate = shortDate;

const PAGE_SIZE = 25;

const emptyFilters: APDashboardFilters = {};

/** Status and severity labels are the API's own vocabulary, never invented. */
const STATUS_META: Record<string, { label: string; tone: string }> = {
  awaiting_approval: { label: "Awaiting approval", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  match_exception: { label: "Match exception", tone: "error" },
  coding_exception: { label: "Coding exception", tone: "error" },
  payment_ready: { label: "Payment ready", tone: "ok" },
  overdue: { label: "Overdue", tone: "error" },
  paid: { label: "Paid", tone: "neutral" },
  rejected: { label: "Rejected", tone: "error" },
  open: { label: "Open", tone: "primary" },
  partially_paid: { label: "Partially paid", tone: "warn" },
};

function statusMeta(status: string) {
  return STATUS_META[status] ?? { label: status.replaceAll("_", " "), tone: "neutral" };
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export default function APInvoiceRegister() {
  const activeWorkspace = useAppStore((s) => s.activeWorkspace);
  const params = useSearchParams();
  const { write: writeUrl } = useUrlQueryWriter();
  const [filters, setFilters] = useState<APDashboardFilters>(emptyFilters);
  const [pendingSearch, setPendingSearch] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  // The page number is bound to the filter key it was chosen under: a filter
  // change (including one that arrives through the URL) starts at the first
  // page without a state-syncing effect.
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: "", page: 0 });

  /**
   * `status` is URL state, not local state.
   *
   * The AP Overview's "Review overdue" action navigates to
   * `/dashboard/ap?view=invoices&status=overdue`; a local-only filter would
   * land on the register with the control still reading "All statuses" and the
   * query still unfiltered. Deriving it from the URL makes the deep link, a
   * refresh, back/forward and an external same-route navigation all end in the
   * same applied filter, and the select always shows what the query used.
   * The remaining filters stay local: they were never URL contracts.
   */
  const urlStatus = (params.get("status") ?? "") as InvoiceStatusFilter | "";

  const effectiveFilters = useMemo(
    () => ({
      ...filters,
      status: urlStatus || undefined,
      reporting_currency: filters.reporting_currency ?? activeWorkspace?.currency?.toUpperCase(),
    }),
    [filters, urlStatus, activeWorkspace?.currency],
  );

  // A filter change starts the list again at the first page: a stale offset
  // would ask for a window that no longer exists.
  const filterKey = JSON.stringify(effectiveFilters);
  const requestedPage = pageState.key === filterKey ? pageState.page : 0;
  const setPage = (next: number | ((current: number) => number)) =>
    setPageState((state) => {
      const current = state.key === filterKey ? state.page : 0;
      return { key: filterKey, page: typeof next === "function" ? next(current) : next };
    });

  const summary = useAPSummary(effectiveFilters);
  const invoices = useAPInvoices({ ...effectiveFilters, limit: PAGE_SIZE, offset: requestedPage * PAGE_SIZE });
  // The overdue count is the authoritative total of the overdue-filtered queue,
  // not a count of whichever rows this page happens to hold.
  const overdueCountQuery = useAPInvoices({ limit: 1, status: "overdue" });
  const overdueCount = overdueCountQuery.data?.total;

  // Summary figures keep the summary's own reported currency; a missing or
  // malformed answer is shown as "—", never as zero and never as USD.
  const summaryValue = summary.data ?? null;
  const summaryCurrency = reportedCurrency(summaryValue?.currency);
  const summaryMalformed =
    !summary.isLoading && !summary.isError && summary.data !== undefined && summaryValue === null;
  const seriesResult = payablesSeries(summaryValue?.payables_by_month);
  const monthsMalformed =
    !summary.isLoading && !summary.isError && summary.data !== undefined && (summaryValue === null || !seriesResult.ok);
  const series = seriesResult.ok ? seriesResult.points : [];

  const total = invoices.data?.total ?? null;
  const rows = invoices.data?.items ?? [];
  const pageCount = total != null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : 1;

  // A shrinking result set must not leave the pager on a page that no longer
  // exists: the displayed page is clamped to the answer we actually received,
  // and an in-range-less window is reported instead of an empty workspace.
  const page = total == null ? requestedPage : Math.min(requestedPage, pageCount - 1);
  const windowMissing = total != null && total > 0 && rows.length === 0 && requestedPage > 0;

  const hasFilters =
    Object.entries(filters).some(([key, v]) => key !== "reporting_currency" && !!v) || !!urlStatus;

  /** Writes the URL through the shared queue; `urlStatus` drives the query. */
  function writeStatus(value: string) {
    writeUrl((next) => {
      if (value) next.set("status", value);
      else next.delete("status");
    }, "replace");
  }

  function updateFilter<K extends keyof APDashboardFilters>(key: K, value: APDashboardFilters[K]) {
    if (key === "status") {
      writeStatus(value ? String(value) : "");
      return;
    }
    setFilters((f) => ({ ...f, [key]: value || undefined }));
  }

  function resetFilters() {
    setFilters(emptyFilters);
    setPendingSearch("");
    if (urlStatus) writeStatus("");
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    updateFilter("search", pendingSearch.trim() || undefined);
  }

  const previewInvoice = useMemo(
    () => invoices.data?.items.find((i) => i.id === previewId) || null,
    [invoices.data, previewId],
  );

  // "Next to review" is the head of the authoritative queue answer — never an
  // illustrative row from the design.
  const nextToReview = rows[0] ?? null;

  const currencyOptions = useMemo(() => {
    const codes = [
      activeWorkspace?.currency?.toUpperCase(),
      ...(Array.isArray(summaryValue?.by_currency) ? summaryValue!.by_currency.map((x) => x.currency) : []),
    ].filter((code): code is string => typeof code === "string" && code.length > 0);
    return Array.from(new Set(codes));
  }, [activeWorkspace?.currency, summaryValue]);

  const selectedReporting = filters.reporting_currency ?? activeWorkspace?.currency?.toUpperCase() ?? "";

  const filtersNode = (
    <>
      <div className={styles.filterBar}>
        <form className={`sk-field sk-field--search ${styles.searchField}`} onSubmit={submitSearch} role="search">
          <span className="sk-i">search</span>
          <input
            type="search"
            placeholder="Search supplier or invoice #"
            aria-label="Search supplier or invoice number"
            value={pendingSearch}
            onChange={(e) => setPendingSearch(e.target.value)}
          />
        </form>
        <div className={`sk-field sk-field--select ${styles.selectField}`}>
          <select
            value={urlStatus}
            onChange={(e) => updateFilter("status", e.target.value as InvoiceStatusFilter)}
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
        <div className={`sk-field sk-field--select ${styles.selectField}`}>
          <select
            value={filters.priority ?? ""}
            onChange={(e) => updateFilter("priority", e.target.value as APDashboardFilters["priority"])}
            aria-label="Filter by priority"
          >
            {PRIORITY_OPTIONS.map((o) => (
              <option key={o.value || "all"} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className={`sk-field sk-field--select ${styles.selectField}`}>
          <select
            value={selectedReporting}
            onChange={(e) => updateFilter("reporting_currency", e.target.value)}
            aria-label="Reporting currency"
          >
            <option value="">Workspace currency</option>
            {currencyOptions.map((currency) => (
              <option key={currency} value={currency}>
                {currency} · Reporting
              </option>
            ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className={`sk-field sk-field--select ${styles.selectField}`}>
          <select
            value={filters.currency ?? ""}
            onChange={(e) => updateFilter("currency", e.target.value)}
            aria-label="Uploaded currency"
          >
            <option value="">All currencies</option>
            {(Array.isArray(summaryValue?.by_currency) ? summaryValue!.by_currency : []).map((item) => (
              <option key={item.currency} value={item.currency}>
                {item.currency} · Original
              </option>
            ))}
          </select>
          <span className="sk-i sk-select-caret">expand_more</span>
        </div>
        <div className={`sk-field sk-field--select ${styles.dateField}`}>
          <span className="sk-i">calendar_month</span>
          <input
            type="date"
            value={filters.date_from ?? ""}
            onChange={(e) => updateFilter("date_from", e.target.value)}
            aria-label="Issued from"
          />
        </div>
        <div className={`sk-field sk-field--select ${styles.dateField}`}>
          <span className="sk-i">calendar_month</span>
          <input
            type="date"
            value={filters.date_to ?? ""}
            onChange={(e) => updateFilter("date_to", e.target.value)}
            aria-label="Issued to"
          />
        </div>
        <button type="button" className="sk-btn sk-btn--secondary" onClick={resetFilters} disabled={!hasFilters}>
          <span className="sk-i sk-i-16">restart_alt</span>
          Reset
        </button>
      </div>
      <p className={styles.filterHint}>Invoice currency is always preserved; the reporting currency only converts the totals.</p>
    </>
  );

  const mobileFilters = (
    <div className={styles.filterBar}>
      <form className={`sk-field sk-field--search ${styles.searchField}`} onSubmit={submitSearch} role="search">
        <span className="sk-i">search</span>
        <input
          type="search"
          placeholder="Search supplier or invoice #"
          aria-label="Search supplier or invoice number"
          value={pendingSearch}
          onChange={(e) => setPendingSearch(e.target.value)}
          onBlur={(e) => {
            // The phone keyboard has no Enter key here: the settled value is
            // applied when the field is dismissed.
            const trimmed = e.target.value.trim();
            if ((trimmed || undefined) !== filters.search) updateFilter("search", trimmed || undefined);
          }}
        />
      </form>
      <div className={`sk-field sk-field--select ${styles.selectField}`}>
        <select
          value={urlStatus}
          onChange={(e) => updateFilter("status", e.target.value as InvoiceStatusFilter)}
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
      <div className={`sk-field sk-field--select ${styles.selectField}`}>
        <select
          value={filters.priority ?? ""}
          onChange={(e) => updateFilter("priority", e.target.value as APDashboardFilters["priority"])}
          aria-label="Filter by priority"
        >
          {PRIORITY_OPTIONS.map((o) => (
            <option key={o.value || "all"} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="sk-i sk-select-caret">expand_more</span>
      </div>
      <div className={`sk-field sk-field--select ${styles.selectField}`}>
        <select
          value={selectedReporting}
          onChange={(e) => updateFilter("reporting_currency", e.target.value)}
          aria-label="Reporting currency"
        >
          <option value="">Workspace currency</option>
          {currencyOptions.map((currency) => (
            <option key={currency} value={currency}>
              {currency} · Reporting
            </option>
          ))}
        </select>
        <span className="sk-i sk-select-caret">expand_more</span>
      </div>
      <button type="button" className="sk-btn sk-btn--secondary" onClick={resetFilters} disabled={!hasFilters}>
        <span className="sk-i sk-i-16">restart_alt</span>
        Reset
      </button>
    </div>
  );

  const pager = (
    <div className="sk-pager">
      <button
        type="button"
        onClick={() => setPage((p) => Math.max(0, p - 1))}
        disabled={page === 0 || invoices.isFetching}
        aria-label="Previous page"
      >
        <span className="sk-i sk-i-18">chevron_left</span>
      </button>
      <span className="sk-pager-range" aria-live="polite">
        {page + 1} / {pageCount}
      </span>
      <button
        type="button"
        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
        disabled={page + 1 >= pageCount || invoices.isFetching}
        aria-label="Next page"
      >
        <span className="sk-i sk-i-18">chevron_right</span>
      </button>
    </div>
  );

  return (
    <div className="sk-canvas sk-canvas--wq">
      {/* ── Desktop composition ─────────────────────────────── */}
      <div className="sk-desktop-only">
        <PageHeading eyebrow="FINANCE WORKSPACE" title="Invoices" />

        <div className="sk-tabs" role="tablist" aria-label="Accounts payable">
          <div className="sk-tab-group sk-tab-group--4">
            {AP_TABS.map((t) => (
              <Link
                key={t.key}
                href={t.href}
                role="tab"
                aria-selected={false}
                className="sk-tab"
              >
                {t.label}
              </Link>
            ))}
          </div>
          <span className="sk-tabs-note">Every invoice in the current workspace</span>
        </div>

        {summary.isLoading ? (
          <div className="sk-kpis" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="sk-card">
                <div className="sk-skeleton" style={{ height: 14, width: "55%" }} />
                <div className="sk-skeleton" style={{ height: 26, width: "70%", marginTop: 10 }} />
              </div>
            ))}
          </div>
        ) : summary.isError || summaryMalformed ? (
          <div className="sk-card sk-chart-empty" role="alert">
            AP totals could not be loaded.
            <button type="button" className="sk-btn sk-btn--secondary" onClick={() => void summary.refetch()}>
              <span className="sk-i sk-i-16">refresh</span>
              Retry
            </button>
          </div>
        ) : (
          <div className="sk-kpis">
            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Open invoices</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{count(summaryValue?.open_invoices)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon">
                  <span className="sk-i">receipt_long</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>{hasFilters ? "Matching filters" : "Current workspace"}</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Overdue</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{overdueCount === undefined ? "—" : count(overdueCount)}</span>
                  </div>
                </div>
                <div
                  className="sk-kpi-icon"
                  style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}
                >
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
                    <span className="sk-amount-lg">{amount(summaryValue?.open_amount, summaryCurrency)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon">
                  <span className="sk-i">account_balance_wallet</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>{`${summaryCurrency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Overdue balance</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{amount(summaryValue?.overdue_amount, summaryCurrency)}</span>
                  </div>
                </div>
                <div
                  className="sk-kpi-icon"
                  style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}
                >
                  <span className="sk-i">timeline</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <span>{`${summaryCurrency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span>
              </div>
            </div>
          </div>
        )}

        <div className="sk-wq-row">
          <section
            className="sk-card sk-chart-card"
            aria-label={`Payables by month — billed and paid${summaryCurrency ? `, ${summaryCurrency}` : ""}`}
          >
            <div className="sk-chart-head">
              <div>
                <div className="sk-chart-title">Payables by month</div>
                <div className="sk-chart-legend">
                  Billed
                  <span className="sk-chart-dot sk-chart-dot--paid" aria-hidden="true" />
                  Paid{summaryCurrency ? ` · ${summaryCurrency}` : ""}
                </div>
              </div>
              <span className="sk-chart-period">Monthly</span>
            </div>
            <div className="sk-chart-body">
              {summary.isLoading ? (
                <div className="sk-skeleton" style={{ height: "100%" }} />
              ) : summary.isError || monthsMalformed ? (
                <div className="sk-chart-empty">Payables history could not be loaded.</div>
              ) : series.length === 0 ? (
                <div className="sk-chart-empty">
                  No payables history yet. Monthly billed and paid totals appear once invoices are dated in a period.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e6ecf7" />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 9, fill: "#546484" }}
                      axisLine={false}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fontSize: 9, fill: "#546484" }}
                      axisLine={false}
                      tickLine={false}
                      width={78}
                      tickFormatter={(v: number) => compactMoney(v, summaryCurrency)}
                    />
                    <Area
                      type="monotone"
                      dataKey="billed"
                      name="Billed"
                      stroke="var(--sk-accent)"
                      strokeWidth={2}
                      fill="none"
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
            {invoices.isLoading ? (
              <div className="sk-skeleton" style={{ height: 60 }} />
            ) : nextToReview ? (
              <>
                <span className="sk-next-vendor">{nextToReview.vendor_name || "Unknown supplier"}</span>
                <span className="sk-next-ref">
                  {nextToReview.invoice_number || "No invoice number"} ·{" "}
                  {money(
                    nextToReview.reporting_amount ?? nextToReview.amount,
                    nextToReview.reporting_currency ?? nextToReview.currency,
                  )}
                </span>
                <span className={`sk-mobile-badge sk-mobile-badge--${statusMeta(nextToReview.status).tone === "error" ? "error" : statusMeta(nextToReview.status).tone === "warn" ? "warn" : "ok"}`}>
                  {statusMeta(nextToReview.status).label}
                </span>
                <Link
                  href={`/dashboard/document/${nextToReview.document_id}/ap-processing`}
                  className="sk-btn sk-btn--primary"
                >
                  Review invoice
                  <span aria-hidden="true" className="sk-i sk-i-18">
                    arrow_forward
                  </span>
                </Link>
              </>
            ) : (
              <span className="sk-next-empty">Nothing is waiting for review in this queue.</span>
            )}
          </aside>
        </div>

        <section className="sk-panel sk-table-card" aria-label="Invoice work list">
          <div className="sk-worklist-head">
            <span className="sk-worklist-title">Work list</span>
            <span className="sk-result-count">
              {total == null ? "—" : `${count(total)} matching`}
            </span>
          </div>

          {filtersNode}

          <div className="sk-table-scroll">
            <table className="sk-table">
              <colgroup>
                <col style={{ width: "25%" }} />
                <col style={{ width: "15%" }} />
                <col style={{ width: "12%" }} />
                <col style={{ width: "17%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "9%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="sk-th-vendor" scope="col">Supplier</th>
                  <th className="sk-th-invoice" scope="col">Invoice #</th>
                  <th className="sk-th-date" scope="col">Due</th>
                  <th className="sk-th-amount" scope="col">Amount</th>
                  <th className="sk-th-status" scope="col">Status</th>
                  <th className="sk-th-priority" scope="col">Priority</th>
                  <th className="sk-th-action" scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {invoices.isLoading
                  ? [0, 1, 2, 3, 4].map((i) => (
                      <tr key={`skeleton-${i}`}>
                        <td colSpan={7}>
                          <div className="sk-skeleton" style={{ width: `${52 + ((i * 9) % 30)}%` }} />
                        </td>
                      </tr>
                    ))
                  : null}

                {invoices.isError ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="sk-state" role="alert">
                        <div className="sk-state-icon sk-state-icon--error">
                          <span className="sk-i">cloud_off</span>
                        </div>
                        <div className="sk-state-title">Invoices could not be loaded</div>
                        <div className="sk-state-body">
                          The invoice service did not answer. No figure on this screen changed.
                        </div>
                        <button
                          type="button"
                          className="sk-btn sk-btn--primary"
                          onClick={() => void invoices.refetch()}
                        >
                          <span className="sk-i sk-i-16">refresh</span>
                          Retry
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!invoices.isLoading && !invoices.isError && windowMissing ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="sk-state">
                        <div className="sk-state-icon">
                          <span className="sk-i">inbox</span>
                        </div>
                        <div className="sk-state-title">This page is no longer in range</div>
                        <div className="sk-state-body">{count(total)} invoices match, so the list is shorter than this page.</div>
                        <button type="button" className="sk-btn sk-btn--primary" onClick={() => setPage(0)}>
                          <span className="sk-i sk-i-16">restart_alt</span>
                          First page
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!invoices.isLoading && !invoices.isError && !windowMissing && rows.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="sk-state">
                        <div className="sk-state-icon">
                          <span className="sk-i">inbox</span>
                        </div>
                        <div className="sk-state-title">
                          {hasFilters ? "No invoices match these filters" : "Nothing open right now"}
                        </div>
                        <div className="sk-state-body">
                          {hasFilters
                            ? "Widen the date range, change the status or clear a filter."
                            : "New invoices appear here as soon as they are received."}
                        </div>
                        {hasFilters ? (
                          <button type="button" className="sk-btn sk-btn--secondary" onClick={resetFilters}>
                            <span className="sk-i sk-i-16">restart_alt</span>
                            Reset filters
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!invoices.isLoading && !invoices.isError
                  ? rows.map((row) => {
                      const meta = statusMeta(row.status);
                      const overdue = row.status === "overdue";
                      const showReporting =
                        row.reporting_amount != null &&
                        (row.reporting_currency ?? row.currency) !== row.currency;
                      return (
                        <tr key={row.id}>
                          <td>
                            <div className={styles.vendorCell}>
                              <span className="sk-vendor-mark" aria-hidden="true">
                                {initials(row.vendor_name || "") || "AP"}
                              </span>
                              <span className="sk-vendor-text">
                                <span className={`sk-vendor-name ${styles.vendorName}`}>
                                  {row.vendor_name || "Unknown supplier"}
                                </span>
                                <span className="sk-vendor-meta">
                                  {row.tags.length > 0 ? row.tags.slice(0, 2).join(" · ") : `Issued ${fmtDate(row.issue_date)}`}
                                </span>
                              </span>
                            </div>
                          </td>
                          <td>
                            <span className={`sk-invoice-num ${styles.invoiceNumber}`}>
                              {row.invoice_number || "No invoice number"}
                            </span>
                          </td>
                          <td>
                            {overdue ? (
                              <span className="sk-due-overdue">
                                <span className="sk-i sk-i-14">warning</span>
                                {fmtDate(row.due_date)} · Overdue
                              </span>
                            ) : (
                              <span className="sk-due-date">{fmtDate(row.due_date)}</span>
                            )}
                          </td>
                          <td className={`sk-amount ${styles.amountCell}`}>
                            {money(
                              row.reporting_amount ?? row.amount,
                              row.reporting_currency ?? row.currency,
                            )}
                            {showReporting ? (
                              <span className={styles.reportingNote}>
                                {money(row.amount, row.currency)} original
                              </span>
                            ) : null}
                          </td>
                          <td>
                            <span className={`sk-badge sk-badge--${meta.tone === "ok" ? "ok" : meta.tone === "warn" ? "warn" : meta.tone === "error" ? "error" : meta.tone === "primary" ? "primary" : "neutral"}`}>
                              {meta.label}
                            </span>
                          </td>
                          <td>
                            <span className={`sk-prio sk-prio--${row.priority}`}>{row.priority}</span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="sk-action-link"
                              onClick={() => setPreviewId(row.id)}
                              aria-label={`Preview invoice ${row.invoice_number || row.id}`}
                            >
                              Preview
                            </button>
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
                  {total === 0 || total == null ? 0 : page * PAGE_SIZE + 1}–
                  {total == null ? 0 : count(Math.min(total, page * PAGE_SIZE + rows.length))}
                </strong>{" "}
                of <strong style={{ color: "var(--sk-on-surface)" }}>{total == null ? "—" : count(total)}</strong>{" "}
                invoices
              </span>
            </div>
            {pager}
          </div>
        </section>
      </div>

      {/* ── Mobile composition ──────────────────────────────── */}
      <div className="sk-mobile-only">
        <div className="sk-mobile-head">
          <h1 className="sk-headline-md">Invoices</h1>
        </div>

        <div className="sk-mobile-tabs" role="tablist" aria-label="Accounts payable">
          {AP_TABS.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              role="tab"
              aria-selected={false}
              className="sk-tab"
            >
              {t.label}
            </Link>
          ))}
        </div>

        {summary.isLoading ? (
          <div className="sk-card sk-mobile-kpi">
            <div className="sk-skeleton" style={{ height: 14, width: "55%" }} />
            <div className="sk-skeleton" style={{ height: 24, width: "70%", marginTop: 10 }} />
          </div>
        ) : summary.isError || summaryMalformed ? (
          <div className="sk-card sk-mobile-kpi" role="alert">
            AP totals could not be loaded.
            <button type="button" className="sk-btn sk-btn--secondary" onClick={() => void summary.refetch()}>
              <span className="sk-i sk-i-16">refresh</span>
              Retry
            </button>
          </div>
        ) : (
          <div className="sk-mobile-kpi-pair">
            <section aria-label="Open invoices" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Open invoices</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{count(summaryValue?.open_invoices)}</span>
              </div>
            </section>
            <section aria-label="Overdue" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Overdue</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{overdueCount === undefined ? "—" : count(overdueCount)}</span>
              </div>
            </section>
            <section aria-label="Open payables" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Open payables</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{amount(summaryValue?.open_amount, summaryCurrency)}</span>
              </div>
              <div className="sk-kpi-foot">
                <span>{`${summaryCurrency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span>
              </div>
            </section>
            <section aria-label="Overdue balance" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Overdue balance</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{amount(summaryValue?.overdue_amount, summaryCurrency)}</span>
              </div>
              <div className="sk-kpi-foot">
                <span>{`${summaryCurrency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span>
              </div>
            </section>
          </div>
        )}

        <section className="sk-card sk-chart-card" aria-label="Payables by month">
          <div className="sk-chart-head">
            <div>
              <div className="sk-chart-title">Payables by month</div>
              <div className="sk-chart-legend">
                Billed
                <span className="sk-chart-dot sk-chart-dot--paid" aria-hidden="true" />
                Paid{summaryCurrency ? ` · ${summaryCurrency}` : ""}
              </div>
            </div>
            <span className="sk-chart-period">Monthly</span>
          </div>
          <div className="sk-chart-body">
            {summary.isLoading ? (
              <div className="sk-skeleton" style={{ height: "100%" }} />
            ) : summary.isError || monthsMalformed ? (
              <div className="sk-chart-empty">Payables history could not be loaded.</div>
            ) : series.length === 0 ? (
              <div className="sk-chart-empty">No payables history yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e6ecf7" />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 9, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                  />
                  <YAxis
                    tick={{ fontSize: 9, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    width={78}
                    tickFormatter={(v: number) => compactMoney(v, summaryCurrency)}
                  />
                  <Area
                    type="monotone"
                    dataKey="billed"
                    name="Billed"
                    stroke="var(--sk-accent)"
                    strokeWidth={2}
                    fill="none"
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

        <section className="sk-card sk-worklist-title" aria-label="Invoice work list">
          <div className="sk-worklist-head">
            <span className="sk-worklist-title">Work list</span>
            <span className="sk-result-count">{total == null ? "—" : `${count(total)} matching`}</span>
          </div>

          {mobileFilters}

          <div className="sk-mobile-list">
            {invoices.isLoading ? (
              <div className="sk-mobile-card">
                <div className="sk-skeleton" style={{ width: "60%", height: 14 }} />
                <div className="sk-skeleton" style={{ width: "40%", height: 12, marginTop: 10 }} />
              </div>
            ) : null}

            {invoices.isError ? (
              <div className="sk-state" role="alert">
                <div className="sk-state-icon sk-state-icon--error">
                  <span className="sk-i">cloud_off</span>
                </div>
                <div className="sk-state-title">Invoices could not be loaded</div>
                <button type="button" className="sk-btn sk-btn--primary" onClick={() => void invoices.refetch()}>
                  <span className="sk-i sk-i-16">refresh</span>
                  Retry
                </button>
              </div>
            ) : null}

            {!invoices.isLoading && !invoices.isError && windowMissing ? (
              <div className="sk-state">
                <div className="sk-state-icon">
                  <span className="sk-i">inbox</span>
                </div>
                <div className="sk-state-title">This page is no longer in range</div>
                <button type="button" className="sk-btn sk-btn--primary" onClick={() => setPage(0)}>
                  <span className="sk-i sk-i-16">restart_alt</span>
                  First page
                </button>
              </div>
            ) : null}

            {!invoices.isLoading && !invoices.isError && !windowMissing && rows.length === 0 ? (
              <div className="sk-state">
                <div className="sk-state-icon">
                  <span className="sk-i">inbox</span>
                </div>
                <div className="sk-state-title">
                  {hasFilters ? "No invoices match these filters" : "Nothing open right now"}
                </div>
                <div className="sk-state-body">
                  {hasFilters
                    ? "Widen the date range, change the status or clear a filter."
                    : "New invoices appear here as soon as they are received."}
                </div>
              </div>
            ) : null}

            {!invoices.isLoading && !invoices.isError
              ? rows.map((row) => {
                  const meta = statusMeta(row.status);
                  return (
                    <button
                      type="button"
                      key={row.id}
                      className="sk-mobile-card"
                      onClick={() => setPreviewId(row.id)}
                      aria-label={`Preview invoice ${row.invoice_number || row.id}`}
                    >
                      <div className="sk-mobile-card-top">
                        <span className="sk-mobile-vendor">{row.vendor_name || "Unknown supplier"}</span>
                        <span className="sk-mobile-amount">
                          {money(
                            row.reporting_amount ?? row.amount,
                            row.reporting_currency ?? row.currency,
                          )}
                        </span>
                      </div>
                      <div className="sk-mobile-card-meta">
                        <span>{row.invoice_number || "No invoice number"}</span>
                        <span>Due {fmtDate(row.due_date)}</span>
                      </div>
                      <div className="sk-mobile-card-foot">
                        <div className="sk-mobile-badges">
                          <span
                            className={`sk-mobile-badge sk-mobile-badge--${meta.tone === "error" ? "error" : meta.tone === "warn" ? "warn" : "ok"}`}
                          >
                            {meta.label}
                          </span>
                          <span className="sk-mobile-badge sk-mobile-badge--stage">{row.priority}</span>
                        </div>
                        <span className="sk-i sk-i-chev" aria-hidden="true">
                          chevron_right
                        </span>
                      </div>
                    </button>
                  );
                })
              : null}
          </div>

          <div className="sk-table-foot">
            <div className="sk-foot-left">
              <span>
                Showing{" "}
                <strong style={{ color: "var(--sk-on-surface)" }}>
                  {total === 0 || total == null ? 0 : page * PAGE_SIZE + 1}–
                  {total == null ? 0 : count(Math.min(total, page * PAGE_SIZE + rows.length))}
                </strong>{" "}
                of <strong style={{ color: "var(--sk-on-surface)" }}>{total == null ? "—" : count(total)}</strong>
              </span>
            </div>
            {pager}
          </div>
        </section>
      </div>

      {previewInvoice && <InvoicePreviewDrawer invoice={previewInvoice} onClose={() => setPreviewId(null)} />}
    </div>
  );
}

function InvoicePreviewDrawer({ invoice, onClose }: { invoice: APInvoiceRow; onClose: () => void }) {
  // Coding approval has one authoritative screen: AP processing, where the invoice lines, the
  // permission and the MFA state are all present. A second "Approve" here would bypass that.
  const meta = statusMeta(invoice.status);
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Invoice preview"
      >
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">Invoice preview</div>
            <h2 className="serif">{invoice.vendor_name || "Unknown supplier"}</h2>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Close preview">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-amount">
          {money(invoice.reporting_amount ?? invoice.amount, invoice.reporting_currency ?? invoice.currency)}
          {invoice.reporting_currency && invoice.reporting_currency !== invoice.currency && (
            <span className="drawer-amount-note">
              Original: {money(invoice.amount, invoice.currency)} · FX {invoice.fx_rate?.toFixed(6) ?? "—"} on{" "}
              {fmtDate(invoice.fx_rate_date)}
            </span>
          )}
        </div>

        <div className="drawer-grid">
          <div>
            <span className="muted">Invoice #</span>
            <strong>{invoice.invoice_number || "—"}</strong>
          </div>
          <div>
            <span className="muted">Status</span>
            <span className={`sk-badge sk-badge--${meta.tone === "ok" ? "ok" : meta.tone === "warn" ? "warn" : meta.tone === "error" ? "error" : meta.tone === "primary" ? "primary" : "neutral"}`}>
              {meta.label}
            </span>
          </div>
          <div>
            <span className="muted">Priority</span>
            <span className={`sk-prio sk-prio--${invoice.priority}`}>{invoice.priority}</span>
          </div>
          <div>
            <span className="muted">Health score</span>
            <strong>
              {invoice.health_score ?? "—"}
              {invoice.health_score ? "/100" : ""}
            </strong>
          </div>
          <div>
            <span className="muted">Issued</span>
            <strong>{fmtDate(invoice.issue_date)}</strong>
          </div>
          <div>
            <span className="muted">Due</span>
            <strong>{fmtDate(invoice.due_date)}</strong>
          </div>
        </div>

        {invoice.tags.length > 0 && (
          <div className="drawer-tags">
            {invoice.tags.map((t) => (
              <span key={t} className="ap-tag">
                <Tag size={10} />
                {t}
              </span>
            ))}
          </div>
        )}

        {invoice.risk_level && (
          <div className={`drawer-risk-note ${invoice.risk_level}`}>
            {invoice.risk_level === "low" ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
            {invoice.risk_level === "low"
              ? "Low risk. Verification passed cleanly."
              : `${invoice.risk_level === "high" ? "High" : "Medium"} risk. Worth a look before approving.`}
          </div>
        )}

        <div className="drawer-actions">
          <Link href={`/dashboard/document/${invoice.document_id}?ap=1`} className="btn-primary">
            Select for AP <ArrowRight size={13} />
          </Link>
          <Link href={`/dashboard/document/${invoice.document_id}`} className="btn-secondary">
            Full document <ExternalLink size={13} />
          </Link>
          <Link href={`/dashboard/document/${invoice.document_id}/ap-processing`} className="btn-secondary">
            Review coding <ArrowRight size={13} />
          </Link>
        </div>
      </aside>
    </div>
  );
}
