"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { VendorListRow } from "@/api/ap";
import { useVendorsList } from "@/hooks/useAP";
import { VendorDocumentRequestsDrawer } from "./VendorDrawers";
import { AddSupplierMasterModal, StatementReconciliationModal } from "./SupplierDirectoryModals";
import { Icon, currencyOrNull, errorDetail, figure } from "./ui";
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

  return (
    <div className="sp-root">
      <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
        <div className="px-6 lg:pl-12 lg:pr-[68px] py-6 space-y-5 w-full">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className="sp-headline-lg text-[#151A32] tracking-tight">Supplier directory</h1>
              <p className="sp-body-md text-[#5D6886]">Find and manage your suppliers.</p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button type="button" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen} className="sp-body-sm text-[#0040DB] font-semibold hover:underline">
                {filtersOpen ? "Hide filters" : `More filters${activeFilterCount ? ` (${activeFilterCount})` : ""}`}
              </button>
              <button type="button" onClick={() => setAddOpen(true)} className="h-11 px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-title-sm flex items-center gap-2 shadow-sm">
                <Icon name="add" size={20} />Add supplier
              </button>
            </div>
          </div>

          {exportError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{exportError}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Search</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none">
                  <Icon name="search" size={18} />
                </span>
                <input aria-label="Search suppliers" className="w-full h-11 pl-12 pr-3 bg-white rounded-lg sp-body-md text-[#151A32] border border-[#DCE3F7] focus:border-[#315CF6]" placeholder="Name, ID, email" value={search} onChange={(e) => setSearch(e.target.value)} />
              </span>
            </label>
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Status</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none">
                  <Icon name="filter_list" size={18} />
                </span>
                <select aria-label="Filter suppliers by status" className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={segment} onChange={(e) => { setSegment(e.target.value as Segment); setPage(1); }}>
                  <option value="all">All</option>
                  <option value="active">Active</option>
                  <option value="hold">Compliance hold</option>
                  <option value="preferred">Preferred</option>
                </select>
                <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </span>
            </label>
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Sort</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none">
                  <Icon name="filter_list" size={18} />
                </span>
                <select aria-label="Sort suppliers" className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}>
                  <option value="name">Name</option>
                  <option value="name_desc">Name (Z–A)</option>
                </select>
                <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </span>
            </label>
            <label className="block">
              <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Page size</span>
              <span className="relative block">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md bg-[#F3F2FF] text-[#315CF6] flex items-center justify-center pointer-events-none">
                  <Icon name="filter_list" size={18} />
                </span>
                <select aria-label="Rows per page" className="w-full h-11 pl-12 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                  {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </span>
            </label>
          </div>

          {filtersOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="block">
                <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Risk</span>
                <span className="relative block">
                  <select aria-label="Filter suppliers by risk" className="w-full h-11 px-3 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={riskLevel} onChange={(e) => { setRiskLevel(e.target.value); setPage(1); }}>
                    <option value="">All levels</option>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                  <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
                </span>
              </label>
              <label className="block">
                <span className="sp-label-sm text-[#5D6886] font-semibold block mb-1.5">Currency</span>
                <span className="relative block">
                  <select aria-label="Filter suppliers by currency" className="w-full h-11 px-3 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={currency} onChange={(e) => { setCurrency(e.target.value); setPage(1); }}>
                    <option value="">All currencies</option>
                    {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
                  </select>
                  <Icon name="expand_more" size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
                </span>
              </label>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SummaryCard
              label="Active suppliers"
              value={figure(statusCounts.active, directoryReadable)}
              icon="group"
              tone="success"
            />
            <SummaryCard
              label="Blocked"
              value={figure(statusCounts.blocked, directoryReadable)}
              icon="description"
              tone="danger"
            />
          </div>

          {vendors.isLoading ? (
            <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm p-10 text-center sp-body-md text-[#5D6886]" role="status">Loading suppliers…</div>
          ) : vendors.isError ? (
            <div role="alert" className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm p-6 flex items-center justify-between gap-3">
              <span className="sp-body-md text-[#B4232F]">{errorDetail(vendors.error, "Could not load the supplier directory.")}</span>
              <button type="button" onClick={() => void vendors.refetch()} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
            </div>
          ) : !filteredRows.length ? (
            <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm p-10 text-center">
              <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="domain_disabled" size={24} /></div>
              <p className="sp-title-md text-[#151A32] mt-3">{search || riskLevel || segment !== "all" || currency ? "No suppliers match" : "No suppliers yet"}</p>
              <p className="sp-body-sm text-[#5D6886] mt-1">{search || riskLevel || segment !== "all" || currency ? "Try a different search or filter." : "Suppliers appear automatically the first time you receive an invoice from them, or add a supplier master."}</p>
            </div>
          ) : (
            <>
              <div className="rounded-lg bg-[#E7ECF6] border border-[#DCE3F7] h-9 px-4 grid grid-cols-[minmax(0,2.3fr)_0.9fr_1fr_1fr_0.8fr] items-center gap-3 sp-label-sm uppercase tracking-wider text-[#5D6886] font-semibold">
                <span>Supplier</span>
                <span>Country</span>
                <span>Currency</span>
                <span>Status</span>
                <span className="sr-only">Actions</span>
              </div>

              <ul className="space-y-2">
                {pageRows.map((row) => {
                  const blocked = isSupplierHold(row);
                  const preferred = row.is_preferred;
                  const currencyCode = currencyOrNull(row.currency, row.typical_currency);
                  return (
                    <li key={row.id}>
                      <div className="bg-white rounded-lg border border-[#DCE3F7] shadow-[0_1px_2px_rgba(16,21,45,0.05)] min-h-[50px] px-4 py-2.5 grid grid-cols-[minmax(0,2.3fr)_0.9fr_1fr_1fr_0.8fr] items-center gap-3">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="sp-title-sm text-[#151A32] font-semibold truncate">{row.name}</span>
                          {preferred && <span aria-label="Preferred supplier" title="Preferred supplier"><Icon name="star" size={14} className="text-[#0040DB]" fill /></span>}
                        </div>
                        <span className="sp-body-sm text-[#4A5568] truncate">{row.country || "—"}</span>
                        <span className="sp-body-sm text-[#4A5568] truncate">{currencyCode || "Not returned"}</span>
                        <span>
                          {blocked ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#FDF1F2] text-[#B4232F] sp-label-sm font-semibold">Blocked</span>
                          ) : row.is_active === false ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm font-semibold">Inactive</span>
                          ) : preferred ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm font-semibold">Active</span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm font-semibold">Active</span>
                          )}
                        </span>
                        <span className="text-right">
                          <Link href={`/dashboard/vendors/${encodeURIComponent(row.id)}`} className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-[#EEF2FC] text-[#2B55C8] sp-label-sm font-semibold hover:bg-[#E1E9FB]">
                            Open<span aria-hidden="true">›</span>
                          </Link>
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="bg-white rounded-lg border border-[#DCE3F7] shadow-sm h-10 px-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 sp-body-sm">
                  <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">‹ Previous</button>
                  <span className="text-[#151A32] font-semibold">Page {currentPage} of {pageCount}</span>
                  <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="text-[#2B55C8] font-semibold disabled:text-[#5D6886] disabled:opacity-50">Next ›</button>
                </div>
                <div className="flex items-center gap-3 sp-body-sm text-[#5D6886]">
                  <span>
                    {vendors.isError ? "Supplier count unavailable" : <>Showing <strong className="text-[#151A32] sp-title-sm">{filteredRows.length ? `${pageStart + 1}–${pageStart + pageRows.length}` : "0"}</strong> of {filteredRows.length} suppliers</>}
                  </span>
                  <button type="button" title="Refresh Table" aria-label="Refresh suppliers" onClick={() => void vendors.refetch()} className="w-8 h-8 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] flex items-center justify-center"><Icon name="refresh" size={18} className={vendors.isFetching ? "sp-spin" : ""} /></button>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-sm px-5 py-4 flex items-center justify-end">
                <button type="button" onClick={exportCsv} className="sp-title-sm text-[#2B55C8] font-semibold hover:underline flex items-center gap-1.5">
                  <Icon name="file_download" size={18} />Export CSV
                </button>
              </div>
            </>
          )}
        </div>
      </main>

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
    </div>
  );
}

function SummaryCard({ label, value, icon, tone }: { label: string; value: string; icon: string; tone: "success" | "danger" }) {
  const toneClass = tone === "success"
    ? "bg-[#DFF6EA] text-[#0F6B4A]"
    : "bg-[#FDF1F2] text-[#B4232F]";
  const valueClass = tone === "success" ? "text-[#0E8A5F]" : "text-[#B4232F]";
  const dashClass = tone === "success" ? "bg-[#BFE8D4]" : "bg-[#F6CFD3]";
  return (
    <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-sm">
      <div className="flex items-center gap-3">
        <span className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${toneClass}`}><Icon name={icon} size={22} /></span>
        <span className="sp-title-sm text-[#5D6886] font-semibold">{label}</span>
      </div>
      <div className={`sp-headline-lg mt-2 tabular-nums font-bold ${valueClass}`}>{value}</div>
      <div className={`h-[3px] w-7 rounded-full mt-1 ${dashClass}`} />
    </div>
  );
}
