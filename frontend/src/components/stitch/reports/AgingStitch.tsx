"use client";

import "@/app/stitch-features.css";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useAPAging, useAPInvoices, useAPSummary } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import type { AgingBucket, APDashboardFilters } from "@/api/ap";
// The payments family already ships the verified dialog surface (focus trap,
// Escape, focus restore, scroll lock). Reused here rather than reimplemented.
// shortcut: it still lives under `components/stitch/payments`; extract to
// `components/ui` the next time a third family needs it.
import { ModalShell } from "@/components/stitch/payments/payment-dialogs";

const Icon = ({ name, className = "text-[18px]" }: { name: string; className?: string }) => (
  <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{name}</span>
);

const BUCKET_ORDER: AgingBucket["bucket"][] = ["current", "1_30", "31_60", "61_90", "90_plus"];
const BUCKET_BAR: Record<AgingBucket["bucket"], string> = {
  current: "bg-primary-container",
  "1_30": "bg-secondary-container",
  "31_60": "bg-warning-text",
  "61_90": "bg-warning-text",
  "90_plus": "bg-error-text",
};
const BUCKET_DOT: Record<AgingBucket["bucket"], string> = {
  current: "bg-primary-container",
  "1_30": "bg-secondary-container",
  "31_60": "bg-warning-text",
  "61_90": "bg-warning-text",
  "90_plus": "bg-error-text",
};
const BUCKET_CARD_LABEL: Record<AgingBucket["bucket"], string> = {
  current: "Current (0–30 Days)",
  "1_30": "1–30 Days Overdue",
  "31_60": "31–60 Days Overdue",
  "61_90": "61–90 Days Overdue",
  "90_plus": "90+ Days Overdue",
};
const OVERDUE: Set<AgingBucket["bucket"]> = new Set(["1_30", "31_60", "61_90", "90_plus"]);

function money(value: number | null | undefined, currency: string) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value));
  } catch {
    return `${currency} ${Number(value).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
  }
}
function dateLabel(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function validRange(f: APDashboardFilters) {
  return !f.date_from || !f.date_to || f.date_from <= f.date_to;
}
function firstOfLastMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
}
function firstOfLastQuarter() {
  const d = new Date();
  return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1).toISOString().slice(0, 10);
}

export default function AgingStitch() {
  const workspace = useAppStore((s) => s.activeWorkspace);
  const wsCurrency = workspace?.currency?.toUpperCase();
  const [filters, setFilters] = useState<APDashboardFilters>({});
  const [view, setView] = useState<"main" | "delinquency">("main");
  const [exportOpen, setExportOpen] = useState(false);

  const rangeOk = validRange(filters);
  const requestFilters = useMemo(() => ({ ...filters, reporting_currency: filters.reporting_currency || wsCurrency }), [filters, wsCurrency]);
  const currencyOptions = useAPSummary({ date_from: filters.date_from, date_to: filters.date_to });
  const aging = useAPAging(requestFilters, rangeOk);
  const overdueInvoices = useAPInvoices({ ...requestFilters, status: "overdue", limit: 8, sort_by: "due_date", sort_order: "asc" });

  const buckets = aging.data?.buckets ?? [];
  const rows = aging.data?.rows ?? [];
  const bucketMap = new Map(buckets.map((b) => [b.bucket, b]));
  const totalOutstanding = buckets.reduce((t, b) => t + b.amount, 0);
  const overdueTotal = buckets.reduce((t, b) => t + (OVERDUE.has(b.bucket) ? b.amount : 0), 0);
  const overdueCount = buckets.reduce((t, b) => t + (OVERDUE.has(b.bucket) ? b.invoice_count : 0), 0);
  const current = bucketMap.get("current");
  const invoiceCount = buckets.reduce((t, b) => t + b.invoice_count, 0);
  const currency = requestFilters.reporting_currency || currencyOptions.data?.currency || "USD";
  const pct = (amount: number) => (totalOutstanding > 0 ? ((amount / totalOutstanding) * 100).toFixed(1) : "0.0");
  const activeConstraints: { label: string; value: string; clear: () => void }[] = [];
  if (filters.search) activeConstraints.push({ label: "Keyword", value: `"${filters.search}"`, clear: () => setFilters((f) => ({ ...f, search: undefined })) });
  if (filters.reporting_currency) activeConstraints.push({ label: "Currency", value: filters.reporting_currency, clear: () => setFilters((f) => ({ ...f, reporting_currency: undefined })) });
  if (filters.date_from) activeConstraints.push({ label: "From", value: filters.date_from, clear: () => setFilters((f) => ({ ...f, date_from: undefined })) });
  if (filters.date_to) activeConstraints.push({ label: "To", value: filters.date_to, clear: () => setFilters((f) => ({ ...f, date_to: undefined })) });
  const hasFilters = activeConstraints.length > 0;
  const resetFilters = () => setFilters({});
  const currencies = Array.from(new Set([...(currencyOptions.data?.by_currency.map((c) => c.currency) ?? []), ...(filters.reporting_currency ? [filters.reporting_currency] : [])]));

  const state = !rangeOk ? "range-error" : aging.isLoading ? "loading" : aging.isError ? "error" : totalOutstanding <= 0 ? "empty" : "ready";

  return (
    <div className="sf-frame">
      {/* The shell owns the page <main>; a second landmark would nest. */}
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-space-lg space-y-space-lg">
          {/* ── Mobile composition (8656 Mobile AP Aging — Outstanding Balance, <1024px) ── */}
          <div className="lg:hidden flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <Link href="/dashboard/ap" aria-label="Back" className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-on-surface"><Icon name="arrow_back" /></Link>
                <h1 className="font-title-md text-title-md text-on-surface font-bold tracking-tight">Aging</h1>
              </div>
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface-container-low text-text-secondary font-label-sm text-label-sm">Live API data</span>
            </div>

            <section aria-label="Aging filters" className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-label-sm text-label-sm text-text-secondary mb-1" htmlFor="m-aging-date">Date range</label>
                <div className="relative">
                  <select id="m-aging-date" value={filters.date_from ? "custom" : ""} onChange={(e) => { const v = e.target.value; setFilters((f) => ({ ...f, date_from: v === "month_end" ? firstOfLastMonth() : v === "quarter_end" ? firstOfLastQuarter() : undefined })); }} className="w-full min-h-[44px] bg-surface-white border border-border-strong rounded-lg px-3 pr-8 font-body-md text-body-md text-on-surface appearance-none">
                    <option value="">As of today</option>
                    <option value="month_end">Last month end</option>
                    <option value="quarter_end">Last quarter end</option>
                  </select>
                  <Icon name="expand_more" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-text-secondary text-[20px]" />
                </div>
              </div>
              <div>
                <label className="block font-label-sm text-label-sm text-text-secondary mb-1" htmlFor="m-aging-currency">Currency</label>
                <div className="relative">
                  <select id="m-aging-currency" value={filters.reporting_currency ?? ""} onChange={(e) => setFilters((f) => ({ ...f, reporting_currency: e.target.value || undefined }))} className="w-full min-h-[44px] bg-surface-white border border-border-strong rounded-lg px-3 pr-8 font-body-md text-body-md text-on-surface appearance-none">
                    <option value="">Reporting currency</option>
                    {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <Icon name="expand_more" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-text-secondary text-[20px]" />
                </div>
              </div>
            </section>

            {state === "range-error" && <div role="alert" className="bg-error-bg text-error-text rounded-xl p-3.5 font-body-sm text-body-sm">Invoice date start must be on or before the end date.</div>}

            <section aria-label="Outstanding balance summary" className="grid grid-cols-2 gap-3">
              <div className="bg-surface-white border border-border-subtle rounded-xl p-3.5 shadow-sm">
                <p className="font-label-sm text-label-sm text-text-secondary uppercase">Total Open Balance</p>
                <p className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums mt-1">{state === "ready" ? money(totalOutstanding, currency) : "—"}</p>
                <p className="font-body-sm text-body-sm text-text-secondary mt-1">Derived from aging buckets</p>
              </div>
              <div className="bg-surface-white border border-border-subtle rounded-xl p-3.5 shadow-sm">
                <p className="font-label-sm text-label-sm text-text-secondary uppercase">Past-Due Balance</p>
                <p className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums mt-1">{state === "ready" ? money(overdueTotal, currency) : "—"}</p>
                <p className="font-body-sm text-body-sm text-text-secondary mt-1">Derived from aging buckets</p>
              </div>
            </section>

            <section aria-label="Aging Distribution" className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-title-md text-title-md text-on-surface">Aging Distribution</h2>
                <span className="font-label-sm text-label-sm text-text-secondary">5 buckets</span>
              </div>
              {state === "loading" ? (
                <div className="space-y-2.5" aria-label="Loading state">
                  <div className="flex items-center justify-between mb-1"><span className="font-label-sm text-label-sm text-text-secondary uppercase">Loading state</span><span className="font-body-sm text-body-sm text-text-secondary">Fetching aging buckets</span></div>
                  <div className="h-4 w-2/3 rounded bg-surface-container-low sf-pulse" />
                  <div className="h-4 w-full rounded bg-surface-container-low sf-pulse" />
                  <div className="h-4 w-5/6 rounded bg-surface-container-low sf-pulse" />
                </div>
              ) : state === "error" ? (
                <div role="alert" className="font-body-md text-body-md text-error-text">Unable to load aging buckets. <button type="button" onClick={() => aging.refetch()} className="underline">Retry</button></div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  {BUCKET_ORDER.map((key) => {
                    const b = bucketMap.get(key);
                    const label = key === "1_30" ? "1–30" : key === "31_60" ? "31–60" : key === "61_90" ? "61–90" : key === "90_plus" ? "90+" : "Current";
                    return (
                      <div key={key} className="py-2.5 flex items-center justify-between min-h-[44px]">
                        <span className="font-title-sm text-title-sm text-on-surface">{label}</span>
                        <div className="text-right">
                          <p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{b ? money(b.amount, currency) : "—"}</p>
                          <p className="font-body-sm text-body-sm text-text-secondary tabular-nums">{b ? `${b.invoice_count} invoices` : "— invoices"}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section aria-label="Supplier Aging Breakdown" className="space-y-3">
              <h2 className="font-title-md text-title-md text-on-surface">Supplier Aging Breakdown</h2>
              {state === "empty" && (
                <div aria-label="Empty state" className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-surface-container-low flex items-center justify-center shrink-0 text-text-secondary"><Icon name="inbox" /></div>
                  <div><p className="font-label-sm text-label-sm text-text-secondary uppercase">Empty state</p><p className="font-body-md text-body-md text-on-surface mt-0.5">No open aging balances for selected filters</p></div>
                </div>
              )}
              {state !== "ready" && state !== "empty" && (
                <div className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm font-body-md text-body-md text-text-secondary">{state === "loading" ? "Fetching supplier aging rows…" : state === "error" ? "Supplier aging rows are unavailable." : "Adjust the date range to load supplier aging rows."}</div>
              )}
              {rows.map((r) => (
                <div key={r.vendor_id} className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm space-y-3">
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-border-subtle">
                    <div><p className="font-label-sm text-label-sm text-text-secondary uppercase">Vendor Name</p><p className="font-title-sm text-title-sm text-on-surface mt-0.5">{r.vendor_name}</p></div>
                    <div className="text-right"><p className="font-label-sm text-label-sm text-text-secondary uppercase">Total</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums mt-0.5">{money(r.total, currency)}</p></div>
                  </div>
                  <div className="grid grid-cols-3 gap-x-3 gap-y-2">
                    <div><p className="font-label-sm text-label-sm text-text-secondary">Current</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{money(r.current, currency)}</p></div>
                    <div><p className="font-label-sm text-label-sm text-text-secondary">1–30</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{money(r.d1_30, currency)}</p></div>
                    <div><p className="font-label-sm text-label-sm text-text-secondary">31–60</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{money(r.d31_60, currency)}</p></div>
                    <div><p className="font-label-sm text-label-sm text-text-secondary">61–90</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{money(r.d61_90, currency)}</p></div>
                    <div><p className="font-label-sm text-label-sm text-text-secondary">90+</p><p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums">{money(r.d90_plus, currency)}</p></div>
                  </div>
                </div>
              ))}
            </section>
          </div>

          {/* ── Desktop composition (AP Reports & Aging Insights reference) ── */}
          <div className="hidden lg:flex flex-col gap-space-lg">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-col gap-1">
                <nav className="flex items-center gap-2 font-label-md text-label-md text-text-secondary" aria-label="Breadcrumb">
                  <span>Operations</span><Icon name="chevron_right" className="text-[14px]" /><span>Reports</span><Icon name="chevron_right" className="text-[14px]" /><span className="font-title-sm text-title-sm text-primary">AP Aging &amp; Cash Commitments</span>
                </nav>
                <div className="flex flex-wrap items-center gap-3 mt-1">
                  <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">AP Aging &amp; Working Capital Insights</h1>
                  <div className="flex items-center gap-2">
                    <span className="bg-surface-container text-primary font-label-sm text-label-sm px-2.5 py-1 rounded-full flex items-center gap-1"><Icon name="info" className="text-[14px]" /> Live API data</span>
                    <span className="bg-success-bg text-success-text font-label-sm text-label-sm px-2.5 py-1 rounded-full flex items-center gap-1"><Icon name="sync" className="text-[14px]" /> Reporting currency {currency}</span>
                  </div>
                </div>
                <p className="font-body-md text-body-md text-text-secondary max-w-4xl">Consolidated accounts payable aging breakdown and supplier liability concentration from the workspace aging read model.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-center">
                <div className="flex items-center gap-2 bg-surface-white px-3 py-2 rounded-lg shadow-sm"><Icon name="event_repeat" className="text-text-secondary" /><span className="font-body-sm text-body-sm text-text-secondary">As of: <strong className="text-on-surface">{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</strong></span></div>
                <button type="button" disabled title="Scheduled report snapshots are not an approved backend capability." className="h-10 px-3 rounded-lg bg-surface-white text-text-secondary font-title-sm text-title-sm shadow-sm flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="schedule" /> Schedule Snapshot</button>
                <button type="button" data-anchor="aging-export-open" onClick={() => setExportOpen(true)} className="h-10 px-3 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm shadow-sm flex items-center gap-2"><Icon name="file_download" /> Export Aging Report</button>
              </div>
            </div>

            {/* Filter bar */}
            <div className="bg-surface-white rounded-xl shadow-sm p-4 flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 font-label-sm text-label-sm text-text-secondary uppercase">Search supplier / invoice
                <input type="search" data-anchor="aging-search" value={filters.search ?? ""} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value || undefined }))} placeholder="Search returned aging data" className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface normal-case" />
              </label>
              <label className="flex flex-col gap-1 font-label-sm text-label-sm text-text-secondary uppercase">Invoice date from
                <input type="date" value={filters.date_from ?? ""} onChange={(e) => setFilters((f) => ({ ...f, date_from: e.target.value || undefined }))} className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface normal-case" />
              </label>
              <label className="flex flex-col gap-1 font-label-sm text-label-sm text-text-secondary uppercase">Invoice date to
                <input type="date" value={filters.date_to ?? ""} onChange={(e) => setFilters((f) => ({ ...f, date_to: e.target.value || undefined }))} className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface normal-case" />
              </label>
              <label className="flex flex-col gap-1 font-label-sm text-label-sm text-text-secondary uppercase">Reporting currency
                <select value={filters.reporting_currency ?? ""} onChange={(e) => setFilters((f) => ({ ...f, reporting_currency: e.target.value || undefined }))} className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface normal-case">
                  <option value="">Workspace default ({wsCurrency || "—"})</option>{currencies.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              {hasFilters && <button type="button" onClick={resetFilters} className="h-10 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm flex items-center gap-2"><Icon name="restart_alt" /> Reset All Filters</button>}
              {view === "main" ? (
                <button type="button" data-anchor="aging-delinquency" onClick={() => setView("delinquency")} className="h-10 px-3 rounded-lg bg-surface-container-low text-primary font-title-sm text-title-sm flex items-center gap-2 ml-auto"><Icon name="warning_amber" /> Delinquency deep-dive</button>
              ) : (
                <button type="button" data-anchor="aging-main" onClick={() => setView("main")} className="h-10 px-3 rounded-lg bg-surface-container-low text-on-primary font-title-sm text-title-sm flex items-center gap-2 ml-auto"><Icon name="arrow_back" /> Back to Consolidated Aging</button>
              )}
            </div>

            {state === "range-error" && <div role="alert" className="bg-error-bg text-error-text rounded-xl p-4 font-body-md text-body-md">Invoice date start must be on or before the end date.</div>}
            {state === "loading" && <div className="bg-surface-white rounded-xl shadow-sm p-8 text-center font-body-md text-body-md text-text-secondary flex items-center justify-center gap-2"><Icon name="progress_activity" className="sf-pulse" /> Loading aging buckets…</div>}
            {state === "error" && (
              <div role="alert" className="bg-error-bg text-error-text rounded-xl p-6 flex flex-col items-center gap-3">
                <Icon name="error_outline" className="text-[28px]" />
                <div className="font-title-md text-title-md">Aging data couldn&rsquo;t load</div>
                <p className="font-body-md text-body-md">Check the filters or reporting currency, then retry.</p>
                <button type="button" onClick={() => aging.refetch()} className="h-10 px-4 rounded-lg bg-surface-white text-on-surface font-title-sm text-title-sm">Retry</button>
              </div>
            )}

            {state === "empty" && (
              <div className="flex flex-col gap-space-lg">
                <div className="grid grid-cols-4 gap-space-md">
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Total outstanding payables</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface mt-1">{money(0, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">0 matching supplier vouchers</div></div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Current / not yet due</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface mt-1">{money(0, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">0.0% of scope</div></div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Overdue payables (all tiers)</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface mt-1">{money(0, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">0 vouchers</div></div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Active filters</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface mt-1">{activeConstraints.length}</div><div className="font-body-sm text-body-sm text-text-secondary">parameters</div></div>
                </div>
                <div className="bg-surface-white rounded-xl shadow-sm p-space-lg flex flex-col items-center text-center gap-3">
                  <Icon name="filter_alt_off" className="text-[36px] text-text-secondary" />
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">No Payables Match the Selected Aging Criteria</h2>
                  <p className="font-body-md text-body-md text-text-secondary max-w-2xl">No open supplier vouchers or aging liabilities were returned for the current filters. Remove one or more constraints to widen the view.</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {activeConstraints.map((c) => <button key={c.label} type="button" onClick={c.clear} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-low font-body-sm text-body-sm text-on-surface">{c.label}: {c.value} <Icon name="cancel" className="text-[14px]" /></button>)}
                    {activeConstraints.length === 0 && <span className="font-body-sm text-body-sm text-text-secondary">No filters are active; the workspace returned zero open balances.</span>}
                  </div>
                  {hasFilters ? (
                    <button type="button" onClick={resetFilters} className="h-10 px-4 rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm flex items-center gap-2"><Icon name="filter_alt_off" /> Reset All Filters to Default</button>
                  ) : (
                    <button type="button" onClick={() => aging.refetch()} className="h-10 px-4 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm flex items-center gap-2"><Icon name="restart_alt" /> Refresh aging data</button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
                  <button type="button" onClick={resetFilters} className="text-left bg-surface-white rounded-xl shadow-sm p-space-md hover:bg-surface-container-low"><div className="flex items-center gap-2 font-title-md text-title-md text-on-surface"><Icon name="layers_clear" className="text-primary" /> Clear constraints</div><p className="mt-1 font-body-sm text-body-sm text-text-secondary">Remove the search term, date range and currency override to unlock the full consolidated balance.</p></button>
                  <button type="button" onClick={() => setFilters((f) => ({ ...f, date_from: undefined, date_to: undefined }))} className="text-left bg-surface-white rounded-xl shadow-sm p-space-md hover:bg-surface-container-low"><div className="flex items-center gap-2 font-title-md text-title-md text-on-surface"><Icon name="date_range" className="text-primary" /> Broaden date range</div><p className="mt-1 font-body-sm text-body-sm text-text-secondary">Remove invoice date limits to include all open vouchers in the aging view.</p></button>
                </div>
              </div>
            )}

            {state === "ready" && view === "main" && (
              <>
                <div className="grid grid-cols-3 gap-space-md">
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm flex items-center gap-4">
                    <div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary"><Icon name="account_balance_wallet" /></div>
                    <div><div className="font-label-sm text-label-sm uppercase text-text-secondary">Total accounts payable</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money(totalOutstanding, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">{invoiceCount} open invoice{invoiceCount === 1 ? "" : "s"}</div></div>
                  </div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm flex items-center gap-4">
                    <div className="w-10 h-10 rounded-lg bg-success-bg flex items-center justify-center text-success-text"><Icon name="check_circle" /></div>
                    <div><div className="font-label-sm text-label-sm uppercase text-text-secondary">Current / not due</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money(current?.amount ?? 0, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">{pct(current?.amount ?? 0)}% of open payables</div></div>
                  </div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm flex items-center gap-4">
                    <div className="w-10 h-10 rounded-lg bg-error-bg flex items-center justify-center text-error-text"><Icon name="warning" /></div>
                    <div><div className="font-label-sm text-label-sm uppercase text-text-secondary">Delinquent / overdue</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money(overdueTotal, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">{overdueCount} overdue invoice{overdueCount === 1 ? "" : "s"} · {overdueCount} flagged</div></div>
                  </div>
                </div>

                <div className="bg-surface-white rounded-xl shadow-sm p-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-2"><Icon name="stacked_bar_chart" className="text-primary text-[20px]" /><h2 className="font-headline-sm text-headline-sm text-on-surface">Aging Stratification &amp; Risk Distribution</h2></div>
                    <div className="flex flex-wrap items-center gap-4 text-body-sm font-body-sm text-text-secondary">
                      {BUCKET_ORDER.map((key) => {
                        const b = bucketMap.get(key);
                        const label = key === "current" ? "Current 0–30d" : key === "1_30" ? "1–30d" : key === "31_60" ? "31–60d" : key === "61_90" ? "61–90d" : "90+d";
                        return <span key={key} className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${BUCKET_DOT[key]}`} />{label} ({pct(b?.amount ?? 0)}%)</span>;
                      })}
                    </div>
                  </div>
                  <div className="w-full h-3 bg-surface-container-low rounded-full overflow-hidden flex shadow-inner mt-4" role="img" aria-label={`Aging distribution totaling ${money(totalOutstanding, currency)}`}>
                    {BUCKET_ORDER.map((key) => {
                      const b = bucketMap.get(key);
                      const width = totalOutstanding > 0 ? ((b?.amount ?? 0) / totalOutstanding) * 100 : 0;
                      return <div key={key} className={`h-full ${BUCKET_BAR[key]}`} style={{ width: `${width}%` }} title={`${b?.label ?? key}: ${money(b?.amount ?? 0, currency)} (${pct(b?.amount ?? 0)}%)`} />;
                    })}
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 pt-4">
                    {BUCKET_ORDER.map((key) => {
                      const b = bucketMap.get(key);
                      return (
                        <div key={key} className="p-3 rounded-lg bg-surface-container-low border border-border-subtle flex flex-col justify-between">
                          <div className="flex items-center justify-between"><span className="font-label-sm text-label-sm text-text-secondary uppercase">{BUCKET_CARD_LABEL[key]}</span><span className={`w-2 h-2 rounded-full ${BUCKET_DOT[key]}`} /></div>
                          <div className="mt-2">
                            <div className={`font-financial-amount-md text-financial-amount-md ${key === "90_plus" || key === "61_90" ? "text-error-text" : key === "31_60" ? "text-warning-text" : "text-on-surface"}`}>{money(b?.amount ?? 0, currency)}</div>
                            <div className="flex items-center justify-between text-body-sm font-body-sm text-text-secondary mt-1"><span>{b?.invoice_count ?? 0} voucher{(b?.invoice_count ?? 0) === 1 ? "" : "s"}</span><span>{pct(b?.amount ?? 0)}%</span></div>
                            <p className="font-body-sm text-body-sm text-text-secondary mt-1.5 border-t border-border-subtle pt-1.5">Source: aging bucket API{b?.label ? ` · ${b.label}` : ""}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-surface-white rounded-xl shadow-sm overflow-hidden">
                  <div className="p-4 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle">
                    <div className="flex items-center gap-2"><Icon name="warning_amber" className="text-warning-text" /><h2 className="font-title-md text-title-md text-on-surface">High-Risk &amp; Delinquent Payables Dossier</h2></div>
                    <span className="font-body-sm text-body-sm text-text-secondary">Overdue invoices from the dashboard API</span>
                  </div>
                  <div className="overflow-x-auto sf-scroll-hide">
                    <table className="w-full text-left border-collapse min-w-[900px]">
                      <thead><tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider"><th className="px-3 py-2">Supplier / invoice</th><th className="px-3 py-2 text-right">Gross amount</th><th className="px-3 py-2">Due date</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Risk / priority</th><th className="px-3 py-2 text-right">Action</th></tr></thead>
                      <tbody className="divide-y divide-surface-container">
                        {(overdueInvoices.data?.items ?? []).map((inv) => (
                          <tr key={inv.id} className="bg-surface-white hover:bg-surface-container-low">
                            <td className="px-3 py-3"><div className="font-title-sm text-title-sm text-on-surface">{inv.vendor_name || "Unknown supplier"}</div><div className="font-body-sm text-body-sm text-text-secondary">{inv.invoice_number || inv.document_id.slice(0, 8)}</div></td>
                            <td className="px-3 py-3 text-right font-financial-amount-md text-financial-amount-md text-on-surface">{money(inv.amount, inv.currency)}</td>
                            <td className="px-3 py-3 font-body-sm text-body-sm text-text-secondary">{dateLabel(inv.due_date)}</td>
                            <td className="px-3 py-3"><span className="px-2.5 py-1 rounded-full bg-error-bg text-error-text font-label-sm text-label-sm">{inv.status}</span></td>
                            <td className="px-3 py-3 font-body-sm text-body-sm text-on-surface">{inv.risk_level ? inv.risk_level : "—"} · {inv.priority}</td>
                            <td className="px-3 py-3 text-right"><Link href={`/dashboard/document/${encodeURIComponent(inv.document_id)}/ap-processing?returnTo=/dashboard/ap/aging&returnLabel=Aging`} className="inline-flex h-8 px-2.5 rounded-lg bg-surface-container-low text-on-surface font-body-sm text-body-sm items-center gap-1"><Icon name="visibility" className="text-[16px]" /> Inspect Invoice</Link></td>
                          </tr>
                        ))}
                        {(overdueInvoices.data?.items ?? []).length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center font-body-sm text-body-sm text-text-secondary">{overdueInvoices.isLoading ? "Loading overdue invoices…" : "No overdue invoices were returned by the dashboard API."}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-space-md">
                  <div className="bg-surface-white rounded-xl shadow-sm p-4">
                    <div className="flex items-center gap-2"><Icon name="table_rows" className="text-primary" /><h2 className="font-title-md text-title-md text-on-surface">Supplier aging breakdown</h2></div>
                    <div className="mt-3 overflow-x-auto sf-scroll-hide">
                      <table className="w-full text-left border-collapse min-w-[640px]">
                        <thead><tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider"><th className="px-3 py-2">Supplier</th><th className="px-3 py-2 text-right">Current</th><th className="px-3 py-2 text-right">1–30</th><th className="px-3 py-2 text-right">31–60</th><th className="px-3 py-2 text-right">61–90</th><th className="px-3 py-2 text-right">90+</th><th className="px-3 py-2 text-right">Total</th></tr></thead>
                        <tbody className="divide-y divide-surface-container">
                          {rows.map((r) => (
                            <tr key={r.vendor_id} className="font-body-sm text-body-sm text-on-surface"><td className="px-3 py-2 font-title-sm text-title-sm">{r.vendor_name}</td><td className="px-3 py-2 text-right">{money(r.current, currency)}</td><td className="px-3 py-2 text-right">{money(r.d1_30, currency)}</td><td className="px-3 py-2 text-right">{money(r.d31_60, currency)}</td><td className="px-3 py-2 text-right">{money(r.d61_90, currency)}</td><td className="px-3 py-2 text-right text-error-text">{money(r.d90_plus, currency)}</td><td className="px-3 py-2 text-right font-financial-amount-md text-financial-amount-md">{money(r.total, currency)}</td></tr>
                          ))}
                          {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-text-secondary">No supplier rows returned for this filter set.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="bg-surface-container-low rounded-xl p-space-md flex items-start gap-3">
                    <Icon name="gavel" className="text-[22px] text-text-secondary shrink-0" />
                    <div>
                      <div className="font-title-sm text-title-sm text-on-surface">SOX Compliance &amp; Audit Trail</div>
                      <p className="mt-1 font-body-sm text-body-sm text-text-secondary">All aging figures are read from the workspace aging API for the selected period and reporting currency. No delinquency score, root cause or forecast is calculated in the browser.</p>
                    </div>
                  </div>
                </div>
              </>
            )}

            {state === "ready" && view === "delinquency" && (
              <>
                <div className="flex flex-col gap-1">
                  <div className="font-label-md text-label-md text-text-secondary uppercase">Delinquency &amp; dispute deep-dive</div>
                  <h2 className="font-headline-md text-headline-md text-on-surface">AP Delinquency &amp; Overdue Stratification</h2>
                  <p className="font-body-md text-body-md text-text-secondary">Overdue payables across returned aging buckets. Vendor intervention and dispute actions are gated — no backend contract exists for them in this release.</p>
                </div>
                <div className="grid grid-cols-3 gap-space-md">
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Overdue payables (&gt;30d)</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money((bucketMap.get("31_60")?.amount ?? 0) + (bucketMap.get("61_90")?.amount ?? 0) + (bucketMap.get("90_plus")?.amount ?? 0), currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">{(bucketMap.get("31_60")?.invoice_count ?? 0) + (bucketMap.get("61_90")?.invoice_count ?? 0) + (bucketMap.get("90_plus")?.invoice_count ?? 0)} flagged vouchers across buckets</div></div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">Severe delinquency (&gt;60d)</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money((bucketMap.get("61_90")?.amount ?? 0) + (bucketMap.get("90_plus")?.amount ?? 0), currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">61–90 and 90+ buckets</div></div>
                  <div className="bg-surface-white rounded-xl p-space-md shadow-sm"><div className="font-label-sm text-label-sm uppercase text-text-secondary">90+ days overdue</div><div className="font-financial-amount-lg text-financial-amount-lg text-on-surface">{money(bucketMap.get("90_plus")?.amount ?? 0, currency)}</div><div className="font-body-sm text-body-sm text-text-secondary">{bucketMap.get("90_plus")?.invoice_count ?? 0} vouchers</div></div>
                </div>
                <div className="bg-surface-white rounded-xl shadow-sm overflow-hidden">
                  <div className="p-4 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle">
                    <h3 className="font-title-md text-title-md text-on-surface">Delinquency stratification by aging category</h3>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled title="Dossier export is not an approved backend capability." className="h-9 px-3 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="picture_as_pdf" className="text-[16px]" /> Export Dossier (gated)</button>
                      <button type="button" disabled title="Vendor intervention scheduling is not supported by the backend." className="h-9 px-3 rounded-lg bg-surface-container-low text-text-secondary font-title-sm text-title-sm flex items-center gap-2 opacity-60 cursor-not-allowed"><Icon name="phone_in_talk" className="text-[16px]" /> Schedule Vendor Call (gated)</button>
                    </div>
                  </div>
                  <div className="overflow-x-auto sf-scroll-hide">
                    <table className="w-full text-left border-collapse min-w-[820px]">
                      <thead><tr className="bg-surface-container-low h-10 text-text-secondary font-label-sm text-label-sm uppercase tracking-wider"><th className="px-3 py-2">Supplier</th><th className="px-3 py-2">Aging category</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Overdue</th><th className="px-3 py-2 text-right">Action</th></tr></thead>
                      <tbody className="divide-y divide-surface-container">
                        {rows.filter((r) => r.d31_60 + r.d61_90 + r.d90_plus + r.d1_30 > 0).map((r) => (
                          <tr key={r.vendor_id} className="bg-surface-white hover:bg-surface-container-low">
                            <td className="px-3 py-3 font-title-sm text-title-sm text-on-surface">{r.vendor_name}</td>
                            <td className="px-3 py-3 font-body-sm text-body-sm text-text-secondary">{r.d90_plus > 0 ? "90+ days" : r.d61_90 > 0 ? "61–90 days" : r.d31_60 > 0 ? "31–60 days" : "1–30 days"}</td>
                            <td className="px-3 py-3 text-right font-financial-amount-md text-financial-amount-md">{money(r.total, currency)}</td>
                            <td className="px-3 py-3 font-body-sm text-body-sm text-error-text">{money(r.total - r.current, currency)}</td>
                            <td className="px-3 py-3 text-right"><Link href={`/dashboard/vendors/${encodeURIComponent(r.vendor_id)}`} className="inline-flex h-8 px-2.5 rounded-lg bg-surface-container-low text-on-surface font-body-sm text-body-sm items-center gap-1"><Icon name="visibility" className="text-[16px]" /> Inspect supplier</Link></td>
                          </tr>
                        ))}
                        {rows.filter((r) => r.total - r.current > 0).length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center font-body-sm text-body-sm text-text-secondary">No supplier has overdue bucket balances in the returned data.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Export Aging Report & Audit Snapshot modal (8e83) */}
      {exportOpen && (
        <ModalShell onClose={() => setExportOpen(false)} label="Export AP Aging Report & Audit Snapshot">
          <div className="relative w-full max-w-3xl bg-surface-white rounded-2xl shadow-xl my-8" data-anchor="aging-export-dialog">
            <button type="button" aria-label="Close dialog" onClick={() => setExportOpen(false)} className="absolute right-4 top-4 w-10 h-10 rounded-lg flex items-center justify-center text-text-secondary hover:bg-surface-container-low"><Icon name="close" /></button>
            <div className="p-space-lg border-b border-border-subtle pr-16">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container text-primary font-label-sm text-label-sm"><Icon name="verified" className="text-[14px]" /> Report snapshot · read only</div>
              <h2 className="mt-2 font-headline-md text-headline-md text-on-surface">Export AP Aging Report &amp; Audit Snapshot</h2>
              <p className="mt-1 font-body-sm text-body-sm text-text-secondary">Configure the reporting format and valuation basis. Snapshot generation is gated because immutable report snapshots are not an approved backend capability in this release.</p>
            </div>
            <div className="p-space-lg flex flex-col gap-space-md">
              <div>
                <div className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">1 · File export format</div>
                <div className="mt-grid grid grid-cols-1 md:grid-cols-3 gap-2 mt-2">
                  {[["table_view", "Excel Spreadsheet (.xlsx)", "Multi-tab stratification, pivot-ready supplier ledger", true], ["data_object", "Delimited File (.csv)", "Raw transactional records mapped to ERP vendor codes", false], ["picture_as_pdf", "Formal Board Pack (.pdf)", "Executive summary with distribution metrics and signoff cover", false]].map(([icon, title, sub, active]) => (
                    <div key={String(title)} className={`p-3 rounded-xl border ${active ? "border-primary-container bg-surface-container-low" : "border-border-subtle bg-surface-white"}`}>
                      <div className="flex items-center gap-2 font-title-sm text-title-sm text-on-surface"><Icon name={String(icon)} className="text-[18px] text-primary" /> {String(title)}</div>
                      <p className="mt-1 font-body-sm text-body-sm text-text-secondary">{String(sub)}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1"><span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">2 · As of snapshot date</span><input type="date" defaultValue={new Date().toISOString().slice(0, 10)} disabled className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface opacity-70" /></label>
                <label className="flex flex-col gap-1"><span className="font-label-sm text-label-sm uppercase tracking-wider text-text-secondary">Valuation basis</span><select disabled className="h-10 px-2 rounded-lg bg-surface-container-low font-body-md text-body-md text-on-surface opacity-70"><option>Due Date (Contractual Terms)</option><option>Invoice Date (Issue Date)</option><option>Posting Date (GL Ledger)</option></select></label>
              </div>
              <div className="p-space-md rounded-xl bg-surface-container-low flex items-start gap-2 font-body-sm text-body-sm text-text-secondary">
                <Icon name="fingerprint" className="text-[18px] shrink-0" /> Audit trail section: cryptographic snapshot hash and SOX-404 controller sign-off are generated server-side. No client-side hash is invented.
              </div>
              <div role="status" className="bg-warning-bg text-warning-text rounded-lg p-3 font-body-sm text-body-sm">
                Export &amp; audit snapshot is gated in this release. No report file is generated or downloaded.
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button type="button" onClick={() => setExportOpen(false)} className="h-11 px-4 rounded-lg text-text-secondary hover:bg-surface-container-low font-title-sm text-title-sm">Cancel</button>
                <button type="button" disabled title="Report snapshot export is gated in this release." className="h-11 px-5 rounded-lg bg-primary-container/60 text-on-primary font-title-sm text-title-sm cursor-not-allowed flex items-center gap-2"><Icon name="download" className="text-[20px]" /> Generate &amp; Download Export (gated)</button>
              </div>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
