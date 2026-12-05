"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, ShieldCheck, ShieldX, Clock3, ArrowUpRight } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageError, PageLoading, EmptyState } from "@/components/ui/PageState";
import { usePaymentQueue } from "@/hooks/useAP";
import type { PaymentAuthorizationStatus } from "@/api/ap";
import { filterPaymentQueueRows, summarizePaymentQueue, type PaymentAuthorizationFilter } from "@/lib/apReports";
import styles from "./PaymentsPage.module.css";

const STATUS_LABEL: Record<PaymentAuthorizationStatus, string> = {
  authorized: "Authorized",
  blocked: "Blocked",
  needs_review: "Needs review",
  override_required: "Override required",
};

function money(value: number | null, currency: string | null) {
  if (value === null) return "—";
  if (!currency) return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value); }
  catch { return `${currency} ${value.toLocaleString()}`; }
}

function formatDate(value: string | null) {
  if (!value) return "Not set";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString(undefined, { dateStyle: "medium" });
}

export default function PaymentQueuePage() {
  const queue = usePaymentQueue();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PaymentAuthorizationFilter>("all");
  const rows = useMemo(() => queue.data ?? [], [queue.data]);
  const summary = useMemo(() => summarizePaymentQueue(rows), [rows]);
  const filteredRows = useMemo(() => filterPaymentQueueRows(rows, search, status), [rows, search, status]);

  return <DashboardLayout>
    <main className={styles.page}>
      <header className="page-head">
        <div><div className="eyebrow">Accounts payable</div><h1 className="page-title">Payment visibility</h1><p className="page-subtitle">Review payment authorization checks for approved bills.</p></div>
        <nav className="ap-subnav" aria-label="AP reports">
          <Link href="/dashboard/ap" className="ap-subnav-item">Overview</Link>
          <Link href="/dashboard/ap/aging" className="ap-subnav-item">Aging</Link>
          <Link href="/dashboard/ap/exceptions" className="ap-subnav-item">Exceptions</Link>
          <Link href="/dashboard/ap/payments" className="ap-subnav-item active" aria-current="page">Payments</Link>
          <Link href="/dashboard/settings/ap-rules" className="ap-subnav-item">AP settings</Link>
        </nav>
      </header>

      <div className={styles.boundary} role="note">InvoiAI displays authorization status only. It does not hold funds, initiate transfers, or confirm that a supplier was paid.</div>

      {queue.isLoading ? <PageLoading variant="table" rows={5} /> : queue.isError ? <PageError title="Payment authorization data isn't available" message="The read-only queue requires workspace payment authorization access. No payment action was performed." onRetry={queue.refetch} /> : !rows.length ? <EmptyState icon={ShieldCheck} title="No bills in the authorization queue" message="Approved bills that have payment authorization records will appear here." /> : <>
        <section className={styles.summary} aria-label="Returned authorization statuses">
          <article><span><ShieldCheck size={17} aria-hidden="true" /> Checks passed</span><strong>{summary.authorized}</strong></article>
          <article><span><Clock3 size={17} aria-hidden="true" /> Needs review</span><strong>{summary.needs_review}</strong></article>
          <article><span><ShieldX size={17} aria-hidden="true" /> Blocked</span><strong>{summary.blocked + summary.override_required}</strong></article>
        </section>

        <section className={styles.panel} aria-label="Payment authorization records">
          <div className={styles.filters}>
            <label className={styles.search}><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search supplier, invoice, ERP reference" aria-label="Search payment authorization records" /></label>
            <label className={styles.statusFilter}>Authorization status
              <select value={status} onChange={(event) => setStatus(event.target.value as PaymentAuthorizationFilter)}>
                <option value="all">All statuses</option>
                <option value="authorized">Authorized</option>
                <option value="needs_review">Needs review</option>
                <option value="blocked">Blocked</option>
                <option value="override_required">Override required</option>
              </select>
            </label>
            <span className={styles.resultCount}>{filteredRows.length} of {rows.length} records</span>
          </div>

          {!filteredRows.length ? <EmptyState title="No matching records" message="Change the search or authorization filter." /> : <div className={styles.list}>
            <div className={styles.listHead}><span>Bill</span><span>Amount</span><span>Due</span><span>Authorization</span></div>
            {filteredRows.map((row) => <article key={row.document_id} className={styles.row}>
              <div className={styles.bill}>
                <span className={styles.vendor}>{row.vendor_name || "Unknown supplier"}</span>
                <Link href={`/dashboard/document/${encodeURIComponent(row.document_id)}/ap-processing?${new URLSearchParams({ returnTo: "/dashboard/ap/payments", returnLabel: "Payment visibility" }).toString()}`} className={styles.invoice}>{row.document_number || row.document_id.slice(0, 8)}<ArrowUpRight size={13} aria-hidden="true" /></Link>
                {row.erp_bill_id && <small>ERP bill · {row.erp_bill_id}</small>}
              </div>
              <strong className={styles.amount}>{money(row.amount, row.currency)}</strong>
              <span className={styles.due} data-label="Due date">{formatDate(row.due_date)}</span>
              <div className={styles.authorization} data-label="Authorization status"><span className={`status-pill ${row.authorization_status === "authorized" ? "good" : row.authorization_status === "needs_review" ? "warn" : "danger"}`}>{STATUS_LABEL[row.authorization_status]}</span>{row.blocked_reasons.length > 0 && <small>{row.blocked_reasons.join(" · ")}</small>}</div>
            </article>)}
          </div>}
        </section>
      </>}
    </main>
  </DashboardLayout>;
}
