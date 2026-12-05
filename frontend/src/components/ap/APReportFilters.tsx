"use client";

import { RotateCcw, Search } from "lucide-react";
import type { APDashboardFilters, InvoiceStatusFilter } from "@/api/ap";
import styles from "./APReportFilters.module.css";

const STATUS_OPTIONS: { value: InvoiceStatusFilter | ""; label: string }[] = [
  { value: "", label: "All invoice statuses" },
  { value: "open", label: "Open" },
  { value: "overdue", label: "Overdue" },
  { value: "partially_paid", label: "Partially paid" },
  { value: "awaiting_approval", label: "Awaiting approval" },
  { value: "approved", label: "Approved" },
  { value: "payment_ready", label: "Payment ready" },
  { value: "match_exception", label: "Match exception" },
  { value: "coding_exception", label: "Coding exception" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
];

export function APReportFilters({
  filters,
  onChange,
  currencies,
  defaultReportingCurrency,
}: {
  filters: APDashboardFilters;
  onChange: (next: APDashboardFilters) => void;
  currencies: string[];
  defaultReportingCurrency?: string;
}) {
  const currencyOptions = [...new Set([defaultReportingCurrency, ...currencies].filter((value): value is string => Boolean(value)))];
  const update = <K extends keyof APDashboardFilters>(key: K, value: APDashboardFilters[K]) => {
    onChange({ ...filters, [key]: value || undefined });
  };

  const hasFilters = Object.entries(filters).some(([key, value]) => key !== "reporting_currency" && Boolean(value));

  return <div className={styles.filters} aria-label="AP report filters">
    <label className={styles.search}>
      <Search size={15} aria-hidden="true" />
      <input type="search" aria-label="Search supplier or invoice" placeholder="Search supplier or invoice" value={filters.search ?? ""} onChange={(event) => update("search", event.target.value)} />
    </label>
    <label className={styles.field}>Invoice date from
      <input type="date" value={filters.date_from ?? ""} onChange={(event) => update("date_from", event.target.value)} />
    </label>
    <label className={styles.field}>Invoice date through
      <input type="date" value={filters.date_to ?? ""} onChange={(event) => update("date_to", event.target.value)} />
    </label>
    <label className={styles.field}>Status
      <select value={filters.status ?? ""} onChange={(event) => update("status", (event.target.value || undefined) as InvoiceStatusFilter | undefined)}>
        {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
    <label className={styles.field}>Invoice currency
      <select value={filters.currency ?? ""} onChange={(event) => update("currency", event.target.value)}>
        <option value="">All currencies</option>
        {currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </select>
    </label>
    <label className={styles.field}>Reporting currency
      <select value={filters.reporting_currency ?? defaultReportingCurrency ?? ""} onChange={(event) => update("reporting_currency", event.target.value)}>
        {!defaultReportingCurrency && <option value="">Organization default</option>}
        {currencyOptions.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </select>
    </label>
    <button type="button" className={styles.reset} onClick={() => onChange({ reporting_currency: defaultReportingCurrency })} disabled={!hasFilters}>
      <RotateCcw size={14} aria-hidden="true" /> Reset
    </button>
  </div>;
}
