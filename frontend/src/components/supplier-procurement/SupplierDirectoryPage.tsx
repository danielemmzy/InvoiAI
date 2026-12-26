"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { VendorListRow } from "@/api/ap";
import { useVendorsList } from "@/hooks/useAP";
import { VendorDocumentRequestsDrawer } from "./VendorDrawers";
import { AddSupplierMasterModal, StatementReconciliationModal } from "./SupplierDirectoryModals";
import { Icon, currencyOrNull, errorDetail, figure } from "./ui";
import { BoardActionBar, BoardCardGrid, BoardLinkAction, BoardPage, BoardPrimaryAction, BoardSummaryCard } from "./BoardKit";
import { DataTable, EmptyState, ErrorState, LoadingState, StatusBadge, type Column } from "@/components/v3";
import { BlockedVendorDirectory } from "./BlockedVendorDirectory";
import { isSupplierHold, resolveDirectorySelection, supplierStatus, summarizeSupplierStatuses } from "@/lib/supplierDirectoryStatus";
import { toCsv, type CsvValue } from "@/lib/csv";

type Segment = "all" | "active" | "hold" | "preferred";
type SortKey = "name" | "name_desc";

function vendorCode(row: VendorListRow) {
  const meta = row.metadata as Record<string, unknown> | undefined;
  const fromMeta = meta && typeof meta.supplier_code === "string" ? meta.supplier_code : null;
  if (fromMeta) return fromMeta;
  return row.id.length > 12 ? `#SUP-${row.id.slice(0, 6).toUpperCase()}` : row.id;
}

export function SupplierDirectoryPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const stateParam = searchParams.get("state") || "";
  const vendorParam = searchParams.get("vendor") || "";
  const clearStateParam = () => {
    if (!stateParam && !vendorParam) return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("state");
    next.delete("vendor");
    const qs = next.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
  };
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [riskLevel, setRiskLevel] = useState("");
  const [segment, setSegment] = useState<Segment>("all");
  const [currency, setCurrency] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(stateParam === "add-supplier");
  const [statementVendor, setStatementVendor] = useState<{ id: string; name: string } | null>(null);
  const [documentsVendor, setDocumentsVendor] = useState<{ id: string; name: string } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const vendors = useVendorsList({ search: debouncedSearch || undefined, risk_level: riskLevel || undefined });

  const rows = useMemo(() => vendors.data ?? [], [vendors.data]);
  // An explicit ?vendor= resolves exactly; an unresolved identity selects nobody rather
  // than another supplier's statement or documents.
  const selectedRow = resolveDirectorySelection(rows, vendorParam || null, stateParam === "blocked");

  const statusCounts = summarizeSupplierStatuses(rows);
  // A directory that is still loading, failed, or returned no readable list is not a
  // directory with zero active suppliers.
  const directoryReadable = !vendors.isLoading && !vendors.isError && Array.isArray(vendors.data);
  const currencies = useMemo(() => Array.from(new Set(rows.map((r) => r.currency || r.typical_currency).filter(Boolean))) as string[], [rows]);
  const derivedStatement = stateParam === "statement" && selectedRow ? { id: selectedRow.id, name: selectedRow.name } : null;
  const derivedDocuments = stateParam === "documents" && selectedRow ? { id: selectedRow.id, name: selectedRow.name } : null;
  const effectiveStatement = statementVendor ?? derivedStatement;
  const effectiveDocuments = documentsVendor ?? derivedDocuments;

  const filteredRows = useMemo(() => {
    const out = rows.filter((row) => {
      if (segment === "active" && supplierStatus(row) !== "active") return false;
      if (segment === "hold" && supplierStatus(row) !== "blocked") return false;
      if (segment === "preferred" && !row.is_preferred) return false;
      if (currency && (row.currency || row.typical_currency) !== currency) return false;
      return true;
    });
    return [...out].sort((a, b) => (sort === "name_desc" ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)));
  }, [rows, segment, currency, sort]);

  if (stateParam === "blocked") {
    return <BlockedVendorDirectory />;
  }

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * pageSize;
  const pageRows = filteredRows.slice(pageStart, pageStart + pageSize);
  const activeFilterCount = (riskLevel ? 1 : 0) + (currency ? 1 : 0);

  function exportCsv() {
    setExportError(null);
    try {
      const header = ["Supplier", "Code", "Country", "Currency", "Tax ID", "Email", "Status", "Risk", "Total spend", "Open balance"];
      const rows: CsvValue[][] = filteredRows.map((r) => [
        r.name, vendorCode(r), r.country ?? "", r.currency || r.typical_currency || "", r.tax_id ?? "", r.email ?? "",
        isSupplierHold(r) ? "Blocked/Hold" : r.is_active === false ? "Inactive" : "Active",
        r.risk_level ?? "", r.total_spend, r.open_balance ?? null,
      ]);
      const blob = new Blob([toCsv([header, ...rows])], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "suppliers-directory.csv"; a.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Could not export the directory in this browser.");
    }
  }

  const columns: Column<VendorListRow>[] = [
    {
      key: "supplier",
      label: "Supplier",
      cellClassName: "v3-table-cell-strong",
      render: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{row.name}</span>
          {row.is_preferred ? (
            <span aria-label="Preferred supplier" title="Preferred supplier" className="text-[var(--v3-primary)]">
              <Icon name="star" size={14} fill />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "country",
      label: "Country",
      render: (row) => <span className="sp-cell-muted">{row.country || "—"}</span>,
    },
    {
      key: "currency",
      label: "Currency",
      render: (row) => <span className="sp-cell-muted">{currencyOrNull(row.currency, row.typical_currency) || "Not returned"}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => {
        const status = supplierStatus(row);
        return (
          <StatusBadge tone={status === "blocked" ? "error" : status === "inactive" ? "neutral" : "success"}>
            {status === "blocked" ? "Blocked" : status === "inactive" ? "Inactive" : "Active"}
          </StatusBadge>
        );
      },
    },
    {
      key: "open",
      label: "Open",
      align: "end",
      render: (row) => (
        <Link href={`/dashboard/vendors/${encodeURIComponent(row.id)}`} className="sp-row-open">
          Open<span aria-hidden="true"> ›</span>
        </Link>
      ),
    },
  ];

  const exportBar = filteredRows.length ? (
    <BoardActionBar>
      <BoardLinkAction onClick={exportCsv}>
        <Icon name="file_download" size={18} />
        Export CSV
      </BoardLinkAction>
    </BoardActionBar>
  ) : undefined;

  return (
    <BoardPage
      title="Supplier directory"
      subtitle="Find and manage your suppliers."
      action={
        <div className="flex items-center gap-[var(--v3-space-4)]">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            className="sp-quiet-link"
          >
            {filtersOpen ? "Hide filters" : `More filters${activeFilterCount ? ` (${activeFilterCount})` : ""}`}
          </button>
          <BoardPrimaryAction onClick={() => router.push("/dashboard/vendors/new")}>
            <Icon name="add" size={20} />
            Add supplier
          </BoardPrimaryAction>
        </div>
      }
      footer={exportBar}
    >
      {exportError && (
        <div role="alert" className="sp-inline-alert">
          {exportError}
        </div>
      )}

      <div className="sp-filter-row">
        <label className="v3-field">
          <span className="v3-label">Search</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="search" size={16} /></span>
            <input
              aria-label="Search suppliers"
              className="v3-input sp-input--with-icon"
              placeholder="Name, ID, email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Status</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Filter suppliers by status"
              className="v3-select sp-input--with-icon"
              value={segment}
              onChange={(e) => { setSegment(e.target.value as Segment); setPage(1); }}
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="hold">Compliance hold</option>
              <option value="preferred">Preferred</option>
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Sort</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Sort suppliers"
              className="v3-select sp-input--with-icon"
              value={sort}
              onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}
            >
              <option value="name">Name</option>
              <option value="name_desc">Name (Z–A)</option>
            </select>
          </span>
        </label>
        <label className="v3-field">
          <span className="v3-label">Page size</span>
          <span className="sp-field-icon">
            <span className="sp-field-icon-tile"><Icon name="filter_list" size={18} /></span>
            <select
              aria-label="Rows per page"
              className="v3-select sp-input--with-icon"
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
            >
              {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </span>
        </label>
      </div>

      {filtersOpen && (
        <div className="sp-filter-row sp-filter-row--extra">
          <label className="v3-field">
            <span className="v3-label">Risk</span>
            <select
              aria-label="Filter suppliers by risk"
              className="v3-select"
              value={riskLevel}
              onChange={(e) => { setRiskLevel(e.target.value); setPage(1); }}
            >
              <option value="">All levels</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </label>
          <label className="v3-field">
            <span className="v3-label">Currency</span>
            <select
              aria-label="Filter suppliers by currency"
              className="v3-select"
              value={currency}
              onChange={(e) => { setCurrency(e.target.value); setPage(1); }}
            >
              <option value="">All currencies</option>
              {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </label>
        </div>
      )}

      <BoardCardGrid>
        <BoardSummaryCard
          icon="group"
          tone="green"
          figure
          title="Active suppliers"
          value={figure(statusCounts.active, directoryReadable)}
        />
        <BoardSummaryCard
          icon="description"
          tone="red"
          figure
          title="Blocked"
          value={figure(statusCounts.blocked, directoryReadable)}
        />
      </BoardCardGrid>

      {vendors.isLoading ? (
        <LoadingState title="Loading suppliers" />
      ) : vendors.isError ? (
        <ErrorState
          title="Could not load the supplier directory"
          body={errorDetail(vendors.error, "The directory could not be read.")}
          action={<button type="button" onClick={() => void vendors.refetch()} className="v3-btn v3-btn--primary">Retry</button>}
        />
      ) : !filteredRows.length ? (
        <EmptyState
          title={search || riskLevel || segment !== "all" || currency ? "No suppliers match" : "No suppliers yet"}
          body={
            search || riskLevel || segment !== "all" || currency
              ? "Try a different search or filter."
              : "Suppliers appear automatically the first time you receive an invoice from them, or add a supplier master."
          }
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={pageRows}
            rowKey={(row) => row.id}
            caption="Supplier directory"
          />

          <div className="sp-pagination">
            <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>‹ Previous</button>
            <span>Page {currentPage} of {pageCount}</span>
            <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Next ›</button>
            <span className="sp-pagination-count">
              {vendors.isError
                ? "Supplier count unavailable"
                : <>Showing <strong>{filteredRows.length ? `${pageStart + 1}–${pageStart + pageRows.length}` : "0"}</strong> of {filteredRows.length} suppliers</>}
            </span>
            <button
              type="button"
              title="Refresh table"
              aria-label="Refresh suppliers"
              onClick={() => void vendors.refetch()}
              className="sp-refresh"
            >
              <Icon name="refresh" size={18} className={vendors.isFetching ? "sp-spin" : ""} />
            </button>
          </div>
        </>
      )}

      {addOpen && <AddSupplierMasterModal onClose={() => { setAddOpen(false); if (stateParam === "add-supplier") clearStateParam(); }} />}
      {effectiveStatement && (
        <StatementReconciliationModal
          vendorId={effectiveStatement.id}
          vendorName={effectiveStatement.name}
          onClose={() => { setStatementVendor(null); if (stateParam === "statement") clearStateParam(); }}
          onRequestDocuments={() => { setDocumentsVendor(effectiveStatement); setStatementVendor(null); if (stateParam === "statement") clearStateParam(); }}
        />
      )}
      {effectiveDocuments && <VendorDocumentRequestsDrawer vendorId={effectiveDocuments.id} vendorName={effectiveDocuments.name} onClose={() => { setDocumentsVendor(null); if (stateParam === "documents") clearStateParam(); }} />}
    </BoardPage>
  );
}
