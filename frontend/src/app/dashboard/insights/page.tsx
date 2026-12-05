"use client";

import { useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ChartColumn, Clock3, Wallet } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageError, PageLoading, EmptyState } from "@/components/ui/PageState";
import { APReportFilters } from "@/components/ap/APReportFilters";
import { useAPAging, useAPSummary, useTopVendors } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import type { APDashboardFilters } from "@/api/ap";
import styles from "./InsightsPage.module.css";

function money(value: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value); }
  catch { return `${currency} ${value.toLocaleString()}`; }
}

function compactMoney(value: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value); }
  catch { return `${currency} ${Math.round(value / 1000)}k`; }
}

function validDateRange(filters: APDashboardFilters) {
  return !filters.date_from || !filters.date_to || filters.date_from <= filters.date_to;
}

export default function InsightsPage() {
  const activeWorkspace = useAppStore((state) => state.activeWorkspace);
  const defaultCurrency = activeWorkspace?.currency?.toUpperCase();
  const [filters, setFilters] = useState<APDashboardFilters>({});
  const deferredSearch = useDeferredValue(filters.search);
  const dateRangeValid = validDateRange(filters);
  const requestFilters = useMemo(() => ({
    ...filters,
    search: deferredSearch,
    reporting_currency: filters.reporting_currency || defaultCurrency,
  }), [filters, deferredSearch, defaultCurrency]);
  const currencySource = useAPSummary({ date_from: filters.date_from, date_to: filters.date_to }, dateRangeValid);
  const summary = useAPSummary(requestFilters, dateRangeValid);
  const aging = useAPAging(requestFilters, dateRangeValid);
  const vendors = useTopVendors(requestFilters, dateRangeValid);
  const currency = summary.data?.currency || requestFilters.reporting_currency || defaultCurrency || "USD";
  const activePeriods = summary.data?.payables_by_month.filter((month) => month.billed !== 0 || month.paid !== 0) ?? [];

  return <DashboardLayout>
    <main className={styles.page}>
      <header className="page-head">
        <div><div className="eyebrow">Accounts payable</div><h1 className="page-title">AP insights</h1><p className="page-subtitle">Portfolio trends and exposure from invoice and aging records.</p></div>
        <nav className="ap-subnav" aria-label="AP reports">
          <Link href="/dashboard/ap" className="ap-subnav-item">Overview</Link>
          <Link href="/dashboard/ap/aging" className="ap-subnav-item">Aging</Link>
          <Link href="/dashboard/ap/exceptions" className="ap-subnav-item">Exceptions</Link>
          <Link href="/dashboard/ap/payments" className="ap-subnav-item">Payments</Link>
          <Link href="/dashboard/settings/ap-rules" className="ap-subnav-item">AP settings</Link>
        </nav>
      </header>

      <APReportFilters filters={filters} onChange={setFilters} currencies={currencySource.data?.by_currency.map((item) => item.currency) ?? []} defaultReportingCurrency={defaultCurrency} />

      {!dateRangeValid ? <div className={styles.validation} role="alert">Invoice date start must be on or before the end date.</div> : summary.isLoading ? <PageLoading variant="cards" cards={3} /> : summary.isError ? <PageError title="AP summary data couldn't load" message="Check the report filters or reporting currency, then retry." onRetry={summary.refetch} /> : summary.data ? <>
        <section className={styles.metrics} aria-label="AP portfolio summary">
          <article><span><Wallet size={16} aria-hidden="true" /> Open balance</span><strong>{money(summary.data.open_amount, currency)}</strong><small>Reporting currency · selected period</small></article>
          <article><span><AlertTriangle size={16} aria-hidden="true" /> Overdue balance</span><strong>{money(summary.data.overdue_amount, currency)}</strong><small>Computed from invoice due dates</small></article>
          <article><span><ChartColumn size={16} aria-hidden="true" /> Open invoices</span><strong>{summary.data.open_invoices.toLocaleString()}</strong><small>Invoices not paid or rejected</small></article>
        </section>

        <div className={styles.grid}>
          <section className={styles.panel} aria-labelledby="monthly-trend-title">
            <div className={styles.panelHead}><div><div className="panel-kicker">Invoice portfolio</div><h2 id="monthly-trend-title">Billed and paid by month</h2></div><span className={styles.currency}>{currency}</span></div>
            {summary.data.payables_by_month.length >= 2 && activePeriods.length >= 2 ? <div className={styles.chart}>
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={summary.data.payables_by_month} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
                  <CartesianGrid stroke="var(--border, #dce3f7)" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#5D6886" }} tickFormatter={(value: string) => value.slice(2)} axisLine={false} tickLine={false} />
                  <YAxis width={75} tick={{ fontSize: 10, fill: "#5D6886" }} tickFormatter={(value: number) => compactMoney(value, currency)} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(value: number, name: string) => [money(value, currency), name === "billed" ? "Billed" : "Paid"]} labelFormatter={(label) => `Invoice month ${label}`} contentStyle={{ borderRadius: 9, border: "1px solid #DCE3F7", fontSize: 12 }} />
                  <Bar dataKey="billed" name="Billed" fill="#315CF6" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Line dataKey="paid" name="Paid" stroke="#0F6B4A" strokeWidth={2} dot={{ r: 2 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div> : <EmptyState icon={ChartColumn} title="Not enough monthly activity" message="A trend is shown when invoice records include activity in at least two months." />}
            <p className={styles.note}>Amounts are reported in {currency}. The chart uses invoice date, falling back to record creation date when no invoice date is available.</p>
          </section>

          <section className={styles.panel} aria-labelledby="insight-aging-title">
            <div className={styles.panelHead}><div><div className="panel-kicker">Outstanding balance</div><h2 id="insight-aging-title">Aging buckets</h2></div><span className={styles.currency}>{aging.data?.currency || currency}</span></div>
            {aging.isLoading ? <PageLoading variant="chart" /> : aging.isError ? <PageError compact title="Aging data couldn't load" onRetry={aging.refetch} /> : !aging.data ? null : <div className={styles.bucketList}>
              {aging.data.buckets.map((bucket) => {
                const total = aging.data?.buckets.reduce((sum, item) => sum + item.amount, 0) ?? 0;
                const width = total > 0 ? (bucket.amount / total) * 100 : 0;
                return <div className={styles.bucket} key={bucket.bucket}>
                  <div><span>{bucket.label}</span><strong>{money(bucket.amount, aging.data?.currency || currency)}</strong></div>
                  <div className={styles.track} role="img" aria-label={`${bucket.label}: ${width.toFixed(1)} percent of open balance`}><span style={{ width: `${width}%` }} /></div>
                  <small>{bucket.invoice_count} invoice{bucket.invoice_count === 1 ? "" : "s"}</small>
                </div>;
              })}
            </div>}
            <Link className={styles.panelLink} href="/dashboard/ap/aging"><Clock3 size={14} aria-hidden="true" /> View aging schedule</Link>
          </section>

          <section className={`${styles.panel} ${styles.wide}`} aria-labelledby="vendor-exposure-title">
            <div className={styles.panelHead}><div><div className="panel-kicker">Supplier concentration</div><h2 id="vendor-exposure-title">Largest open balances</h2></div><span className={styles.currency}>{currency}</span></div>
            {vendors.isLoading ? <PageLoading variant="table" rows={4} /> : vendors.isError ? <PageError compact title="Supplier exposure couldn't load" onRetry={vendors.refetch} /> : !vendors.data?.length ? <EmptyState title="No open supplier balances" /> : <div className={styles.vendorList}>
              {vendors.data.map((vendor) => <Link className={styles.vendorRow} key={vendor.vendor_id} href={`/dashboard/vendors/${encodeURIComponent(vendor.vendor_id)}?${new URLSearchParams({ returnTo: "/dashboard/insights", returnLabel: "AP insights" }).toString()}`}>
                <span>{vendor.vendor_name}</span><strong>{money(vendor.current_balance, vendor.currency)}</strong><small>Overdue {money(vendor.overdue_balance, vendor.currency)}</small>
              </Link>)}
            </div>}
            <p className={styles.note}>Shows the top suppliers returned by the AP dashboard service; the endpoint is limited to ten rows.</p>
          </section>
        </div>
      </> : null}
    </main>
  </DashboardLayout>;
}
