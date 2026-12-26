"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueries } from "@tanstack/react-query";
import type { MatchingReceipt } from "@/api/ap";
import { apApi } from "@/api/ap";
import type { PurchaseOrderRow } from "@/api/purchase-orders";
import { receiptValue } from "@/lib/goodsReceipts";
import { Icon, UNKNOWN_FIGURE, figure, titleCase } from "./ui";
import { BoardActionBar, BoardCardGrid, BoardLinkAction, BoardPage, BoardSecondaryAction, BoardSummaryCard } from "./BoardKit";
import { DataTable, EmptyState, ErrorState, LoadingState, StatusBadge, type Column } from "@/components/v3";

interface RegisterReceipt extends MatchingReceipt {
  poId: string;
  poNumber: string;
  vendorName: string;
  currency: string;
  notes?: string | null;
  source?: string | null;
}

function extractDeliveryNote(notes?: string | null) {
  if (!notes) return "—";
  const match = notes.match(/Delivery note:\s*([^·]+)/i);
  if (match) return match[1].trim();
  const first = notes.split("·")[0]?.trim();
  return first && !/^Warehouse:/i.test(first) ? first : "—";
}
function extractWarehouse(notes?: string | null) {
  if (!notes) return "—";
  const match = notes.match(/Warehouse:\s*([^·]+)/i);
  return match ? match[1].trim() : "—";
}
export function GoodsReceiptsRegisterView({
  orders,
  ordersLoading,
  ordersError = false,
  onRecord,
  onViewOrders,
  onViewVariance,
  onRefresh,
}: {
  orders: PurchaseOrderRow[];
  ordersLoading: boolean;
  /** The purchase-order read failed, so "no receipts" is unknown, not zero. */
  ordersError?: boolean;
  onRecord: () => void;
  onViewOrders: () => void;
  onViewVariance: () => void;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "verified" | "pending">("all");
  const [refreshTick, setRefreshTick] = useState(0);
  const [page, setPage] = useState(1);
  const [dateFilter, setDateFilter] = useState<"this_month" | "last_30" | "all">("this_month");
  const SCOPE_PO_LIMIT = 10;
  const PAGE_SIZE = 10;

  const sourceOrders = useMemo(() => orders.slice(0, SCOPE_PO_LIMIT), [orders]);
  const receiptQueries = useQueries({
    queries: sourceOrders.map((po) => ({
      queryKey: ["grn-register", po.id, refreshTick],
      queryFn: () => apApi.listMatchingReceipts(po.id),
      enabled: Boolean(po.id),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const loadingReceipts = receiptQueries.some((q) => q.isLoading);
  // A receipt read that failed is not a receipt that does not exist. When every read
  // failed, the register is unreadable; when some did, the readable rows are shown and
  // the gap is stated. Neither case may become a confident "0 GRNs".
  const receiptsFailed = receiptQueries.filter((q) => q.isError).length;
  const receiptsError = sourceOrders.length > 0 && receiptsFailed >= sourceOrders.length;
  const receiptsPartial = !receiptsError && receiptsFailed > 0;

  const receipts: RegisterReceipt[] = useMemo(() => {
    const out: RegisterReceipt[] = [];
    receiptQueries.forEach((q, index) => {
      const po = sourceOrders[index];
      (q.data ?? []).forEach((receipt) => {
        out.push({
          ...receipt,
          poId: po.id,
          poNumber: po.po_number,
          vendorName: po.vendor_name || "Unassigned supplier",
          currency: po.currency,
          notes: (receipt as { notes?: string | null }).notes,
          source: (receipt as { source?: string | null }).source,
        });
      });
    });
    return out.sort((a, b) => new Date(b.received_at || 0).getTime() - new Date(a.received_at || 0).getTime());
  }, [receiptQueries, sourceOrders]);

  // Coverage: receipts are read per purchase order, for a bounded number of orders.
  // Anything short of every order is stated, never presented as an organisation-wide total.
  const scopeIncomplete = orders.length > sourceOrders.length;
  const coveragePartial = scopeIncomplete || receiptsPartial;
  const coverageLabel = ordersError || receiptsError
    ? "coverage unknown"
    : coveragePartial
      ? `partial: ${sourceOrders.length - receiptsFailed} of ${orders.length} purchase orders read`
      : "all loaded purchase orders read";

  // "Receipt required" is the number of in-scope purchase orders with no receipt on record.
  const orderIdsWithReceipt = new Set(receipts.map((r) => r.poId));
  const ordersWithoutReceipt = sourceOrders.filter((po) => !orderIdsWithReceipt.has(po.id)).length;

  // Accepted units from receipt lines only (never from ordered or invoiced quantities).
  function acceptedUnitsFor(receipt: MatchingReceipt): number | null {
    const lines = receipt.lines ?? [];
    if (!lines.length) return null;
    let total = 0;
    for (const line of lines) {
      const accepted = line.quantity_accepted !== null && line.quantity_accepted !== undefined && line.quantity_accepted !== ""
        ? Number(line.quantity_accepted)
        : Number(line.quantity_received) - Number(line.quantity_rejected ?? 0);
      if (!Number.isFinite(accepted) || accepted < 0) return null;
      total += accepted;
    }
    return total;
  }
  // Unknown is not zero: if any receipt's accepted quantity cannot be read the
  // register total is unknown, never a partial sum presented as the total.
  const acceptedPerReceipt = receipts.map(acceptedUnitsFor);
  const acceptedUnits: number | null = receipts.length
    ? acceptedPerReceipt.some((value) => value === null)
      ? null
      : acceptedPerReceipt.reduce<number>((sum, value) => sum + (value as number), 0)
    : 0;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const inDateRange = (receivedAt: string | undefined) => {
    if (dateFilter === "all") return true;
    const t = receivedAt ? new Date(receivedAt).getTime() : NaN;
    if (!Number.isFinite(t)) return true;
    return t >= (dateFilter === "this_month" ? monthStart : thirtyDaysAgo);
  };

  const filtered = receipts.filter((receipt) => {
    const isVerified = ["confirmed", "complete", "posted"].includes(String(receipt.status || "").toLowerCase());
    if (statusFilter === "verified" && !isVerified) return false;
    if (statusFilter === "pending" && isVerified) return false;
    if (!inDateRange(receipt.received_at)) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [receipt.receipt_number, receipt.poNumber, receipt.vendorName, extractDeliveryNote(receipt.notes), extractWarehouse(receipt.notes)]
      .some((v) => String(v || "").toLowerCase().includes(q));
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedReceipts = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);


  function exportCsv() {
    // Values are exported with their own currency, and an unpriced receipt exports an
    // empty amount instead of a fabricated 0.00 that a spreadsheet would add up.
    const header = ["GRN Number", "Delivery Note Ref", "PO Number", "Supplier Name", "Date Received", "Warehouse Dock", "Currency", "Total Value", "Status"];
    const rows = filtered.map((r) => {
      const value = receiptValue(r);
      return [
        r.receipt_number || r.id, extractDeliveryNote(r.notes), r.poNumber, r.vendorName,
        r.received_at || "", extractWarehouse(r.notes), r.currency || "",
        value === null ? "" : value.toFixed(2), titleCase(String(r.status || "pending")),
      ];
    }).map((cells) => cells.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(","));
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "goods-receipts-register.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  const columns: Column<RegisterReceipt>[] = [
    {
      key: "receipt",
      label: "Receipt",
      cellClassName: "v3-table-cell-strong",
      render: (receipt) => receipt.receipt_number || `GRN-${receipt.id.slice(0, 6)}`,
    },
    {
      key: "po",
      label: "Purchase order",
      render: (receipt) => <span className="sp-cell-muted">{receipt.poNumber}</span>,
    },
    {
      key: "quantity",
      label: "Quantity",
      render: (receipt) => {
        const status = String(receipt.status || "").toLowerCase();
        const verified = ["confirmed", "complete", "posted"].includes(status);
        const units = acceptedUnitsFor(receipt);
        return <span className="sp-cell-muted">{units === null ? "Not returned" : verified ? `${units} accepted` : "Draft"}</span>;
      },
    },
    {
      key: "status",
      label: "Status",
      render: (receipt) => {
        const status = String(receipt.status || "").toLowerCase();
        const verified = ["confirmed", "complete", "posted"].includes(status);
        return <StatusBadge tone={verified ? "success" : "warning"}>{verified ? "Confirmed" : "Not confirmed"}</StatusBadge>;
      },
    },
    {
      key: "open",
      // Approved panel: `Open ›` has no column heading above it.
      label: "",
      align: "end",
      render: (receipt) => (
        <Link
          href={`/dashboard/purchase-orders/${encodeURIComponent(receipt.poId)}?evidence=${encodeURIComponent(receipt.id)}`}
          className="sp-row-open"
        >
          Open<span aria-hidden="true"> ›</span>
        </Link>
      ),
    },
  ];

  const unreadable = ordersError || receiptsError;

  return (
    <BoardPage
      title="Goods receipt register"
      subtitle="Track received goods and their linked purchase orders."
      action={
        /* Approved panel shows this action as the quiet pill with the HOLD
           mark beside it — receipt writing stays on its financial hold. */
        <BoardSecondaryAction onClick={onRecord} note="· HOLD">
          Record goods receipt
        </BoardSecondaryAction>
      }
      footer={
        <BoardActionBar>
          <BoardLinkAction onClick={onViewOrders}>‹ Back to PO</BoardLinkAction>
        </BoardActionBar>
      }
    >
      {receiptsPartial && (
        <p role="status" className="sp-inline-alert">
          {receiptsFailed} of {sourceOrders.length} purchase-order receipt reads failed, so the rows and totals below are partial.
        </p>
      )}
      {scopeIncomplete && !ordersError && !receiptsError && (
        <p role="status" className="sp-inline-alert">
          Receipts were read for the {sourceOrders.length} most recent purchase orders of the {orders.length} loaded, so every count and total on this page is partial coverage — not an organisation-wide register.
        </p>
      )}

      <div className="sp-filter-row sp-filter-row--three">
        <label className="v3-field">
          <span className="v3-label">Search</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="search" size={18} /></span>
            <input
              aria-label="Filter goods receipts"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="GRN / PO / supplier"
              className="v3-input sp-input--with-icon"
            />
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Status</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Receipt status filter"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as "all" | "verified" | "pending"); setPage(1); }}
              className="v3-select sp-input--with-icon"
            >
              <option value="all">All</option>
              <option value="verified">Confirmed</option>
              <option value="pending">Not confirmed</option>
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Receipt date</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="calendar_month" size={18} /></span>
            <select
              aria-label="Receipt date filter"
              value={dateFilter}
              onChange={(e) => { setDateFilter(e.target.value as "this_month" | "last_30" | "all"); setPage(1); }}
              className="v3-select sp-input--with-icon"
            >
              <option value="this_month">This month</option>
              <option value="last_30">Last 30 days</option>
              <option value="all">All dates</option>
            </select>
          </span>
        </label>
      </div>

      <BoardCardGrid>
        <BoardSummaryCard
          icon="inventory_2"
          tone="amber"
          figure
          title="Receipt required"
          value={unreadable || loadingReceipts || ordersLoading ? UNKNOWN_FIGURE : `${ordersWithoutReceipt} POs`}
        />
        <BoardSummaryCard
          icon="check_circle"
          tone="blue"
          figure
          title="Unallocated accepted"
          value={
            unreadable || loadingReceipts || ordersLoading
              ? UNKNOWN_FIGURE
              : acceptedUnits === null
                ? UNKNOWN_FIGURE
                // the panel states the unit qualifier: accepted units are never a
                // cross-item total, so the figure is never read as one
                : `${acceptedUnits} units (not cross-item total)`
          }
        />
      </BoardCardGrid>

      {/* The approved panel carries no caption under the record cards. Coverage
          is disclosed only when it is partial or unreadable, which is the case
          the panel does not cover and financial correctness requires. */}
      {(ordersError || receiptsError || receiptsPartial || scopeIncomplete) && (
        <p className="sp-board-note" role="status">
          {coverageLabel} · {figure(receipts.length, !unreadable)} GRNs in scope
        </p>
      )}

      {ordersLoading || loadingReceipts ? (
        <LoadingState title="Loading goods receipts" />
      ) : ordersError ? (
        <ErrorState
          title="The register could not be read"
          body="The purchase orders behind this register could not be read, so receipts cannot be listed. This is not a confirmation that no receipts exist."
          action={
            <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="v3-btn v3-btn--primary">
              Retry
            </button>
          }
        />
      ) : receiptsError ? (
        <ErrorState
          title="The register could not be read"
          body="The goods receipts for these purchase orders could not be read, so this register is incomplete. This is not a confirmation that no receipts exist."
          action={
            <button type="button" onClick={() => { setRefreshTick((t) => t + 1); onRefresh(); }} className="v3-btn v3-btn--primary">
              Retry
            </button>
          }
        />
      ) : receiptQueries.every((q) => q.isError) && !orders.length ? (
        <EmptyState title="No purchase orders available" body="No purchase orders are available to load receipt records." />
      ) : !filtered.length ? (
        <EmptyState
          title={search || statusFilter !== "all" ? "No goods receipts match" : "No goods receipts recorded"}
          body={
            search || statusFilter !== "all"
              ? "Try another filter or search term."
              : "Record a goods receipt against an open purchase order to see it here."
          }
        />
      ) : (
        <>
          <DataTable columns={columns} rows={pagedReceipts} rowKey={(receipt) => receipt.id} caption="Goods receipt register" />
          <div className="sp-pagination">
            <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹ Previous</button>
            <span>Page {currentPage} of {pageCount}</span>
            <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>Next ›</button>
          </div>
        </>
      )}
    </BoardPage>
  );
}
