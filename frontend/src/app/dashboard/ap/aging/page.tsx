"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarRange, FileStack, Wallet } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageError, PageLoading, EmptyState } from "@/components/ui/PageState";
import { APReportFilters } from "@/components/ap/APReportFilters";
import { useAPSummary, useAPAging } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import type { APDashboardFilters, AgingBucket } from "@/api/ap";
import styles from "./AgingPage.module.css";

const AGE_BUCKETS: AgingBucket["bucket"][] = ["current", "1_30", "31_60", "61_90", "90_plus"];
const OVERDUE_BUCKETS = new Set<AgingBucket["bucket"]>(["1_30", "31_60", "61_90", "90_plus"]);
const BUCKET_STYLE: Record<AgingBucket["bucket"], string> = {
  current: "current",
  "1_30": "one_30",
  "31_60": "thirtyone_60",
  "61_90": "sixtyone_90",
  "90_plus": "ninety_plus",
};

function money(value: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value); }
  catch { return `${currency} ${value.toLocaleString()}`; }
}

function validDateRange(filters: APDashboardFilters) {
  return !filters.date_from || !filters.date_to || filters.date_from <= filters.date_to;
}

export default function AgingAnalysisPage() {
  const activeWorkspace = useAppStore((state) => state.activeWorkspace);
  const defaultCurrency = activeWorkspace?.currency?.toUpperCase();
  const [filters, setFilters] = useState<APDashboardFilters>({});
  const dateRangeValid = validDateRange(filters);
  const currencyOptions = useAPSummary({ date_from: filters.date_from, date_to: filters.date_to });
  const requestFilters = useMemo(() => ({
    ...filters,
    reporting_currency: filters.reporting_currency || defaultCurrency,
  }), [filters, defaultCurrency]);
  const aging = useAPAging(requestFilters, dateRangeValid);
  const buckets = aging.data?.buckets ?? [];
  const totalOutstanding = buckets.reduce((sum, bucket) => sum + bucket.amount, 0);
  const overdueTotal = buckets.reduce((sum, bucket) => sum + (OVERDUE_BUCKETS.has(bucket.bucket) ? bucket.amount : 0), 0);
  const invoiceCount = buckets.reduce((sum, bucket) => sum + bucket.invoice_count, 0);
  const amountByBucket = new Map(buckets.map((bucket) => [bucket.bucket, bucket.amount]));
  const currency = aging.data?.currency || requestFilters.reporting_currency || defaultCurrency || "USD";

  return <DashboardLayout>
    <main className={styles.page}>
      <header className="page-head">
        <div><div className="eyebrow">Accounts payable</div><h1 className="page-title">Aging analysis</h1><p className="page-subtitle">Open invoice balances grouped by days past due.</p></div>
        <nav className="ap-subnav" aria-label="AP reports">
          <Link href="/dashboard/ap" className="ap-subnav-item">Overview</Link>
          <Link href="/dashboard/ap/aging" className="ap-subnav-item active" aria-current="page">Aging</Link>
          <Link href="/dashboard/ap/exceptions" className="ap-subnav-item">Exceptions</Link>
          <Link href="/dashboard/ap/payments" className="ap-subnav-item">Payments</Link>
          <Link href="/dashboard/settings/ap-rules" className="ap-subnav-item">AP settings</Link>
        </nav>
      </header>

      <APReportFilters filters={filters} onChange={setFilters} currencies={currencyOptions.data?.by_currency.map((item) => item.currency) ?? []} defaultReportingCurrency={defaultCurrency} />
      <p className={styles.definition}><CalendarRange size={15} aria-hidden="true" /> Date filters choose which invoices are included; aging buckets use each invoice due date against today.</p>

      {!dateRangeValid ? <div className={styles.validation} role="alert">Invoice date start must be on or before the end date.</div> : aging.isLoading ? <PageLoading variant="cards" cards={2} /> : aging.isError ? <PageError title="Aging data couldn't load" message="Check the filters or reporting currency, then retry." onRetry={aging.refetch} /> : aging.data ? <>
        <section className={styles.metrics} aria-label="Aging totals">
          <article><span><Wallet size={16} aria-hidden="true" /> Open balance</span><strong>{money(totalOutstanding, currency)}</strong><small>{invoiceCount} open invoice{invoiceCount === 1 ? "" : "s"} in returned aging data</small></article>
          <article><span><FileStack size={16} aria-hidden="true" /> Past due</span><strong>{money(overdueTotal, currency)}</strong><small>Balances in the 1–30, 31–60, 61–90, and 90+ day buckets</small></article>
        </section>

        {totalOutstanding <= 0 ? <EmptyState icon={Wallet} title="No outstanding balance" message="No open invoice balance falls within this report period and filter set." /> : <>
          <section className={styles.panel} aria-labelledby="aging-buckets-title">
            <div className={styles.panelHead}><div><div className="panel-kicker">As of today</div><h2 id="aging-buckets-title">Aging distribution</h2></div><span className={styles.currencyTag}>{currency}</span></div>
            <div className={styles.bucketTrack} role="img" aria-label={`Aging distribution totaling ${money(totalOutstanding, currency)}`}>
              {AGE_BUCKETS.map((key) => {
                const amount = amountByBucket.get(key) ?? 0;
                const width = totalOutstanding > 0 ? (amount / totalOutstanding) * 100 : 0;
                return <span key={key} className={`${styles.segment} ${styles[BUCKET_STYLE[key]]}`} style={{ width: `${width}%` }} title={`${buckets.find((bucket) => bucket.bucket === key)?.label ?? key}: ${money(amount, currency)}`} />;
              })}
            </div>
            <div className={styles.bucketGrid}>
              {AGE_BUCKETS.map((key) => {
                const bucket = buckets.find((item) => item.bucket === key);
                const amount = bucket?.amount ?? 0;
                return <article key={key} className={`${styles.bucket} ${styles[BUCKET_STYLE[key]]}`}>
                  <span>{bucket?.label ?? key.replaceAll("_", "–")}</span><strong>{money(amount, currency)}</strong><small>{bucket?.invoice_count ?? 0} invoice{bucket?.invoice_count === 1 ? "" : "s"}</small>
                </article>;
              })}
            </div>
          </section>

          <section className={styles.panel} aria-labelledby="aging-schedule-title">
            <div className={styles.panelHead}><div><div className="panel-kicker">Supplier breakdown</div><h2 id="aging-schedule-title">Aging schedule</h2></div><span className={styles.rowCount}>{aging.data.rows.length} supplier{aging.data.rows.length === 1 ? "" : "s"}</span></div>
            {!aging.data.rows.length ? <EmptyState title="No supplier-linked balances" message="The report has outstanding balances, but the API did not return supplier-linked rows for them." /> : <div className={styles.tableScroll}>
              <div className={styles.table} role="table" aria-label="Supplier aging schedule">
                <div className={styles.tableHead} role="row"><span role="columnheader">Supplier</span><span role="columnheader">Total</span><span role="columnheader">Current</span><span role="columnheader">1–30 days</span><span role="columnheader">31–60 days</span><span role="columnheader">61–90 days</span><span role="columnheader">90+ days</span></div>
                {aging.data.rows.map((row) => <Link key={row.vendor_id} href={`/dashboard/vendors/${encodeURIComponent(row.vendor_id)}?${new URLSearchParams({ returnTo: "/dashboard/ap/aging", returnLabel: "Aging analysis" }).toString()}`} className={styles.row} role="row">
                  <span role="cell" data-label="Supplier">{row.vendor_name}</span><strong role="cell" data-label="Total">{money(row.total, currency)}</strong><span role="cell" data-label="Current">{money(row.current, currency)}</span><span role="cell" data-label="1–30 days">{money(row.d1_30, currency)}</span><span role="cell" data-label="31–60 days">{money(row.d31_60, currency)}</span><span role="cell" data-label="61–90 days">{money(row.d61_90, currency)}</span><span role="cell" data-label="90+ days" className={row.d90_plus > 0 ? styles.longOverdue : undefined}>{money(row.d90_plus, currency)}</span>
                </Link>)}
              </div>
            </div>}
          </section>
        </>}
      </> : null}
    </main>
  </DashboardLayout>;
}
