"use client";

import "@/app/stitch-features.css";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAPAging, useAPSummary, useTopVendors } from "@/hooks/useAP";
import { usePendingApprovals, useInsights, useGenerateInsights, useDismissInsight } from "@/hooks/useApprovalsInsightsPO";
import { useAppStore } from "@/store/useAppStore";
import type { AgingBucket, APDashboardFilters, APSummary, TopVendor } from "@/api/ap";
import type { InsightRow } from "@/api/insights";
import { getErrorMessage } from "@/api/client";
import PageHeading from "@/components/stitch/PageHeading";
// One financial formatter (`src/lib/money.ts`): an unreported currency is
// labelled, never guessed, and a missing count is "—", never 0.
import { compactMoney, countLabel, money, shortDate } from "@/lib/money";
import { formatCurrencyTotals } from "@/lib/paymentCurrency";
import { isRecord, recordArray } from "@/lib/response-validation";
import { trendBoundary } from "@/lib/reportsView";
import {
  pendingApprovalAmounts,
  pendingApprovalSummary,
  reportedCurrency,
  validateAgingPayload,
} from "@/lib/apDashboardData";

const Icon = ({ name, className = "text-[18px]" }: { name: string; className?: string }) => (
  <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{name}</span>
);

function validRange(f: APDashboardFilters) {
  return !f.date_from || !f.date_to || f.date_from <= f.date_to;
}
const RANGE_PRESETS: Record<string, number> = { last_90_days: 90, last_6_months: 182, last_12_months: 365 };
function presetDates(key: string): { date_from?: string; date_to?: string } {
  const days = RANGE_PRESETS[key];
  if (!days) return {};
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  return { date_from: from.toISOString().slice(0, 10), date_to: to.toISOString().slice(0, 10) };
}

const SEVERITY_STYLE: Record<InsightRow["severity"], string> = {
  info: "bg-surface-container-low text-primary",
  warning: "bg-warning-bg text-warning-text",
  critical: "bg-error-bg text-error-text",
};
const TYPE_ICON: Record<InsightRow["insight_type"], string> = {
  overdue: "schedule",
  price_increase: "trending_up",
  anomaly: "report_problem",
  cashflow: "account_balance_wallet",
  duplicate: "content_copy",
};
const TYPE_LABEL: Record<InsightRow["insight_type"], string> = {
  overdue: "Overdue",
  price_increase: "Price increase",
  anomaly: "Anomaly",
  cashflow: "Cashflow",
  duplicate: "Duplicate",
};

function SkeletonBar({ className }: { className: string }) {
  return <div className={`${className} rounded bg-surface-container-low sf-pulse`} />;
}

export default function InsightsStitch() {
  const workspace = useAppStore((s) => s.activeWorkspace);
  const wsCurrency = workspace?.currency?.toUpperCase();
  const [filters] = useState<APDashboardFilters>({});
  const [rangeKey, setRangeKey] = useState("last_12_months");
  const [mobileFilters, setMobileFilters] = useState<APDashboardFilters>(() => presetDates("last_12_months"));

  const rangeOk = validRange(filters);
  const mobileRangeOk = validRange(mobileFilters);
  const requestFilters = useMemo(() => ({ ...filters, reporting_currency: filters.reporting_currency || wsCurrency }), [filters, wsCurrency]);
  const mobileRequest = useMemo(() => ({ ...mobileFilters, reporting_currency: mobileFilters.reporting_currency || wsCurrency }), [mobileFilters, wsCurrency]);

  const currencySource = useAPSummary({ date_from: filters.date_from, date_to: filters.date_to });
  const summary = useAPSummary(requestFilters, rangeOk);
  const aging = useAPAging(requestFilters, rangeOk);
  const vendors = useTopVendors(requestFilters, rangeOk);
  const approvals = usePendingApprovals();
  const insights = useInsights();
  const generate = useGenerateInsights();
  const dismiss = useDismissInsight();

  const mobileSummary = useAPSummary(mobileRequest, mobileRangeOk);
  const mobileAging = useAPAging(mobileRequest, mobileRangeOk);
  const mobileVendors = useTopVendors(mobileRequest, mobileRangeOk);

  // Shape-guard every list before mapping it. A malformed 200 answer is a read
  // failure, not an empty list (the earlier `(data ?? []).slice` crash).
  const summaryValue: APSummary | null = isRecord(summary.data) ? (summary.data as unknown as APSummary) : null;
  const mobileSummaryValue: APSummary | null = isRecord(mobileSummary.data) ? (mobileSummary.data as unknown as APSummary) : null;
  const currencyOptionsValue = isRecord(currencySource.data) ? (currencySource.data as unknown as APSummary) : null;
  const insightRows = recordArray<InsightRow>(insights.data);
  const vendorRows = recordArray<TopVendor>(vendors.data);
  const mobileVendorRows = recordArray<TopVendor>(mobileVendors.data);
  // Aging is validated with the same authority rule AP Overview uses: duplicate,
  // missing or unknown buckets reject the snapshot, and the aging response keeps
  // its own currency — it never inherits the summary's.
  const mobileAgingValidation = mobileAging.data === undefined ? null : validateAgingPayload(mobileAging.data);
  const mobileAgingOk = mobileAgingValidation?.ok ? mobileAgingValidation : null;
  const mobileAgingCurrency = mobileAgingOk?.currency ?? null;
  const mobileBucketRows = mobileAgingOk ? mobileAgingOk.buckets : null;
  const mobileMonthRows = recordArray<{ month?: string; billed?: number; paid?: number }>(mobileSummaryValue?.payables_by_month);
  const byCurrencyRows = recordArray<{ currency?: string }>(currencyOptionsValue?.by_currency);
  const summaryMalformed = !summary.isLoading && !summary.isError && summary.data !== undefined && !isRecord(summary.data);
  const mobileSummaryMalformed = !mobileSummary.isLoading && !mobileSummary.isError && mobileSummary.data !== undefined && !isRecord(mobileSummary.data);
  const mobileMonthsMalformed = mobileSummaryValue !== null && mobileSummaryValue.payables_by_month !== undefined && mobileMonthRows === null;
  const insightsMalformed = !insights.isLoading && !generate.isPending && !insights.isError && insights.data !== undefined && insightRows === null;
  const vendorsMalformed = !vendors.isLoading && !vendors.isError && vendors.data !== undefined && vendorRows === null;
  const mobileVendorsMalformed = !mobileVendors.isLoading && !mobileVendors.isError && mobileVendors.data !== undefined && mobileVendorRows === null;
  const mobileAgingMalformed = !mobileAging.isLoading && !mobileAging.isError && mobileAging.data !== undefined && !mobileAgingOk;

  const activeInsights = (insightRows ?? []).filter((i) => !i.is_dismissed);
  // The reported currency of the summary answer, or nothing: a requested
  // reporting currency is not evidence that the service reported one, and no
  // endpoint's currency labels another endpoint's amounts.
  const currency = reportedCurrency(summaryValue?.currency);
  const periodLabel = filters.date_from && filters.date_to
    ? `${shortDate(filters.date_from)} – ${shortDate(filters.date_to)}`
    : filters.date_from
      ? `From ${shortDate(filters.date_from)}`
      : filters.date_to
        ? `Until ${shortDate(filters.date_to)}`
        : "All time";
  const mobileCurrency = reportedCurrency(mobileSummaryValue?.currency);
  // The vendor balances carry their own returned currency; a chip labelled with
  // the summary's currency would mislabel them whenever the two differ.
  const vendorCurrencies = (vendorRows ?? []).map((v) => reportedCurrency(v.currency));
  const vendorCurrencyLabel = vendorCurrencies.length === 0
    ? "not reported"
    : vendorCurrencies.every((code) => code === vendorCurrencies[0])
      ? (vendorCurrencies[0] ?? "not reported")
      : "Multiple currencies";
  const mobileMonths = (mobileMonthRows ?? []).filter((m) => m.billed !== 0 || m.paid !== 0);
  // The trend rule lives in `@/lib/reportsView`: at least two real points, or the
  // month is a level and no line is drawn.
  const mobileTrend = trendBoundary({
    ok: true,
    points: mobileMonths.map((m) => ({ month: m.month ?? "", billed: typeof m.billed === "number" ? m.billed : 0 })),
  });
  const approvalAuthority = approvals.data === undefined
    ? { available: false as const, reason: "loading" }
    : pendingApprovalSummary(approvals.data);
  const pendingCount = approvalAuthority.available ? approvalAuthority.uniqueInvoices : null;
  // Steps for one invoice are counted once, must agree on the amount and
  // currency, and are only totalled when the queue answer is complete.
  const pendingAmounts = approvals.data === undefined ? null : pendingApprovalAmounts(approvals.data);
  const pendingValueLabel =
    approvalAuthority.available && pendingAmounts?.available && pendingAmounts.entries.length > 0
      ? formatCurrencyTotals(pendingAmounts.entries, money)
      : "—";

  const insightsLoading = insights.isLoading || generate.isPending;
  const insightsError = (insights.isError || insightsMalformed) && !generate.isPending;
  const summaryLoading = summary.isLoading || aging.isLoading || vendors.isLoading || approvals.isLoading || summaryMalformed;

  const dismissInsight = (row: InsightRow) => dismiss.mutate(row.id);

  return (
    <div className="sf-frame">
      {/* The shell owns the page <main>; a second landmark would nest. */}
      <div className="w-full bg-page-bg min-h-screen">
        <div className="p-space-lg space-y-space-lg">
          {/* ── Mobile AP Insights reference (3c07), <1024px ── */}
          <div className="lg:hidden flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 min-w-0">
                <Link href="/dashboard/ap" aria-label="Go back" className="w-11 h-11 flex items-center justify-center rounded-lg text-on-surface"><Icon name="arrow_back" className="text-[22px]" /></Link>
                <h1 className="font-title-md text-title-md font-bold tracking-tight text-on-surface truncate">AP Insights</h1>
              </div>
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface-container-low text-text-secondary font-label-sm text-label-sm shrink-0">Live API data</span>
            </div>

            {/* Filters (only supported filters) */}
            <section aria-label="Filters" className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="relative">
                  <label className="sr-only" htmlFor="mobile-ins-date">Date range</label>
                  <select id="mobile-ins-date" value={rangeKey} onChange={(e) => { const k = e.target.value; setRangeKey(k); setMobileFilters((f) => ({ ...f, ...presetDates(k) })); }} className="w-full h-11 pl-3 pr-8 bg-surface-white border border-border-strong rounded-lg font-body-md text-body-md text-on-surface appearance-none">
                    <option value="last_12_months">Last 12 months</option>
                    <option value="last_6_months">Last 6 months</option>
                    <option value="last_90_days">Last 90 days</option>
                  </select>
                  <Icon name="expand_more" className="text-[18px] text-text-secondary pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                </div>
                <div className="relative">
                  <label className="sr-only" htmlFor="mobile-ins-currency">Reporting currency</label>
                  <select id="mobile-ins-currency" value={mobileFilters.reporting_currency ?? ""} onChange={(e) => setMobileFilters((f) => ({ ...f, reporting_currency: e.target.value || undefined }))} className="w-full h-11 pl-3 pr-8 bg-surface-white border border-border-strong rounded-lg font-body-md text-body-md text-on-surface appearance-none">
                    <option value="">Currency</option>
                    {Array.from(new Set([...(wsCurrency ? [wsCurrency] : []), ...((byCurrencyRows ?? []).map((c) => c.currency).filter((c): c is string => !!c).map((c) => c.toUpperCase()))])).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <Icon name="expand_more" className="text-[18px] text-text-secondary pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>
              <div className="relative">
                <label className="sr-only" htmlFor="mobile-ins-search">Search suppliers</label>
                <Icon name="search" className="text-[20px] text-text-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input id="mobile-ins-search" type="search" value={mobileFilters.search ?? ""} onChange={(e) => setMobileFilters((f) => ({ ...f, search: e.target.value || undefined }))} placeholder="Search suppliers..." className="w-full h-11 pl-10 pr-3 bg-surface-white border border-border-strong rounded-lg font-body-md text-body-md text-on-surface placeholder:text-text-secondary" />
              </div>
            </section>

            {!mobileRangeOk && <div role="alert" className="bg-error-bg text-error-text rounded-xl p-3.5 font-body-sm text-body-sm">Date start must be on or before the end date.</div>}

            {/* Compact AP Summary */}
            <section aria-label="AP Summary" className="grid grid-cols-2 gap-2.5">
              <div className="bg-surface-white border border-border-subtle rounded-xl p-3 shadow-sm min-w-0">
                <p className="font-label-sm text-label-sm text-text-secondary uppercase tracking-wider">Open amount</p>
                <p className="font-financial-amount-lg text-[18px] leading-[24px] text-on-surface tabular-nums mt-1 whitespace-nowrap min-w-0">{mobileSummaryValue ? money(mobileSummaryValue.open_amount, mobileCurrency) : "—"}</p>
                <p className="font-body-sm text-body-sm text-text-secondary mt-0.5">Reporting currency {mobileCurrency ?? "not reported"}</p>
              </div>
              <div className="bg-surface-white border border-border-subtle rounded-xl p-3 shadow-sm min-w-0">
                <p className="font-label-sm text-label-sm text-text-secondary uppercase tracking-wider">Overdue amount</p>
                <p className="font-financial-amount-lg text-[18px] leading-[24px] text-on-surface tabular-nums mt-1 whitespace-nowrap min-w-0">{mobileSummaryValue ? money(mobileSummaryValue.overdue_amount, mobileCurrency) : "—"}</p>
                <p className="font-body-sm text-body-sm text-text-secondary mt-0.5">Computed from invoice due dates</p>
              </div>
              <div className="col-span-2 bg-surface-white border border-border-subtle rounded-xl p-3 shadow-sm flex items-center justify-between gap-3 min-w-0">
                <div>
                  <p className="font-label-sm text-label-sm text-text-secondary uppercase tracking-wider">Open invoices</p>
                  <p className="font-body-sm text-body-sm text-text-secondary mt-0.5">Active AP portfolio</p>
                </div>
                <p className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums shrink-0">{mobileSummaryValue ? countLabel(mobileSummaryValue.open_invoices) : "—"}</p>
              </div>
            </section>

            {/* Billed vs. Paid Monthly Trend */}
            <section aria-label="Billed vs. Paid Monthly Trend" className="space-y-2.5">
              <div className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm">
                <h2 className="font-title-md text-title-md text-on-surface">Billed vs. Paid Monthly Trend</h2>
                <p className="font-body-sm text-body-sm text-text-secondary mt-0.5">Shown when ≥2 months have activity — trend rule enforced by the reporting boundary</p>
                <div className="flex items-center gap-4 mt-3">
                  <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-primary-container inline-block" /><span className="font-label-md text-label-md text-on-surface">Billed</span></div>
                  <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-border-strong inline-block" /><span className="font-label-md text-label-md text-on-surface">Paid</span></div>
                </div>
                <div className="mt-3 pt-3 border-t border-border-subtle">
                  {mobileSummary.isLoading ? (
                    <div className="h-28 bg-page-bg border border-dashed border-border-strong rounded-lg flex items-center justify-center"><Icon name="progress_activity" className="text-[24px] text-text-secondary sf-pulse" /></div>
                  ) : mobileSummary.isError || mobileSummaryMalformed || mobileMonthsMalformed || !mobileRangeOk ? (
                    <div role="alert" className="font-body-md text-body-md text-error-text">AP summary data couldn&rsquo;t load. <button type="button" className="underline" onClick={() => mobileSummary.refetch()}>Retry</button></div>
                  ) : mobileTrend.trendSupported ? (
                    <div className="h-32" aria-label="Billed and paid by month">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={mobileMonths} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                          <CartesianGrid stroke="var(--sk-border, #dce3f7)" vertical={false} />
                          <XAxis dataKey="month" tick={{ fontSize: 10 }} tickFormatter={(v: string) => v} axisLine={false} tickLine={false} interval={0} />
                          <YAxis width={72} tick={{ fontSize: 10 }} tickFormatter={(v: number) => compactMoney(v, mobileCurrency)} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(value: number, name: string) => [money(value, mobileCurrency), name === "billed" ? "Billed" : "Paid"]} />
                          <Bar dataKey="billed" name="Billed" fill="#315CF6" radius={[4, 4, 0, 0]} maxBarSize={20} />
                          <Line dataKey="paid" name="Paid" stroke="#0F6B4A" strokeWidth={2} dot={{ r: 2 }} />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-28 bg-page-bg border border-dashed border-border-strong rounded-lg flex items-center justify-center"><Icon name="bar_chart" className="text-[24px] text-text-secondary" /></div>
                  )}
                </div>
              </div>
              {!mobileSummary.isLoading && !mobileSummary.isError && mobileRangeOk && mobileMonths.length < 2 && (
                <div className="bg-surface-white border border-border-subtle rounded-xl p-3.5 shadow-sm flex items-start gap-2.5">
                  <Icon name="info" className="text-[20px] text-text-secondary shrink-0 mt-0.5" />
                  <div>
                    <p className="font-label-sm text-label-sm text-text-secondary uppercase tracking-wider">Insufficient periods state</p>
                    <p className="font-body-sm text-body-sm text-on-surface mt-0.5">Not enough monthly activity — at least 2 months of billed/paid data required.{mobileTrend.note ? ` ${mobileTrend.note}` : ""}</p>
                  </div>
                </div>
              )}
            </section>

            {/* Aging Bucket Summary */}
            <section aria-label="Aging Bucket Summary" className="bg-surface-white border border-border-subtle rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-border-subtle">
                <h2 className="font-title-md text-title-md text-on-surface">Aging Bucket Summary</h2>
                <span className="font-body-sm text-body-sm text-text-secondary tabular-nums">{mobileBucketRows ? `${mobileBucketRows.length} buckets • ${mobileCurrency ?? "currency not reported"}` : "5 buckets • —"}</span>
              </div>
              {mobileAging.isLoading ? (
                <div className="py-4 flex flex-col gap-2"><div className="h-3.5 w-2/3 bg-surface-container-low rounded sf-pulse" /><div className="h-3.5 w-full bg-surface-container-low rounded sf-pulse" /><div className="h-3.5 w-4/5 bg-surface-container-low rounded sf-pulse" /></div>
              ) : mobileAging.isError || mobileAgingMalformed || !mobileRangeOk ? (
                <div role="alert" className="py-3 font-body-md text-body-md text-error-text">Unable to load aging buckets. <button type="button" className="underline" onClick={() => mobileAging.refetch()}>Retry</button></div>
              ) : (
                <div className="divide-y divide-border-subtle">
                  {(mobileBucketRows ?? []).map((b) => (
                    <div key={b.bucket} className="py-2.5 flex items-center justify-between">
                      <span className="font-body-md text-body-md text-on-surface">{b.label}</span>
                      <div className="text-right tabular-nums">
                        <p className="font-financial-amount-md text-financial-amount-md text-on-surface break-words">{money(b.amount, mobileAgingCurrency)}</p>
                        <p className="font-body-sm text-body-sm text-text-secondary">{b.invoice_count} invoice{b.invoice_count === 1 ? "" : "s"}</p>
                      </div>
                    </div>
                  ))}
                  {(mobileBucketRows ?? []).length === 0 && <p className="py-3 font-body-sm text-body-sm text-text-secondary">No aging buckets returned for this filter set.</p>}
                </div>
              )}
            </section>

            {/* Largest Supplier Balances */}
            <section aria-label="Largest Supplier Balances" className="space-y-2.5">
              <div>
                <h2 className="font-title-md text-title-md text-on-surface">Largest Supplier Balances</h2>
                <p className="font-body-sm text-body-sm text-text-secondary">Top vendors by balance</p>
              </div>
              {mobileVendors.isLoading ? (
                <div className="bg-surface-white border border-border-subtle rounded-xl p-3 shadow-sm min-w-0"><div className="h-3.5 w-2/3 bg-surface-container-low rounded sf-pulse mb-2" /><div className="h-3.5 w-full bg-surface-container-low rounded sf-pulse" /></div>
              ) : mobileVendors.isError || mobileVendorsMalformed ? (
                <div role="alert" className="bg-error-bg border border-error-bg rounded-xl p-3.5">
                  <p className="font-label-sm text-label-sm text-error-text uppercase tracking-wider">Error state</p>
                  <div className="flex items-center justify-between gap-3 mt-2">
                    <div className="flex items-center gap-2"><Icon name="error_outline" className="text-[20px] text-error-text shrink-0" /><p className="font-body-md text-body-md text-error-text font-medium">Unable to load AP insights</p></div>
                    <button type="button" onClick={() => mobileVendors.refetch()} className="min-h-[44px] px-4 rounded-lg bg-surface-white border border-border-subtle text-error-text font-label-md text-label-md shrink-0">Retry</button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(mobileVendorRows ?? []).slice(0, 5).map((v) => (
                    <Link key={v.vendor_id} href={`/dashboard/vendors/${encodeURIComponent(v.vendor_id)}?returnTo=/dashboard/insights&returnLabel=AP%20Insights`} className="block bg-surface-white border border-border-subtle rounded-xl p-3.5 shadow-sm">
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-border-subtle">
                        <div>
                          <p className="font-label-sm text-label-sm text-text-secondary uppercase tracking-wider">Vendor name</p>
                          <p className="font-title-sm text-title-sm text-on-surface mt-0.5">{v.vendor_name}</p>
                        </div>
                        <span className="font-body-sm text-body-sm text-text-secondary tabular-nums shrink-0">Risk: {v.risk_level}</span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 pt-2.5 sm:grid-cols-2">
                        <div>
                          <p className="font-body-sm text-body-sm text-text-secondary">Current balance</p>
                          <p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums mt-0.5 break-words">{money(v.current_balance, v.currency)}</p>
                        </div>
                        <div>
                          <p className="font-body-sm text-body-sm text-text-secondary">Overdue balance</p>
                          <p className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums mt-0.5 break-words">{money(v.overdue_balance, v.currency)}</p>
                        </div>
                      </div>
                    </Link>
                  ))}
                  {mobileVendorRows?.length === 0 && <div className="bg-surface-white border border-border-subtle rounded-xl p-3.5 shadow-sm font-body-sm text-body-sm text-text-secondary">No open supplier balances returned for this filter set.</div>}
                </div>
              )}
            </section>
          </div>

          {/* ── Desktop composition (AP Insights references), ≥1024px ── */}
          <div className="hidden lg:flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-body-sm font-body-sm text-text-secondary">
                <Link href="/dashboard/ap/aging" className="hover:text-on-surface">Reports</Link>
                <Icon name="chevron_right" className="text-[16px]" />
                <span className="text-on-surface font-medium">AP Insights</span>
              </div>
              <PageHeading
                eyebrow="REPORTS"
                title="AP Insights"
                note="Executive spend intelligence, anomaly detection, and vendor payment velocity."
                actions={
                  <button type="button" disabled={insightsLoading} aria-busy={insightsLoading} onClick={() => generate.mutate()} className={`inline-flex items-center gap-2 bg-primary-container hover:bg-primary text-on-primary rounded-lg min-h-[44px] px-5 font-title-sm text-title-sm ${insightsLoading ? "opacity-75 cursor-not-allowed" : "active:scale-[0.98]"}`}>
                    <Icon name={insightsLoading ? "progress_activity" : "auto_awesome"} className={`text-[18px] ${insightsLoading ? "sf-pulse" : ""}`} />
                    <span>{insightsLoading ? "Generating Insights..." : "Generate Insights"}</span>
                  </button>
                }
              />
            </div>

            {insightsLoading && (
              <>
                <div aria-live="polite" role="status" className="flex items-center gap-3 px-4 py-3 rounded-xl bg-surface-container-low border border-border-strong text-on-surface">
                  <Icon name="sync" className="text-primary-container text-xl sf-pulse shrink-0" />
                  <p className="font-body-md text-body-md text-on-surface">Analyzing AP summary, aging, and top-vendor data to generate operational insights...</p>
                </div>
                <section aria-label="AP Summary Loading">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="bg-surface-white border border-border-subtle rounded-2xl p-5 shadow-sm flex flex-col gap-3">
                        <SkeletonBar className="h-3.5 w-28" /><SkeletonBar className="h-7 w-36" /><SkeletonBar className="h-3 w-24" />
                      </div>
                    ))}
                  </div>
                </section>
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <section aria-label="Top Vendors Loading" className="lg:col-span-5 bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-5">
                    <div className="flex items-center justify-between">
                      <div className="flex flex-col gap-2"><SkeletonBar className="h-5 w-32" /><SkeletonBar className="h-3.5 w-48" /></div>
                      <SkeletonBar className="h-6 w-20" />
                    </div>
                    <div className="flex flex-col divide-y divide-border-subtle">
                      {[0, 1, 2, 3, 4].map((i) => (
                        <div key={i} className="py-3.5 flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3"><div className="w-9 h-9 rounded-lg bg-surface-container-low sf-pulse shrink-0" /><div className="flex flex-col gap-1.5"><SkeletonBar className="h-4 w-36" /><SkeletonBar className="h-3 w-24" /></div></div>
                          <SkeletonBar className="h-4 w-20" />
                        </div>
                      ))}
                    </div>
                  </section>
                  <section aria-label="Operational Insights Loading" className="lg:col-span-7 flex flex-col gap-4">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-4">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3"><div className="w-9 h-9 rounded-lg bg-surface-container-low sf-pulse shrink-0" /><SkeletonBar className="h-5 w-48" /></div>
                          <SkeletonBar className="h-6 w-24" />
                        </div>
                        <div className="flex flex-col gap-2"><div className="h-4 w-full rounded bg-surface-container-low sf-pulse" /><div className="h-4 w-5/6 rounded bg-surface-container-low sf-pulse" /></div>
                        <div className="flex items-center justify-between pt-2"><SkeletonBar className="h-3.5 w-32" /><SkeletonBar className="h-9 w-28" /></div>
                      </div>
                    ))}
                  </section>
                </div>
              </>
            )}

            {!insightsLoading && (
              <>
                {insightsError ? (
                  <>
                    {/* Top Vendors & AP Summary strip — real workspace data */}
                    <section aria-labelledby="summary-strip-heading" className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h2 id="summary-strip-heading" className="font-title-md text-title-md text-on-surface">Top Vendors &amp; AP Summary</h2>
                        <span className="inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full bg-surface-container-low border border-border-subtle font-label-sm text-label-sm text-text-secondary"><Icon name="info" className="text-[14px]" /> Live API data</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                        <div className="bg-surface-white rounded-xl border border-border-subtle p-5 shadow-sm flex flex-col gap-2">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Total open payables</span>
                          <div className="flex items-baseline justify-between gap-2"><span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums">{summaryLoading ? "—" : money(summaryValue?.open_amount, currency)}</span></div>
                          <span className="font-body-sm text-body-sm text-text-secondary">Across {summaryValue ? countLabel(summaryValue.open_invoices) : "—"} open invoices</span>
                        </div>
                        <div className="bg-surface-white rounded-xl border border-border-subtle p-5 shadow-sm flex flex-col gap-2">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Pending approvals</span>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums">{approvals.isLoading ? "—" : countLabel(pendingCount)}</span>
                            {(pendingCount ?? 0) > 0 && <span className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-warning-bg text-warning-text font-label-sm text-label-sm"><Icon name="schedule" className="text-[14px]" /> awaiting</span>}
                          </div>
                          <span className="font-body-sm text-body-sm text-text-secondary">{approvalAuthority.available && (pendingCount ?? 0) > 0 ? `Valued at ${pendingValueLabel}` : approvalAuthority.available ? "Awaiting decision queue" : "Approval count unavailable"}</span>
                        </div>
                        <div className="bg-surface-white rounded-xl border border-border-subtle p-5 shadow-sm flex flex-col gap-2">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Overdue payables</span>
                          <div className="flex items-baseline justify-between gap-2"><span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums">{summaryLoading ? "—" : money(summaryValue?.overdue_amount, currency)}</span></div>
                          <span className="font-body-sm text-body-sm text-text-secondary">Computed from invoice due dates</span>
                        </div>
                        <div className="bg-surface-white rounded-xl border border-border-subtle p-5 shadow-sm flex flex-col gap-2">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Top vendor</span>
                          <div className="flex items-baseline justify-between gap-2"><span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums">{vendorRows?.[0] ? money(vendorRows[0].current_balance, vendorRows[0].currency) : "—"}</span></div>
                          <span className="font-body-sm text-body-sm text-on-surface font-medium truncate">{vendorRows?.[0]?.vendor_name ?? (vendors.isError || vendorsMalformed ? "Vendor balances unavailable" : "No vendor balances")}</span>
                        </div>
                      </div>
                    </section>
                    <section aria-labelledby="insights-section-heading" className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h2 id="insights-section-heading" className="font-title-md text-title-md text-on-surface">Automated AP Insights</h2>
                      </div>
                      <div role="alert" className="bg-error-bg border border-error-text rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                        <div className="flex items-start gap-4">
                          <div className="w-11 h-11 rounded-lg bg-surface-white border border-error-text/30 flex items-center justify-center text-error-text shrink-0"><Icon name="error" className="text-[24px]" /></div>
                          <div className="flex flex-col gap-1">
                            <h3 className="font-title-md text-title-md text-error-text">Unable to load AP insights</h3>
                            <p className="font-body-md text-body-md text-error-text">{getErrorMessage(insights.error, "An unexpected error occurred while retrieving insights.")} Other summary data remains available.</p>
                          </div>
                        </div>
                        <div className="flex items-center shrink-0">
                          <button type="button" onClick={() => insights.refetch()} className="inline-flex items-center justify-center gap-2 bg-surface-white hover:bg-error-text text-error-text hover:text-on-error border border-error-text rounded-lg min-h-[44px] px-5 font-title-sm text-title-sm">
                            <Icon name="refresh" className="text-[18px]" /><span>Retry</span>
                          </button>
                        </div>
                      </div>
                    </section>
                  </>
                ) : (
                  <>
                    {/* Compact AP Summary & Top Vendors Context Strip (7ffb) */}
                    <section aria-label="AP Summary and Top Vendors Context" className="bg-surface-white border border-border-subtle rounded-xl p-5 shadow-[0_1px_2px_rgba(16,21,45,0.06)]">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border-subtle">
                        <div className="flex items-center gap-2.5">
                          <span className="font-title-sm text-title-sm text-on-surface">AP Summary &amp; Top Vendors</span>
                          <span className="inline-flex items-center px-2.5 h-6 rounded-full bg-surface-container-low text-primary font-label-sm text-label-sm uppercase">Live API data</span>
                        </div>
                        <div className="flex items-center gap-4 font-body-sm text-body-sm text-text-secondary">
                          <span className="inline-flex items-center gap-1.5"><Icon name="payments" className="text-[16px]" /><span>Currency: <strong className="text-on-surface font-semibold">{currency ?? "not reported"}</strong></span></span>
                          <span className="inline-flex items-center gap-1.5"><Icon name="calendar_today" className="text-[16px]" /><span>Period: <strong className="text-on-surface font-semibold">{periodLabel}</strong></span></span>
                        </div>
                      </div>
                      {/* Four 24px money columns do not fit the ~880px of content
                          the rail leaves at 1140: each cell is ~208px, so a
                          rendered "US$4,829,150.00" spilled into the next cell
                          and read as one number with the invoice count. Two
                          columns until `xl` keeps every figure inside its own
                          cell. */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-4">
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Total AP volume</span>
                          <span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums break-words">{summaryValue ? money(summaryValue.total_amount, currency) : "—"}</span>
                        </div>
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Invoices processed</span>
                          <span className="font-financial-amount-lg text-financial-amount-lg text-on-surface tabular-nums break-words">{summaryValue ? countLabel(summaryValue.total_invoices) : "—"}</span>
                        </div>
                        {/* `money()` already renders the reported currency, so the
                            trailing currency code repeated it ("US$55,200.00 USD"). */}
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Top vendor</span>
                          <span className="font-title-md text-title-md text-on-surface truncate">{vendorRows?.[0]?.vendor_name ?? "—"}</span>
                          <span className="font-body-sm text-body-sm text-text-secondary tabular-nums">{vendorRows?.[0] ? money(vendorRows[0].current_balance, vendorRows[0].currency) : "—"}</span>
                        </div>
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-label-sm text-label-sm text-text-secondary uppercase">Second vendor</span>
                          <span className="font-title-md text-title-md text-on-surface truncate">{vendorRows?.[1]?.vendor_name ?? "—"}</span>
                          <span className="font-body-sm text-body-sm text-text-secondary tabular-nums">{vendorRows?.[1] ? money(vendorRows[1].current_balance, vendorRows[1].currency) : "—"}</span>
                        </div>
                      </div>
                    </section>

                    {activeInsights.length === 0 ? (
                      <section aria-label="Active AP Insights" className="bg-surface-white border border-border-subtle rounded-xl p-12 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col items-center justify-center text-center min-h-[360px]">
                        <div className="w-14 h-14 rounded-full bg-surface-container-low text-primary flex items-center justify-center mb-5"><Icon name="insights" className="text-[28px]" /></div>
                        <h2 className="font-headline-sm text-headline-sm text-on-surface mb-2">No active AP insights</h2>
                        <p className="font-body-md text-body-md text-text-secondary max-w-md mb-6">All operational insights have been dismissed or none have been generated for this period.</p>
                        <button type="button" onClick={() => generate.mutate()} className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-lg bg-primary-container text-on-primary font-title-sm text-title-sm hover:bg-primary active:scale-[0.98]"><Icon name="auto_awesome" className="text-[20px]" /><span>Generate Insights</span></button>
                      </section>
                    ) : (
                      <section aria-label="Active AP Insights" className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="font-title-md text-title-md text-on-surface">Automated AP Insights</h2>
                          <span className="font-body-sm text-body-sm text-text-secondary">{activeInsights.length} active insight{activeInsights.length === 1 ? "" : "s"}</span>
                        </div>
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                          <div className="lg:col-span-5 bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-5">
                            <div className="flex items-center justify-between">
                              <div className="flex flex-col gap-1"><h3 className="font-title-md text-title-md text-on-surface">Top vendors by balance</h3><p className="font-body-sm text-body-sm text-text-secondary">Largest open supplier balances in scope</p></div>
                              <span data-anchor="insights-vendor-currency" className="px-2.5 h-6 inline-flex items-center rounded-full bg-surface-container-low font-label-sm text-label-sm text-text-secondary">{vendorCurrencyLabel}</span>
                            </div>
                            <div className="flex flex-col divide-y divide-border-subtle">
                              {(vendorRows ?? []).map((v) => (
                                <Link key={v.vendor_id} href={`/dashboard/vendors/${encodeURIComponent(v.vendor_id)}?returnTo=/dashboard/insights&returnLabel=AP%20Insights`} className="py-3.5 flex items-center justify-between gap-4 hover:bg-surface-container-low rounded px-1">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-9 h-9 rounded-lg bg-surface-container-low text-primary flex items-center justify-center shrink-0"><Icon name="domain" /></div>
                                    <div className="flex flex-col min-w-0"><span className="font-title-sm text-title-sm text-on-surface truncate">{v.vendor_name}</span><span className="font-body-sm text-body-sm text-text-secondary">Risk {v.risk_level} · overdue {money(v.overdue_balance, v.currency)}</span></div>
                                  </div>
                                  <span className="font-financial-amount-md text-financial-amount-md text-on-surface tabular-nums shrink-0">{money(v.current_balance, v.currency)}</span>
                                </Link>
                              ))}
                              {vendorRows?.length === 0 && <p className="py-3 font-body-sm text-body-sm text-text-secondary">No open supplier balances returned for this filter set.</p>}
                              {(vendors.isError || vendorsMalformed) && <p role="alert" className="py-3 font-body-sm text-body-sm text-error-text">Vendor balances could not be read.</p>}
                            </div>
                          </div>
                          <div className="lg:col-span-7 flex flex-col gap-4">
                            {activeInsights.map((row) => (
                              <article key={row.id} className="bg-surface-white border border-border-subtle rounded-2xl p-6 shadow-sm flex flex-col gap-4">
                                <div className="flex items-center justify-between gap-4">
                                  <div className="flex items-center gap-3">
                                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${SEVERITY_STYLE[row.severity]}`}><Icon name={TYPE_ICON[row.insight_type]} /></div>
                                    <h3 className="font-title-md text-title-md text-on-surface">{row.title}</h3>
                                  </div>
                                  <span className={`h-6 px-2.5 inline-flex items-center rounded-full font-label-sm text-label-sm ${SEVERITY_STYLE[row.severity]}`}>{TYPE_LABEL[row.insight_type]}</span>
                                </div>
                                <p className="font-body-md text-body-md text-text-secondary">{row.description}</p>
                                {row.recommended_action && <p className="font-body-sm text-body-sm text-on-surface"><strong>Recommended action:</strong> {row.recommended_action}</p>}
                                <div className="flex items-center justify-between gap-3 pt-2">
                                  <span className="font-body-sm text-body-sm text-text-secondary">Detected {shortDate(row.created_at)}{row.affected_resource_type ? ` · ${row.affected_resource_type}` : ""}</span>
                                  <div className="flex items-center gap-2">
                                    {row.affected_resource_type === "document" && row.affected_resource_id && (
                                      <Link href={`/dashboard/document/${encodeURIComponent(row.affected_resource_id)}/ap-processing?returnTo=/dashboard/insights&returnLabel=AP%20Insights`} className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm inline-flex items-center gap-1.5"><Icon name="visibility" className="text-[16px]" /> Inspect invoice</Link>
                                    )}
                                    <button type="button" disabled={dismiss.isPending} onClick={() => dismissInsight(row)} className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-title-sm text-title-sm inline-flex items-center gap-1.5 disabled:opacity-60"><Icon name="close" className="text-[16px]" /> Dismiss</button>
                                  </div>
                                </div>
                              </article>
                            ))}
                          </div>
                        </div>
                      </section>
                    )}
                  </>
                )}
              </>
            )}

            <p className="font-body-sm text-body-sm text-text-secondary">Insights are generated server-side from workspace invoice, aging and vendor records. No values or trends are computed in the browser.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
