"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, FileStack, RotateCcw, Search } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageLoading, PageError, EmptyState } from "@/components/ui/PageState";
import { usePurchaseOrders } from "@/hooks/useApprovalsInsightsPO";
import type { PurchaseOrderStatus } from "@/api/purchase-orders";
import { buildPurchaseOrderDetailHref } from "@/lib/purchaseOrderNavigation";
import styles from "./PurchaseOrdersPage.module.css";

const PAGE_SIZE = 25;

function money(n: number, currency = "USD") {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
}

function fmtDate(d: string | null) {
  if (!d) return "—";
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const STATUS_TONE: Record<PurchaseOrderStatus, string> = {
  open: "neutral",
  partially_matched: "warn",
  matched: "good",
};

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  open: "Open",
  partially_matched: "Partially matched",
  matched: "Matched",
};

export default function PurchaseOrdersPage() {
  return <Suspense fallback={<DashboardLayout><PageLoading variant="table" rows={7} /></DashboardLayout>}><PurchaseOrdersContent /></Suspense>;
}

function PurchaseOrdersContent() {
  const searchParams = useSearchParams();
  return <PurchaseOrdersState
    key={searchParams.toString()}
    initialSearch={searchParams.get("search") ?? ""}
    initialIsOpen={searchParams.get("is_open") ?? ""}
    initialVendorId={searchParams.get("vendor_id") ?? ""}
    initialOffset={Math.max(0, Number.parseInt(searchParams.get("offset") ?? "0", 10) || 0)}
  />;
}

function PurchaseOrdersState({ initialSearch, initialIsOpen, initialVendorId, initialOffset }: {
  initialSearch: string;
  initialIsOpen: string;
  initialVendorId: string;
  initialOffset: number;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [isOpen, setIsOpen] = useState(initialIsOpen);
  const [vendorId, setVendorId] = useState(initialVendorId);
  const [offset, setOffset] = useState(initialOffset);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const orders = usePurchaseOrders({
    search: debouncedSearch || undefined,
    is_open: isOpen === "" ? undefined : isOpen === "true",
    vendor_id: vendorId || undefined,
    limit: PAGE_SIZE,
    offset,
  });
  const hasFilters = !!search || isOpen !== "" || !!vendorId;
  const total = orders.data?.total ?? 0;
  const responseLimit = orders.data?.limit || PAGE_SIZE;
  const pageStart = total ? (orders.data?.offset ?? offset) + 1 : 0;
  const pageEnd = Math.min((orders.data?.offset ?? offset) + (orders.data?.items.length ?? 0), total);
  const returnContext = { search: debouncedSearch, isOpen: isOpen === "" ? undefined : isOpen === "true", vendorId, limit: PAGE_SIZE, offset };

  return (
    <DashboardLayout>
      <main className={styles.page}>
        <header className={styles.header}>
          <div><div className="eyebrow">Accounts payable</div><h1 className="page-title">Purchase orders</h1></div>
          <p className="page-subtitle">Orders and their recorded invoice matching status.</p>
        </header>

        <div className={`ap-filters ${styles.filters}`}>
          <label className={`ap-filter-search ${styles.search}`}>
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Search purchase orders" placeholder="Search PO number or supplier" value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} />
          </label>
          <label className={styles.statusFilter}>PO status
            <select className="ap-filter-select" aria-label="Filter by purchase order status" value={isOpen} onChange={(event) => { setIsOpen(event.target.value); setOffset(0); }}>
              <option value="">All orders</option><option value="true">Open orders</option><option value="false">Closed orders</option>
            </select>
          </label>
          <button type="button" className="ap-filter-reset" onClick={() => { setSearch(""); setIsOpen(""); setVendorId(""); setOffset(0); }} disabled={!hasFilters} aria-label="Clear purchase order filters"><RotateCcw size={14} /> Reset</button>
        </div>

        <section className={styles.panel} aria-label="Purchase order directory">
          {orders.isLoading ? <PageLoading variant="table" rows={7} /> : orders.isError ? <PageError title="Couldn't load purchase orders" onRetry={orders.refetch} /> : !orders.data?.items.length ? (
            <EmptyState icon={FileStack} title={hasFilters ? "No purchase orders match" : "No purchase orders yet"} message={hasFilters ? "Try another search or filter." : "Purchase orders available to this workspace will appear here."} />
          ) : <>
            {vendorId && <div className={styles.filterNotice}>Filtered to one supplier <button type="button" onClick={() => { setVendorId(""); setOffset(0); }}>Clear</button></div>}
            <div className={styles.table} role="table" aria-label="Purchase orders">
              <div className={styles.tableHead} role="row"><span role="columnheader">PO number</span><span role="columnheader">Supplier</span><span role="columnheader">Amount</span><span role="columnheader">Matched</span><span role="columnheader">Match status</span><span role="columnheader">Issued</span></div>
              {orders.data.items.map((po) => <Link key={po.id} href={buildPurchaseOrderDetailHref(po.id, returnContext)} className={styles.row} role="row">
                <span role="cell" className={styles.poNumber} data-label="PO number">{po.po_number}</span>
                <span role="cell" className={styles.supplier} data-label="Supplier">{po.vendor_name || "Unassigned supplier"}</span>
                <span role="cell" className={styles.money} data-label="Amount">{money(po.amount, po.currency)}</span>
                <span role="cell" className={styles.money} data-label="Matched">{money(po.matched_amount, po.currency)}</span>
                <span role="cell" className={styles.statusCell} data-label="Match status"><span className={`status-pill ${STATUS_TONE[po.status]}`}>{STATUS_LABEL[po.status]}</span><span className={styles.openState}>{po.is_open ? "Open PO" : "Closed PO"}</span></span>
                <span role="cell" className={styles.date} data-label="Issued">{fmtDate(po.issued_date)}{po.expiry_date && <small>Expires {fmtDate(po.expiry_date)}</small>}</span>
                <ChevronRight className={styles.arrow} size={16} aria-hidden="true" />
              </Link>)}
            </div>
            <footer className={styles.pagination} aria-label="Purchase order pages">
              <span aria-live="polite">Showing {pageStart}–{pageEnd} of {total}</span>
              <div><button type="button" aria-label="Previous page" onClick={() => setOffset(Math.max(0, offset - responseLimit))} disabled={offset <= 0 || orders.isFetching}><ChevronLeft size={16} /></button><span>Page {Math.floor((orders.data?.offset ?? offset) / responseLimit) + 1}</span><button type="button" aria-label="Next page" onClick={() => setOffset(offset + responseLimit)} disabled={offset + responseLimit >= total || orders.isFetching}><ChevronRight size={16} /></button></div>
            </footer>
          </>}
        </section>
      </main>
    </DashboardLayout>
  );
}
