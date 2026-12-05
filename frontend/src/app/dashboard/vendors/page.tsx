"use client";
// Vendors — /dashboard/vendors

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search, RotateCcw, ShieldAlert, ChevronRight, Star, Ban } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageLoading, PageError, EmptyState } from "@/components/ui/PageState";
import { useVendorsList } from "@/hooks/useAP";
import styles from "./VendorsPage.module.css";

function money(n: number, currency = "USD") {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
}

export default function VendorsPage() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [riskLevel, setRiskLevel] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const vendors = useVendorsList({ search: debouncedSearch || undefined, risk_level: riskLevel || undefined });
  const hasFilters = !!search || !!riskLevel;

  return (
    <DashboardLayout>
      <div className={`page-head ${styles.pageHead}`}>
        <div>
          <div className="eyebrow">Accounts payable</div>
          <h1 className="page-title">Suppliers</h1>
          <p className="page-subtitle">Supplier records, spend, open balance and risk.</p>
        </div>
      </div>

      <div className={`ap-filters ${styles.filters}`}>
        <label className={`ap-filter-search ${styles.search}`}>
          <Search size={14} aria-hidden="true" />
          <input type="search" aria-label="Search suppliers" placeholder="Search suppliers" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label className={styles.riskFilter}>Risk
          <select className="ap-filter-select" aria-label="Filter suppliers by risk" value={riskLevel} onChange={(e) => setRiskLevel(e.target.value)}>
            <option value="">All risk</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </label>
        <button type="button" className="ap-filter-reset" onClick={() => { setSearch(""); setRiskLevel(""); }} disabled={!hasFilters} aria-label="Clear supplier filters">
          <RotateCcw size={13} /> Reset
        </button>
      </div>

      <section className={styles.listPanel} aria-label="Supplier directory">
        {vendors.isLoading ? (
          <PageLoading variant="table" rows={8} />
        ) : vendors.isError ? (
          <PageError onRetry={vendors.refetch} />
        ) : !vendors.data?.length ? (
          <EmptyState
            icon={ShieldAlert}
            title={hasFilters ? "No vendors match" : "No vendors yet"}
            message={hasFilters ? "Try a different search or risk level." : "Vendors appear automatically the first time you receive an invoice from them."}
          />
        ) : (
          <div className={styles.list} role="table" aria-label="Supplier directory">
            <div className={styles.listHead} role="row">
              <span role="columnheader">Supplier</span>
              <span role="columnheader">Total spend</span>
              <span role="columnheader">Open balance</span>
              <span role="columnheader">Risk</span>
              <span role="columnheader" aria-label="Open supplier" />
            </div>
            {vendors.data.map((v) => (
              <Link key={v.id} href={`/dashboard/vendors/${encodeURIComponent(v.id)}`} className={styles.row} role="row">
                <span className={styles.supplier} role="cell">
                  {v.name}
                  {v.is_preferred && <Star size={13} aria-label="Preferred supplier" className={styles.preferred} />}
                  {v.is_blocked && <Ban size={13} aria-label="Blocked supplier" className={styles.blocked} />}
                </span>
                <span className={styles.amount} role="cell" data-label="Total spend">{money(v.total_spend, v.currency)}</span>
                <span className={styles.amount} role="cell" data-label="Open balance">{money(v.open_balance, v.currency)}</span>
                <span className={styles.risk} role="cell" data-label="Risk">
                  <span className={styles.riskTrack} aria-hidden="true">
                    <span className={`${styles.riskFill} ${styles[v.risk_level]}`} style={{ width: `${Math.max(0, Math.min(100, v.risk_score))}%` }} />
                  </span>
                  <span className={`${styles.riskLabel} ${styles[v.risk_level]}`}>{v.risk_level}</span>
                </span>
                <span role="cell" className={styles.arrowCell}><ChevronRight size={16} className={styles.arrow} aria-hidden="true" /></span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </DashboardLayout>
  );
}
