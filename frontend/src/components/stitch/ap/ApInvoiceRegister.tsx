"use client";
// AP control center — /dashboard/ap
// Totals, trend charts, top vendors by risk, and the working invoice queue.
// See BACKEND_INTEGRATION_AP_DASHBOARD.md for the endpoints this reads.

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight, Building2, FileStack, Wallet,
  Clock3, X, Search, RotateCcw, ChevronRight, ShieldAlert, ShieldCheck, ExternalLink,
  CalendarDays, Tag, CheckCircle2,
} from "lucide-react";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell, LineChart,
} from "recharts";
import { useAPSummary, useAPInvoices, useTopVendors } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import type { APDashboardFilters, APInvoiceRow, InvoiceStatusFilter } from "@/api/ap";
import PageHeading from "@/components/stitch/PageHeading";
import { compactMoney, money, shortDate } from "@/lib/money";

/**
 * Chart colours are semantic tokens, never literals: the theme layer
 * (`src/styles/design-tokens.css`) owns every colour this screen draws, so the
 * charts follow the same blue-and-white system as the rest of the product.
 */
const CHART_ACCENT = "var(--accent-primary)";
const CHART_SECONDARY = "var(--ink-secondary)";
const CHART_GRID = "var(--border-subtle)";
const CHART_BAR = "var(--surface-sunken)";
const CHART_TOOLTIP = "var(--surface-raised)";
const CHART_SERIES = [
  "var(--accent-primary)",
  "var(--ink-secondary)",
  "var(--accent-hover)",
  "var(--border-strong)",
  "var(--ink-primary)",
];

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

/** Amounts render through the shared formatter; an unreported currency is
 *  labelled, never guessed as USD (see `src/lib/money.ts`). */
function amount(n: number | null | undefined, currency?: string | null) {
  return money(n, currency, { maximumFractionDigits: 0 });
}

const fmtDate = shortDate;

const emptyFilters: APDashboardFilters = {};

export default function APDashboardPage() {
  const activeWorkspace = useAppStore((s) => s.activeWorkspace);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [filters, setFilters] = useState<APDashboardFilters>(emptyFilters);
  const [pendingSearch, setPendingSearch] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);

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

  const effectiveFilters = useMemo(() => ({
    ...filters,
    status: urlStatus || undefined,
    reporting_currency: filters.reporting_currency ?? activeWorkspace?.currency.toUpperCase(),
  }), [filters, urlStatus, activeWorkspace?.currency]);

  const summary = useAPSummary(effectiveFilters);
  const invoices = useAPInvoices({ ...effectiveFilters, limit: 25 });
  const topVendors = useTopVendors(effectiveFilters);

  const hasFilters =
    Object.entries(filters).some(([key, v]) => key !== "reporting_currency" && !!v) || !!urlStatus;

  /** Writes the URL and lets the derived `effectiveFilters` drive the query. */
  function writeStatus(value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set("status", value);
    else next.delete("status");
    const query = next.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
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
    [invoices.data, previewId]
  );

  return (
    <div className="sk-canvas sk-canvas--wq">
      {/* Header */}
      <div className="sk-page-head-block">
        <PageHeading
          eyebrow="FINANCE WORKSPACE"
          title="AP control center"
          note="Every vendor balance, every open invoice, and what needs a decision today, all in one place."
        />
        <div className="sk-tabs" role="tablist" aria-label="Accounts payable">
          <div className="sk-tab-group" style={{ gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>
            <Link href="/dashboard/ap" className="sk-tab sk-tab--active" role="tab" aria-selected="true">Overview</Link>
            <Link href="/dashboard/ap/aging" className="sk-tab" role="tab" aria-selected="false">Aging</Link>
            <Link href="/dashboard/ap/exceptions" className="sk-tab" role="tab" aria-selected="false">Exceptions</Link>
            <Link href="/dashboard/ap/payments" className="sk-tab" role="tab" aria-selected="false">Payments</Link>
            <Link href="/dashboard/settings/ap-rules" className="sk-tab" role="tab" aria-selected="false">AP settings</Link>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="ap-filters sk-card">
        <form className="ap-filter-search" onSubmit={submitSearch}>
          <Search size={14} />
          <input
            type="text"
            placeholder="Search vendor or invoice number"
            value={pendingSearch}
            onChange={(e) => setPendingSearch(e.target.value)}
          />
        </form>
        <div className="ap-filter-field">
          <CalendarDays size={13} />
          <input type="date" value={filters.date_from ?? ""} onChange={(e) => updateFilter("date_from", e.target.value)} aria-label="From date" />
        </div>
        <span className="ap-filter-sep">to</span>
        <div className="ap-filter-field">
          <CalendarDays size={13} />
          <input type="date" value={filters.date_to ?? ""} onChange={(e) => updateFilter("date_to", e.target.value)} aria-label="To date" />
        </div>
        <select className="ap-filter-select" value={urlStatus} onChange={(e) => updateFilter("status", e.target.value as InvoiceStatusFilter)}>
          {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select className="ap-filter-select" value={filters.priority ?? ""} onChange={(e) => updateFilter("priority", e.target.value as APDashboardFilters["priority"])}>
          {PRIORITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select className="ap-filter-select ap-currency-select" value={filters.reporting_currency ?? activeWorkspace?.currency?.toUpperCase() ?? ""} onChange={(e) => updateFilter("reporting_currency", e.target.value)} aria-label="Reporting currency">
          <option value="">Workspace currency</option>
          {Array.from(new Set([activeWorkspace?.currency?.toUpperCase(), ...(summary.data?.by_currency?.map((x) => x.currency) ?? [])].filter(Boolean) as string[])).map((currency) => (
            <option key={currency} value={currency}>{currency} · Reporting</option>
          ))}
        </select>
        <select className="ap-filter-select" value={filters.currency ?? ""} onChange={(e) => updateFilter("currency", e.target.value)} aria-label="Transaction currency">
          <option value="">All uploaded currencies</option>
          {(summary.data?.by_currency ?? []).map((item) => (
            <option key={item.currency} value={item.currency}>{item.currency} · Original</option>
          ))}
        </select>
        <div className="ap-currency-note">Invoice currency is always preserved</div>
        <button type="button" className="ap-filter-reset" onClick={resetFilters} disabled={!hasFilters}>
          <RotateCcw size={13} /> Reset
        </button>
      </div>

      {/* Totals */}
      {summary.isLoading ? (
        <ApLoading label="Loading AP totals…" />
      ) : summary.isError ? (
        <ApError title="Couldn't load AP totals" onRetry={summary.refetch} />
      ) : (
        <div className="sk-kpis">
          <ApMetric icon={<Building2 />} label="Total vendors" value={summary.data?.total_vendors ?? "—"} />
          <ApMetric icon={<Building2 />} label="Open vendors" value={summary.data?.open_vendors ?? "—"} />
          <ApMetric icon={<FileStack />} label="Total invoices" value={summary.data?.total_invoices ?? "—"} />
          <ApMetric icon={<FileStack />} label="Open invoices" value={summary.data?.open_invoices ?? "—"} />
          <ApMetric icon={<Wallet />} label="Total billed / paid" value={amount(summary.data?.total_amount, summary.data?.currency)} sub={`${amount(summary.data?.total_paid, summary.data?.currency)} paid`} />
          <ApMetric icon={<Clock3 />} label="Open amount" value={amount(summary.data?.open_amount, summary.data?.currency)} sub={summary.data?.overdue_amount ? `${amount(summary.data.overdue_amount, summary.data.currency)} overdue` : undefined} tone={summary.data?.overdue_amount ? "danger" : undefined} />
        </div>
      )}

      {/* Charts */}
      <div className="ap-chart-grid">
        <div className="sk-card ap-chart-panel wide">
          <div className="ap-chart-head">
            <div>
              <div className="panel-kicker">Trend</div>
              <h2>Payables by month</h2>
            </div>
          </div>
          {summary.isLoading ? (
            <ApLoading label="Loading chart…" />
          ) : summary.isError ? (
            <ApError title="Couldn't load chart data" onRetry={summary.refetch} />
          ) : !summary.data?.payables_by_month?.length ? (
            <ApEmpty title="No billing history yet" message="Payables by month will chart itself in as invoices come through." />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={summary.data.payables_by_month} margin={{ left: -12, right: 8, top: 8 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: CHART_SECONDARY }} axisLine={{ stroke: CHART_GRID }} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: CHART_SECONDARY }} axisLine={false} tickLine={false} width={54} tickFormatter={(v) => compactMoney(v, summary.data?.currency)} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `0.5px solid ${CHART_GRID}`, background: CHART_TOOLTIP, fontSize: 12 }} formatter={(v: number) => amount(v, summary.data?.currency)} />
                <Bar dataKey="billed" name="Billed" fill={CHART_BAR} radius={[4, 4, 0, 0]} barSize={18} />
                <Line type="monotone" dataKey="paid" name="Paid" stroke={CHART_ACCENT} strokeWidth={2} dot={{ r: 3, fill: CHART_ACCENT }} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="sk-card ap-chart-panel">
          <div className="ap-chart-head">
            <div>
              <div className="panel-kicker">Efficiency</div>
              <h2>Payable turnover</h2>
            </div>
            <div className="ap-turnover-value serif">{summary.data?.payable_turnover_days ?? "—"}<span> days</span></div>
          </div>
          {summary.isLoading ? (
            <ApLoading label="Loading chart…" />
          ) : summary.isError ? (
            <ApError title="Couldn't load chart data" onRetry={summary.refetch} />
          ) : !summary.data?.payable_turnover_trend?.length ? (
            <ApEmpty title="No turnover history yet" message="Payable turnover will chart here once there is a closed cycle to measure." />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={summary.data.payable_turnover_trend} margin={{ left: -20, right: 8, top: 8 }}>
                <CartesianGrid stroke={CHART_GRID} vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: CHART_SECONDARY }} axisLine={{ stroke: CHART_GRID }} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: CHART_SECONDARY }} axisLine={false} tickLine={false} width={30} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `0.5px solid ${CHART_GRID}`, background: CHART_TOOLTIP, fontSize: 12 }} />
                <Line type="monotone" dataKey="days" stroke={CHART_ACCENT} strokeWidth={2} dot={{ r: 3, fill: CHART_ACCENT }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="sk-card ap-chart-panel">
          <div className="ap-chart-head">
            <div>
              <div className="panel-kicker">Exposure</div>
              <h2>Payables by currency</h2>
            </div>
          </div>
          {summary.isLoading ? (
            <ApLoading label="Loading chart…" />
          ) : !summary.data?.by_currency?.length ? (
            <ApEmpty title="Single currency" message="Everything so far is in one currency." />
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={summary.data.by_currency} dataKey="amount" nameKey="currency" innerRadius={52} outerRadius={78} paddingAngle={2}>
                  {summary.data.by_currency.map((entry, i) => (
                    <Cell key={entry.currency} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 10, border: `0.5px solid ${CHART_GRID}`, background: CHART_TOOLTIP, fontSize: 12 }} formatter={(v: number, n) => [amount(v, String(n)), String(n)]} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Top vendors */}
      <section className="sk-card panel ap-vendor-panel">
        <div className="panel-head">
          <div>
            <div className="panel-kicker">Concentration</div>
            <h2>Top vendors by balance</h2>
            <p>Current and overdue balance, with a live risk read for each.</p>
          </div>
          <Link href="/dashboard/vendors" className="text-link">All vendors <ArrowRight size={14} /></Link>
        </div>
        {topVendors.isLoading ? (
          <ApLoading label="Loading vendor balances…" />
        ) : topVendors.isError ? (
          <ApError title="Couldn't load vendor balances" onRetry={topVendors.refetch} />
        ) : !topVendors.data?.length ? (
          <ApEmpty title="No vendor balances yet" message="Top vendors will rank themselves here as invoices come in." />
        ) : (
          <div className="top-vendor-list">
            {topVendors.data.map((v) => (
              <Link key={v.vendor_id} href={`/dashboard/vendors/${v.vendor_id}`} className="top-vendor-row">
                <div className="top-vendor-name">{v.vendor_name}</div>
                <div className="top-vendor-balances">
                  <span>{money(v.current_balance, v.currency)} current</span>
                  {v.overdue_balance > 0 && <span className="danger">{money(v.overdue_balance, v.currency)} overdue</span>}
                </div>
                <RiskBar score={v.risk_score} level={v.risk_level} />
                <ChevronRight size={15} className="top-vendor-chevron" />
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Unpaid invoices table */}
      <section className="sk-card panel">
        <div className="panel-head">
          <div>
            <div className="panel-kicker">Queue</div>
            <h2>Open invoices</h2>
            <p>Click any row for a quick preview before you approve it.</p>
          </div>
          <div className="muted">{invoices.data?.total ?? "—"} matching</div>
        </div>

        {invoices.isLoading ? (
          <ApLoading label="Loading invoices…" />
        ) : invoices.isError ? (
          <ApError title="Couldn't load invoices" onRetry={invoices.refetch} />
        ) : !invoices.data?.items.length ? (
          <ApEmpty
            title={hasFilters ? "No invoices match these filters" : "Nothing open right now"}
            message={hasFilters ? "Try widening the date range or clearing a filter." : "Every invoice is settled. New ones will land here as they come in."}
            action={hasFilters ? <button className="sk-btn sk-btn--secondary" onClick={resetFilters}><RotateCcw size={13} /> Reset filters</button> : undefined}
          />
        ) : (
          <div className="ap-table">
            <div className="ap-table-head">
              <span>Vendor</span>
              <span>Amount</span>
              <span>Status</span>
              <span>Priority</span>
              <span>Tags</span>
              <span>Issued</span>
              <span>Due</span>
            </div>
            {invoices.data.items.map((row) => (
              <button
                type="button"
                key={row.id}
                className="ap-table-row"
                onClick={() => setPreviewId(row.id)}
              >
                <span className="ap-table-vendor" data-label="Supplier">
                  <span className="sr-only">Supplier</span>
                  <strong>{row.vendor_name || "Unknown supplier"}</strong>
                  <small>{row.invoice_number || "No invoice number"}</small>
                </span>
                <span className="ap-table-amount" data-label="Amount">
                  <span className="sr-only">Amount</span>
                  <strong>{money(row.reporting_amount ?? row.amount, row.reporting_currency ?? row.currency)}</strong>
                  {row.reporting_currency && row.reporting_currency !== row.currency && (
                    <small>{money(row.amount, row.currency)} original</small>
                  )}
                </span>
                <span className="ap-table-status" data-label="Status"><span className="sr-only">Status</span><StatusPill status={row.status} /></span>
                <span className="ap-table-priority" data-label="Priority"><span className="sr-only">Priority</span><PriorityPill priority={row.priority} /></span>
                <span className="ap-table-tags" data-label="Tags">
                  <span className="sr-only">Tags</span>
                  {row.tags.slice(0, 2).map((t) => <span key={t} className="ap-tag"><Tag size={9} />{t}</span>)}
                  {row.tags.length > 2 && <span className="ap-tag muted">+{row.tags.length - 2}</span>}
                </span>
                <span className="ap-table-issued muted" data-label="Issued"><span className="sr-only">Issued</span>{fmtDate(row.issue_date)}</span>
                <span className="ap-table-due muted" data-label="Due"><span className="sr-only">Due</span>{fmtDate(row.due_date)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {previewInvoice && <InvoicePreviewDrawer invoice={previewInvoice} onClose={() => setPreviewId(null)} />}
    </div>
  );
}


function ApLoading({ label }: { label: string }) {
  return <div className="sk-card sk-chart-empty" role="status">{label}<div className="sk-skeleton" style={{ height: 24, width: "60%" }} /></div>;
}
function ApError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return <div className="sk-card sk-chart-empty" role="alert">{title}<button type="button" className="sk-btn sk-btn--secondary" onClick={onRetry}>Retry</button></div>;
}
function ApEmpty({ title, message, action }: { title: string; message: string; action?: React.ReactNode }) {
  return <div className="sk-card sk-attention-card"><div className="sk-attention-title">{title}</div><div className="sk-attention-sub">{message}</div>{action}</div>;
}

/* ── Building blocks ────────────────────────────────────────── */

function ApMetric({
  icon, label, value, sub, tone,
}: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: string; tone?: "warn" | "danger" }) {
  return (
    <div className={`sk-card ap-metric-card${tone ? ` ${tone}` : ""}`}>
      <div className="ap-metric-icon">{icon}</div>
      <div>
        <div className="ap-metric-label">{label}</div>
        <div className="ap-metric-value">{value}</div>
        {sub && <div className="ap-metric-sub">{sub}</div>}
      </div>
    </div>
  );
}

function RiskBar({ score, level }: { score: number; level: "low" | "medium" | "high" }) {
  const tone = level === "high" ? "danger" : level === "medium" ? "warn" : "good";
  return (
    <div className="risk-bar-wrap" title={`Risk score ${score}/100`}>
      <div className="risk-bar-track">
        <div className={`risk-bar-fill ${tone}`} style={{ width: `${Math.min(100, Math.max(4, score))}%` }} />
      </div>
      <span className={`risk-bar-label ${tone}`}>{level}</span>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; tone: string }> = {
    awaiting_approval: { label: "Awaiting approval", tone: "warn" },
    approved: { label: "Approved", tone: "good" },
    match_exception: { label: "Match exception", tone: "danger" },
    coding_exception: { label: "Coding exception", tone: "danger" },
    payment_ready: { label: "Payment ready", tone: "good" },
    overdue: { label: "Overdue", tone: "danger" },
    paid: { label: "Paid", tone: "neutral" },
    rejected: { label: "Rejected", tone: "danger" },
  };
  const m = map[status] || { label: status.replaceAll("_", " "), tone: "neutral" };
  return <span className={`status-pill ${m.tone}`}>{m.label}</span>;
}

function PriorityPill({ priority }: { priority: string }) {
  return <span className={`priority-pill ${priority}`}>{priority}</span>;
}

function InvoicePreviewDrawer({ invoice, onClose }: { invoice: APInvoiceRow; onClose: () => void }) {
  // Coding approval has one authoritative screen: AP processing, where the invoice lines, the
  // permission and the MFA state are all present. A second "Approve" here would bypass that.
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Invoice preview">
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">Invoice preview</div>
            <h2 className="serif">{invoice.vendor_name}</h2>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Close preview"><X size={18} /></button>
        </div>

        <div className="drawer-amount">
          {money(invoice.reporting_amount ?? invoice.amount, invoice.reporting_currency ?? invoice.currency)}
          {invoice.reporting_currency && invoice.reporting_currency !== invoice.currency && (
            <span className="drawer-amount-note">Original: {money(invoice.amount, invoice.currency)} · FX {invoice.fx_rate?.toFixed(6) ?? "—"} on {fmtDate(invoice.fx_rate_date)}</span>
          )}
        </div>

        <div className="drawer-grid">
          <div><span className="muted">Invoice #</span><strong>{invoice.invoice_number || "—"}</strong></div>
          <div><span className="muted">Status</span><StatusPill status={invoice.status} /></div>
          <div><span className="muted">Priority</span><PriorityPill priority={invoice.priority} /></div>
          <div><span className="muted">Health score</span><strong>{invoice.health_score ?? "—"}{invoice.health_score ? "/100" : ""}</strong></div>
          <div><span className="muted">Issued</span><strong>{fmtDate(invoice.issue_date)}</strong></div>
          <div><span className="muted">Due</span><strong>{fmtDate(invoice.due_date)}</strong></div>
        </div>

        {invoice.tags.length > 0 && (
          <div className="drawer-tags">
            {invoice.tags.map((t) => <span key={t} className="ap-tag"><Tag size={10} />{t}</span>)}
          </div>
        )}

        {invoice.risk_level && (
          <div className={`drawer-risk-note ${invoice.risk_level}`}>
            {invoice.risk_level === "low" ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
            {invoice.risk_level === "low" ? "Low risk. Verification passed cleanly." : `${invoice.risk_level === "high" ? "High" : "Medium"} risk. Worth a look before approving.`}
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
