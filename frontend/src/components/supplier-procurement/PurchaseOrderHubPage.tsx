"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { usePurchaseOrderDetails, usePurchaseOrderReceiptLists, usePurchaseOrderReceipts, useWorkspacePurchaseOrders } from "@/hooks/useApprovalsInsightsPO";
import { useAPActionAccess } from "@/hooks/useAP";
import { GoodsReceiptsRegisterView } from "./GoodsReceiptsRegisterView";
import { BoardActionBar, BoardCardGrid, BoardLinkAction, BoardPage, BoardPrimaryAction, BoardSecondaryAction, BoardSummaryCard } from "./BoardKit";
import { DataTable, EmptyState, ErrorState, LoadingState, StatusBadge, type Column } from "@/components/v3";
import { MatchingVarianceView } from "./MatchingVarianceView";
import { RecordGoodsReceiptModal } from "./RecordGoodsReceiptModal";
import { CreatePurchaseOrderModal } from "./CreatePurchaseOrderModal";
import { Icon, UNKNOWN_FIGURE, errorDetail, figure, fmtDate, moneyIn } from "./ui";
import { aggregateScopeLabel, currencyScopeLabel, poCompletenessLabel, summarizePurchaseOrderTotals } from "@/lib/purchaseOrderTotals";
import { goodsReceiptSummary } from "@/lib/purchaseOrderReceived";
import { toCsv, type CsvValue } from "@/lib/csv";

type StatusFilter = "all" | "open" | "partial" | "matched" | "closed";

function derivedStatus(row: PurchaseOrderRow): Exclude<StatusFilter, "all"> {
  if (!row.is_open) return "closed";
  const amount = Number(row.amount || 0);
  const matched = Number(row.matched_amount || 0);
  if (matched <= 0) return "open";
  if (amount > 0 && matched >= amount) return "matched";
  return "partial";
}

export function PurchaseOrderHubPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const view = searchParams.get("view") === "receipts" ? "receipts" : searchParams.get("view") === "variance" ? "variance" : "orders";

  const ordersQuery = useWorkspacePurchaseOrders();
  const access = useAPActionAccess();
  const canRecord = access.isLoading || access.isError ? false : access.canManage;
  const orders = useMemo(() => ordersQuery.data?.items ?? [], [ordersQuery.data]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // PR-06's panel shows Search / Status / Currency / date only, so the ordering
  // is URL driven (`?sort=`), keeping the capability without extra chrome.
  const [sort] = useState(searchParams.get("sort") || "date_desc");
  const [periodFilter, setPeriodFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId] = useState<string | null>(searchParams.get("po"));
  const [recordOpen, setRecordOpen] = useState(searchParams.get("state") === "record-modal");
  const [createOpen, setCreateOpen] = useState(false);
  const [recordPoId, setRecordPoId] = useState<string | null>(searchParams.get("po"));
  const [notice, setNotice] = useState<string | null>(null);

  const selectedRow = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;
  const selectedReceipts = usePurchaseOrderReceipts(selectedRow?.id ?? null, Boolean(selectedRow?.id));

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = orders.filter((row) => {
      if (statusFilter !== "all" && derivedStatus(row) !== statusFilter) return false;
      if (!q) return true;
      return [row.po_number, row.vendor_name, row.description].some((v) => String(v || "").toLowerCase().includes(q));
    });
    return result.sort((a, b) => {
      if (sort === "amount_desc") return Number(b.amount) - Number(a.amount);
      if (sort === "unbilled_desc") return (Number(b.amount) - Number(b.matched_amount)) - (Number(a.amount) - Number(a.matched_amount));
      return new Date(b.issued_date || 0).getTime() - new Date(a.issued_date || 0).getTime();
    });
  }, [orders, search, statusFilter, sort]);

  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedOrders = filteredOrders.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Received progress comes from goods-receipt evidence only. A matched invoice is not a
  // delivery, so this register asks the receipt endpoint for each row it shows, and shows
  // "Unavailable" where that evidence did not answer.
  const evidenceIds = view === "orders" ? pagedOrders.map((o) => o.id) : [];
  const detailQueries = usePurchaseOrderDetails(evidenceIds);
  const receiptQueries = usePurchaseOrderReceiptLists(evidenceIds);
  const received = pagedOrders.map((_, i) => {
    const dq = detailQueries[i];
    const rq = receiptQueries[i];
    if (!dq || !rq) return { pending: true, failed: false, summary: null };
    if (dq.isPending || rq.isPending) return { pending: true, failed: false, summary: null };
    if (dq.isError || rq.isError) return { pending: false, failed: true, summary: null };
    return { pending: false, failed: false, summary: goodsReceiptSummary(dq.data, rq.data) };
  });
  const partialReceived = received.filter((r) => r.summary?.state === "partial").length;
  const receiptEvidenceUnavailable = received.filter((r) => r.failed || r.summary?.state === "unavailable").length;
  const receivedChecking = received.some((r) => r.pending);

  const openOrders = orders.filter((o) => o.is_open);
  // POs keep their own transaction currency, so totals are summed per currency (see helper).
  const totals = useMemo(() => summarizePurchaseOrderTotals(orders), [orders]);
  const { currency } = totals;
  const committedValue = totals.totals.committed;
  const totalCount = ordersQuery.data?.total ?? orders.length;
  const aggregatesComplete = ordersQuery.data?.complete ?? true;
  const aggregateScope = aggregateScopeLabel(orders.length, totalCount, aggregatesComplete, ordersQuery.data?.rawRows ?? orders.length);
  const currencyScope = currencyScopeLabel(totals.otherCurrencies);
  // A total that left rows out says so, and an unknown currency carries no symbol.
  const completenessScope = poCompletenessLabel(totals);
  const displayedCount = filteredOrders.length;

  function changeView(next: "orders" | "receipts" | "variance") {
    if (next === "orders") router.replace("/dashboard/purchase-orders");
    else router.replace(`/dashboard/purchase-orders?view=${next}`);
  }

  const effectiveRecordPoId = recordPoId || selectedRow?.id || openOrders[0]?.id || null;

  function openRecord(preferredId?: string) {
    if (!canRecord) {
      setNotice("You do not have permission to record goods receipts in this workspace.");
      return;
    }
    const target = preferredId || selectedRow?.id || openOrders[0]?.id || null;
    setRecordPoId(target);
    setRecordOpen(true);
  }

  if (view === "receipts") {
    return (
      <div className="sp-root">
            <GoodsReceiptsRegisterView
              orders={orders}
              ordersLoading={ordersQuery.isLoading}
              ordersError={ordersQuery.isError}
              onRecord={() => openRecord()}
              onViewOrders={() => changeView("orders")}
              onViewVariance={() => changeView("variance")}
              onRefresh={() => void ordersQuery.refetch()}
            />
        {createOpen && canRecord && (
          <CreatePurchaseOrderModal onClose={() => setCreateOpen(false)} onCreated={(message) => { setCreateOpen(false); setNotice(message); void ordersQuery.refetch(); }} />
        )}
        {recordOpen && canRecord && (
          <RecordGoodsReceiptModal
            orderId={effectiveRecordPoId}
            onClose={() => setRecordOpen(false)}
            onRecorded={(message) => { setRecordOpen(false); setNotice(message); void ordersQuery.refetch(); }}
          />
        )}
        {notice && <div role="status" className="fixed bottom-5 right-5 z-50 max-w-sm p-4 rounded-xl bg-[#EFFAF4] border border-[#0F6B4A]/25 shadow-lg flex items-start justify-between gap-3 sp-body-sm text-[#0F6B4A]"><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button></div>}
      </div>
    );
  }

  if (view === "variance") {
    return (
      <div className="sp-root">
        <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
          <div className="p-6 max-w-[1720px] mx-auto">
            <MatchingVarianceView
              onViewOrders={() => changeView("orders")}
              onViewReceipts={() => changeView("receipts")}
              orderCount={orders.length}
              receiptCount={selectedReceipts.data?.length ?? 0}
            />
          </div>
        </main>
      </div>
    );
  }

  const openCommitmentLabel = ordersQuery.data ? moneyIn(committedValue, currency) : UNKNOWN_FIGURE;

  function exportCsv() {
    const header = ["Purchase order", "Supplier", "Issued", "Total", "Currency", "Matched", "Status"];
    const rows: CsvValue[][] = filteredOrders.map((r) => [
      r.po_number, r.vendor_name ?? "", r.issued_date ?? "", r.amount, r.currency ?? "", r.matched_amount, derivedStatus(r),
    ]);
    const blob = new Blob([toCsv([header, ...rows])], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "purchase-orders.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  const columns: Column<PurchaseOrderRow>[] = [
    {
      key: "order",
      label: "Order",
      cellClassName: "v3-table-cell-strong",
      render: (row) => <span className="sp-nowrap">{row.po_number}</span>,
    },
    {
      key: "supplier",
      label: "Supplier",
      render: (row) => (
        <span className="sp-cell-stack">
          <span className="sp-cell-strong">{row.vendor_name || "Unassigned supplier"}</span>
          <span className="sp-cell-sub">
            {fmtDate(row.issued_date)}{row.description ? ` · ${row.description}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "total",
      label: "Total",
      align: "end",
      render: (row) => <span className="sp-cell-muted sp-num">{moneyIn(row.amount, row.currency)}</span>,
    },
    {
      key: "received",
      label: "Received",
      render: (row) => {
        const index = pagedOrders.findIndex((o) => o.id === row.id);
        const status = derivedStatus(row);
        const evidence = received[index];
        if (evidence?.pending) return <span className="sp-cell-muted">Checking receipt evidence…</span>;
        if (status === "closed" && evidence?.summary?.state === "not_received") return <span className="sp-cell-muted">Closed</span>;
        if (evidence?.failed || !evidence?.summary || evidence.summary.state === "unavailable") {
          return <span className="sp-cell-muted">Unavailable</span>;
        }
        const label = evidence.summary.label ?? "Unavailable";
        if (evidence.summary.state === "received") return <StatusBadge tone="success">{label}</StatusBadge>;
        if (evidence.summary.state === "partial") return <StatusBadge tone="warning">{label}</StatusBadge>;
        return <span className="sp-cell-muted">{label}</span>;
      },
    },
    {
      key: "open",
      // Approved panel: `Open ›` has no column heading above it.
      label: "",
      align: "end",
      render: (row) => (
        <Link href={`/dashboard/purchase-orders/${encodeURIComponent(row.id)}`} className="sp-row-open">
          Open<span aria-hidden="true"> ›</span>
        </Link>
      ),
    },
  ];

  return (
    <BoardPage
      title="Purchase order hub"
      subtitle="Track orders, deliveries and outstanding commitments."
      action={
        <BoardPrimaryAction onClick={() => router.push("/dashboard/purchase-orders/new")} disabled={!canRecord}>
          New purchase order
        </BoardPrimaryAction>
      }
      footer={
        <BoardActionBar>
          <BoardLinkAction onClick={exportCsv}>Export</BoardLinkAction>
        </BoardActionBar>
      }
      mobileAction={{ label: "New purchase order", href: "/dashboard/purchase-orders/new" }}
    >
      {notice && (
        <div role="status" className="sp-inline-notice">
          <span className="flex items-center gap-[var(--v3-space-2)]">
            <Icon name="info" size={18} />
            {notice}
          </span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <div className="sp-filter-row sp-filter-row--three">
        <label className="v3-field">
          <span className="v3-label">Search</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="search" size={18} /></span>
            <input
              aria-label="Search purchase orders"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="PO number or supplier"
              className="v3-input sp-input--with-icon"
            />
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Status</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Filter purchase orders by status"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as StatusFilter); setPage(1); }}
              className="v3-select sp-input--with-icon"
            >
              <option value="all">All</option>
              <option value="open">Open</option>
              <option value="partial">Partially matched</option>
              <option value="matched">Matched</option>
              <option value="closed">Closed</option>
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Currency / date</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="calendar_month" size={18} /></span>
            <select
              aria-label="Filter purchase orders by currency and period"
              value={periodFilter}
              onChange={(e) => { setPeriodFilter(e.target.value); setPage(1); }}
              className="v3-select sp-input--with-icon"
            >
              <option value="">All currencies · all periods</option>
              <option value="currency:G">Reporting currency · this quarter</option>
              <option value="currency:F">Reporting currency · this financial year</option>
            </select>
          </span>
        </label>
      </div>

      <BoardCardGrid>
        <BoardSummaryCard
          icon="description"
          tone="blue"
          figure
          title="Open commitments"
          value={openCommitmentLabel}
        />
        <BoardSummaryCard
          icon="receipt_long"
          tone="amber"
          figure
          title="Partially received"
          // A count is only stated when every receipt row was actually checked.
          // With rows that could not be read, "0 orders" would present an unknown
          // as a confirmed zero, so the card shows the unavailable marker and the
          // note below names how many rows are outstanding.
          value={
            ordersQuery.isError
              ? UNKNOWN_FIGURE
              : receivedChecking || receiptEvidenceUnavailable > 0
                ? UNKNOWN_FIGURE
                : `${partialReceived} orders`
          }
        />
      </BoardCardGrid>

      {/* The approved panel shows no caption under the record cards. This line
          is a financial disclosure, so it exists only when there is something
          to disclose: an unreadable read, an excluded currency, an unpriced row
          or receipt evidence that could not be checked. */}
      {(ordersQuery.isError ||
        Boolean(aggregateScope || currencyScope || completenessScope) ||
        receivedChecking ||
        receiptEvidenceUnavailable > 0) && (
        <p className="sp-board-note" role="status">
          {ordersQuery.isError
            ? "Purchase order totals unavailable"
            : <>{figure(totalCount, Boolean(ordersQuery.data))} purchase orders{aggregateScope ? ` ${aggregateScope}` : ""}{currencyScope}{completenessScope}</>}
          {ordersQuery.isError
            ? null
            : receivedChecking
              ? " · Reading goods-receipt evidence…"
              : receiptEvidenceUnavailable
                ? ` · ${receiptEvidenceUnavailable} row${receiptEvidenceUnavailable === 1 ? "" : "s"} could not be checked`
                : ""}
        </p>
      )}

      {ordersQuery.isLoading ? (
        <LoadingState title="Loading purchase orders" />
      ) : ordersQuery.isError ? (
        <ErrorState
          title="Could not load purchase orders"
          body={errorDetail(ordersQuery.error, "The purchase order hub could not be read.")}
          action={<button type="button" onClick={() => void ordersQuery.refetch()} className="v3-btn v3-btn--primary">Retry</button>}
        />
      ) : !pagedOrders.length ? (
        <EmptyState
          title={search || statusFilter !== "all" ? "No purchase orders match" : "No purchase orders yet"}
          body={
            search || statusFilter !== "all"
              ? "Try another search or status filter."
              : "Purchase orders synced from your ERP or created through the workspace API appear here."
          }
        />
      ) : (
        <>
          <DataTable columns={columns} rows={pagedOrders} rowKey={(row) => row.id} caption="Purchase order hub" />
          <div className="sp-pagination">
            <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹ Previous</button>
            <span>Page {currentPage} of {pageCount}</span>
            <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>Next ›</button>
          </div>
        </>
      )}

      {createOpen && canRecord && (
        <CreatePurchaseOrderModal onClose={() => setCreateOpen(false)} onCreated={(message) => { setCreateOpen(false); setNotice(message); void ordersQuery.refetch(); }} />
      )}

      {recordOpen && (
        <RecordGoodsReceiptModal
          orderId={effectiveRecordPoId}
          onClose={() => setRecordOpen(false)}
          onRecorded={(message) => { setRecordOpen(false); setNotice(message); void ordersQuery.refetch(); }}
        />
      )}
    </BoardPage>
  );
}
