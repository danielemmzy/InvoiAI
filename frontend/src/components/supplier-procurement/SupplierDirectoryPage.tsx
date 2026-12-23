"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { VendorDetail, VendorListRow } from "@/api/ap";
import { useAPSummary, useVendorsList, useVendorDetail } from "@/hooks/useAP";
import { VendorDocumentRequestsDrawer } from "./VendorDrawers";
import { AddSupplierMasterModal, BlockedVendorDrawer, StatementReconciliationModal } from "./SupplierDirectoryModals";
import { Icon, UNKNOWN_FIGURE, currencyOrNull, errorDetail, figure, moneyIn, titleCase } from "./ui";
import { BlockedVendorDirectory } from "./BlockedVendorDirectory";

type Segment = "all" | "active" | "hold" | "preferred";

function isDetail(value: unknown): value is VendorDetail {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && "name" in (value as Record<string, unknown>));
}

function vendorCode(row: VendorListRow) {
  const meta = row.metadata as Record<string, unknown> | undefined;
  const fromMeta = meta && typeof meta.supplier_code === "string" ? meta.supplier_code : null;
  if (fromMeta) return fromMeta;
  return row.id.length > 12 ? `#SUP-${row.id.slice(0, 6).toUpperCase()}` : row.id;
}
function vendorInitials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "SU";
}
function paymentTerms(row: VendorListRow) {
  const meta = row.metadata as Record<string, unknown> | undefined;
  if (meta && typeof meta.payment_terms === "string") return meta.payment_terms;
  return "—";
}
function isHold(row: VendorListRow) {
  return Boolean(row.is_blocked || row.payment_hold);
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
  const [selectedId, setSelectedId] = useState<string | null>(vendorParam || null);
  const [addOpen, setAddOpen] = useState(stateParam === "add-supplier");
  const [statementVendor, setStatementVendor] = useState<{ id: string; name: string } | null>(null);
  const [documentsVendor, setDocumentsVendor] = useState<{ id: string; name: string } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const vendors = useVendorsList({ search: debouncedSearch || undefined, risk_level: riskLevel || undefined });
  const summary = useAPSummary();

  const rows = useMemo(() => vendors.data ?? [], [vendors.data]);
  const selectedRow = rows.find((r) => r.id === selectedId) ?? (stateParam === "blocked" ? rows.find(isHold) : undefined) ?? rows[0] ?? null;
  const selectedDetail = useVendorDetail(selectedRow?.id ?? null);
  const detail = isDetail(selectedDetail.data) ? selectedDetail.data : undefined;

  const blockedCount = rows.filter(isHold).length;
  const activeCount = rows.filter((r) => r.is_active !== false && !isHold(r)).length;
  const currencies = useMemo(() => Array.from(new Set(rows.map((r) => r.currency || r.typical_currency).filter(Boolean))) as string[], [rows]);
  const derivedStatement = stateParam === "statement" && selectedRow ? { id: selectedRow.id, name: selectedRow.name } : null;
  const derivedDocuments = stateParam === "documents" && selectedRow ? { id: selectedRow.id, name: selectedRow.name } : null;
  const effectiveStatement = statementVendor ?? derivedStatement;
  const effectiveDocuments = documentsVendor ?? derivedDocuments;

  const filteredRows = useMemo(() => rows.filter((row) => {
    if (segment === "active" && (row.is_active === false || isHold(row))) return false;
    if (segment === "hold" && !isHold(row)) return false;
    if (segment === "preferred" && !row.is_preferred) return false;
    if (currency && (row.currency || row.typical_currency) !== currency) return false;
    return true;
  }), [rows, segment, currency]);

  if (stateParam === "blocked") {
    return <BlockedVendorDirectory />;
  }

  const activeTotal = summary.data?.total_vendors ?? (rows.length ? rows.length : activeCount);
  const openBalance = summary.data?.open_amount;
  const openInvoices = summary.data?.open_invoices;
  // Never USD by default: an unknown currency carries no symbol on any figure here.
  const reportingCurrency = currencyOrNull(summary.data?.currency, rows[0]?.currency, rows[0]?.typical_currency);

  function exportCsv() {
    setExportError(null);
    try {
      const header = ["Supplier", "Code", "Tax ID", "Email", "Terms", "Status", "Risk", "Total spend", "Open balance", "Currency"];
      const lines = filteredRows.map((r) => [
        r.name, vendorCode(r), r.tax_id || "", r.email || "", paymentTerms(r),
        isHold(r) ? "Blocked/Hold" : r.is_active === false ? "Inactive" : "Active",
        r.risk_level || "", String(r.open_balance ?? r.total_spend ?? ""), String(r.open_balance ?? ""), r.currency || r.typical_currency || "",
      ].map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","));
      const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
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
        <div className="p-6 space-y-6 max-w-[1720px] mx-auto w-full">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1 text-[#5D6886]">
                <span className="sp-body-sm">Operations</span>
                <Icon name="chevron_right" size={14} />
                <span className="sp-body-sm text-[#151A32] font-semibold">Suppliers Directory</span>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="sp-headline-lg text-[#151A32] tracking-tight">Suppliers Directory</h1>
                <span className="px-2.5 py-1 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm font-semibold border border-[#DCE3F7]">
                  {/* An unreadable directory is not a directory with no suppliers. */}
                  {vendors.isError
                    ? "Supplier counts unavailable"
                    : `${activeTotal} Active Vendors • ${blockedCount} On Compliance Hold`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={exportCsv} className="h-11 px-4 rounded-lg bg-white text-[#151A32] border border-[#DCE3F7] sp-title-sm hover:bg-[#F3F2FF] hover:border-[#BFCBFF] flex items-center gap-2 shadow-sm">
                <Icon name="file_download" size={18} className="text-[#5D6886]" />Export Directory
              </button>
              <button type="button" onClick={() => setAddOpen(true)} className="h-11 px-5 rounded-lg bg-[#315CF6] hover:bg-[#0040DB] text-white sp-title-sm flex items-center gap-2 shadow-sm">
                <Icon name="add" size={20} />Add Supplier Master
              </button>
            </div>
          </div>

          {exportError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{exportError}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <MetricCard
              label="Total Active Vendors"
              value={figure(activeTotal, !vendors.isError)}
              icon="domain"
              footerLeft={vendors.isError ? "Supplier directory could not be read" : "Tenant-scoped supplier records"}
              footerRight={vendors.isError ? UNKNOWN_FIGURE : `${rows.length} returned`}
            />
            <MetricCard
              label="Total Open AP Balance"
              value={openBalance === undefined ? "—" : moneyIn(openBalance, reportingCurrency)}
              icon="payments"
              footerLeft={openInvoices !== undefined ? `Across ${openInvoices} open invoices` : "AP portfolio summary"}
              footerRight={summary.data ? titleCase(reportingCurrency) : "—"}
            />
            <MetricCard
              label="Compliance / Blocked"
              value={figure(blockedCount, !vendors.isError)}
              tone="danger"
              icon="shield"
              footerLeft={vendors.isError ? "Hold status unavailable" : blockedCount ? "Blocked or payment hold flagged" : "No active holds"}
              footerRight={vendors.isError ? UNKNOWN_FIGURE : blockedCount ? "Action Required" : "Clear"}
            />
          </div>

          <div className="bg-white p-4 rounded-xl border border-[#DCE3F7] shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex-1 flex flex-wrap items-center gap-2">
              <label className="relative min-w-[280px] max-w-sm flex-1 block">
                <Icon name="search" size={20} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
                <input aria-label="Search suppliers" className="w-full h-11 pl-10 pr-4 bg-white rounded-lg sp-body-md border border-[#DCE3F7] focus:border-[#315CF6]" placeholder="Search vendors, tax IDs, codes..." value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              <div className="flex items-center gap-1.5 p-1 bg-[#F3F2FF] rounded-lg border border-[#DCE3F7]" role="group" aria-label="Supplier status filter">
                {([
                  ["all", "All"], ["active", "Active"], ["hold", "Compliance Hold"], ["preferred", "Preferred"],
                ] as const).map(([value, label]) => (
                  <button key={value} type="button" onClick={() => setSegment(value)} aria-pressed={segment === value} className={`px-3 min-h-[36px] rounded sp-label-md ${segment === value ? "bg-white text-[#0040DB] shadow-sm font-semibold" : "text-[#5D6886] hover:text-[#151A32]"}`}>{label}</button>
                ))}
              </div>
              <div className="relative">
                <select aria-label="Filter suppliers by risk" className="h-11 pl-3 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={riskLevel} onChange={(e) => setRiskLevel(e.target.value)}>
                  <option value="">Risk: All levels</option>
                  <option value="low">Risk: Low</option>
                  <option value="medium">Risk: Medium</option>
                  <option value="high">Risk: High</option>
                  <option value="critical">Risk: Critical</option>
                </select>
                <Icon name="expand_more" size={18} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </div>
              <div className="relative">
                <select aria-label="Filter suppliers by currency" className="h-11 pl-3 pr-8 bg-white border border-[#DCE3F7] text-[#151A32] rounded-lg sp-body-md appearance-none" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  <option value="">Currency: All</option>
                  {(currencies.length ? currencies : reportingCurrency ? [reportingCurrency] : []).map((code) => <option key={code} value={code}>Currency: {code}</option>)}
                </select>
                <Icon name="expand_more" size={18} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5D6886] pointer-events-none" />
              </div>
            </div>
            <div className="flex items-center gap-2 justify-between lg:justify-end shrink-0">
              <span className="sp-body-sm text-[#5D6886]">
                {vendors.isError
                  ? "Supplier count unavailable"
                  : <>Showing <strong className="text-[#151A32] sp-title-sm">{filteredRows.length ? `1–${filteredRows.length}` : "0"}</strong> of {rows.length} suppliers</>}
              </span>
              <button type="button" title="Refresh Table" aria-label="Refresh suppliers" onClick={() => void vendors.refetch()} className="w-10 h-10 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] hover:bg-[#F3F2FF] flex items-center justify-center"><Icon name="refresh" size={20} className={vendors.isFetching ? "sp-spin" : ""} /></button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 bg-white rounded-xl border border-[#DCE3F7] shadow-sm overflow-hidden flex flex-col">
              {vendors.isLoading ? (
                <div className="p-10 text-center sp-body-md text-[#5D6886]" role="status">Loading suppliers…</div>
              ) : vendors.isError ? (
                <div role="alert" className="p-6 flex items-center justify-between gap-3">
                  <span className="sp-body-md text-[#B4232F]">{errorDetail(vendors.error, "Could not load the supplier directory.")}</span>
                  <button type="button" onClick={() => void vendors.refetch()} className="min-h-[44px] px-4 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
                </div>
              ) : !filteredRows.length ? (
                <div className="p-10 text-center">
                  <div className="w-12 h-12 mx-auto rounded-xl bg-[#F3F2FF] text-[#5D6886] flex items-center justify-center"><Icon name="domain_disabled" size={24} /></div>
                  <p className="sp-title-md text-[#151A32] mt-3">{search || riskLevel || segment !== "all" ? "No suppliers match" : "No suppliers yet"}</p>
                  <p className="sp-body-sm text-[#5D6886] mt-1">{search || riskLevel || segment !== "all" ? "Try a different search or filter." : "Suppliers appear automatically the first time you receive an invoice from them, or add a supplier master."}</p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F3F2FF] border-b border-[#DCE3F7] text-[#5D6886] sp-label-sm uppercase tracking-wider h-10">
                          <th className="w-10 px-3 py-2 text-center"><span className="sr-only">Select</span></th>
                          <th className="px-3 py-2 font-semibold">Supplier Name &amp; Code</th>
                          <th className="px-3 py-2 font-semibold">Tax ID / VAT</th>
                          <th className="px-3 py-2 font-semibold">Primary Contact</th>
                          <th className="px-3 py-2 font-semibold">Terms</th>
                          <th className="px-3 py-2 font-semibold">Status</th>
                          <th className="px-3 py-2 text-right font-semibold">Open Invoices &amp; Balance</th>
                          <th className="px-3 py-2 text-center font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE3F7] sp-body-sm">
                        {filteredRows.map((row) => {
                          const selected = selectedRow?.id === row.id;
                          const blocked = isHold(row);
                          const preferred = row.is_preferred;
                          const code = vendorCode(row);
                          const meta = (row.metadata ?? {}) as Record<string, unknown>;
                          const contactName = typeof meta.primary_contact === "string" ? meta.primary_contact : "";
                          const location = [row.city, row.state, row.country].filter(Boolean).join(", ");
                          const toneClass = blocked
                            ? "bg-[#FDF1F2]/30 hover:bg-[#FDF1F2]/60"
                            : selected ? "bg-[#EEF2FF] hover:bg-[#E5EAFF]" : "hover:bg-[#F3F2FF]";
                          return (
                            <tr key={row.id} onClick={() => setSelectedId(row.id)} className={`transition-colors cursor-pointer border-l-4 ${selected ? "border-l-[#315CF6]" : "border-l-transparent"} ${toneClass}`}>
                              <td className="px-3 py-2.5 text-center"><input type="checkbox" aria-label={`Select ${row.name}`} checked={selected} onChange={() => setSelectedId(row.id)} onClick={(e) => e.stopPropagation()} /></td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2.5">
                                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold sp-label-sm ${blocked ? "bg-[#FDF1F2] text-[#B4232F]" : selected ? "bg-[#315CF6] text-white" : "bg-[#E5E6FF] text-[#151A32]"}`}>{vendorInitials(row.name)}</div>
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="sp-title-sm text-[#151A32] font-semibold">{row.name}</span>
                                      {preferred && <Icon name="star" size={15} className="text-[#0040DB]" />}
                                      {blocked && <Icon name="lock" size={15} className="text-[#B4232F]" />}
                                    </div>
                                    <span className="text-[#5D6886] font-mono text-[11px]">{code}{location ? ` · ${location}` : ""}</span>
                                  </div>
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-col">
                                  <span className="font-mono text-[#151A32] text-[12px]">{row.tax_id || "Not provided"}</span>
                                  <span className={`sp-label-sm text-[11px] font-medium ${blocked ? "text-[#B4232F]" : row.is_verified ? "text-[#0F6B4A]" : "text-[#8A5A00]"}`}>{blocked ? "Payment hold" : row.is_verified ? "Record verified" : "Pending check"}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-col">
                                  <span className="font-medium text-[#151A32] text-[12px]">{contactName || row.email || "Not provided"}</span>
                                  {row.email && contactName && <span className="text-[#5D6886] text-[11px]">{row.email}</span>}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                <span className={`font-medium ${blocked ? "text-[#5D6886] line-through" : "text-[#151A32]"}`}>{paymentTerms(row)}</span>
                                {blocked && <span className="block text-[#B4232F] text-[11px] font-medium">{row.is_blocked ? "Suspended" : "Hold active"}</span>}
                              </td>
                              <td className="px-3 py-2.5">
                                {blocked ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FDF1F2] text-[#B4232F] sp-label-sm font-medium"><span className="w-1.5 h-1.5 rounded-full bg-[#B4232F]" />{row.is_blocked ? "Blocked" : "On Hold"}</span>
                                ) : row.is_active === false ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm font-medium"><span className="w-1.5 h-1.5 rounded-full bg-[#5D6886]" />Inactive</span>
                                ) : preferred ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ECECFF] text-[#0040DB] sp-label-sm font-medium"><span className="w-1.5 h-1.5 rounded-full bg-[#315CF6]" />Active • Preferred</span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm font-medium"><span className="w-1.5 h-1.5 rounded-full bg-[#0F6B4A]" />Active</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className="sp-financial-md text-[#151A32] font-semibold tabular-nums">{moneyIn(row.open_balance ?? row.total_spend, currencyOrNull(row.currency, row.typical_currency, reportingCurrency))}</div>
                                <span className="text-[#5D6886] text-[11px]">{row.invoice_count ?? 0} invoice{row.invoice_count === 1 ? "" : "s"}{row.open_balance === undefined ? " · total spend" : ""}</span>
                              </td>
                              <td className="px-3 py-2.5 text-center">
                                <div className="inline-flex items-center gap-1.5">
                                  {blocked ? (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); setSelectedId(row.id); }} className="px-2.5 py-1 rounded bg-white border border-[#DCE3F7] text-[#B4232F] hover:bg-[#FDF1F2] sp-title-sm text-xs">View Hold</button>
                                  ) : (
                                    <Link onClick={(e) => e.stopPropagation()} href={`/dashboard/vendors/${encodeURIComponent(row.id)}`} className="px-2.5 py-1 rounded bg-white border border-[#DCE3F7] text-[#0040DB] hover:bg-[#F3F2FF] sp-title-sm text-xs">View Profile</Link>
                                  )}
                                  <button type="button" onClick={(e) => { e.stopPropagation(); setStatementVendor({ id: row.id, name: row.name }); }} className="px-2.5 py-1 rounded bg-white border border-[#DCE3F7] text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF] sp-title-sm text-xs">Statement</button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="p-4 bg-[#F3F2FF] border-t border-[#DCE3F7] flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-3 sp-body-sm text-[#5D6886]">
                      <span>Rows per page:</span>
                      <span className="h-8 px-2 flex items-center bg-white border border-[#DCE3F7] rounded text-[#151A32]">50 rows</span>
                      <span className="ml-2">Showing {filteredRows.length ? `1–${filteredRows.length}` : "0"} of {filteredRows.length} entries</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" disabled className="w-8 h-8 rounded border border-[#DCE3F7] bg-white text-[#5D6886] flex items-center justify-center opacity-50"><Icon name="chevron_left" size={18} /></button>
                      <span className="w-8 h-8 rounded bg-[#315CF6] text-white sp-title-sm flex items-center justify-center shadow-sm">1</span>
                      <button type="button" disabled className="w-8 h-8 rounded border border-[#DCE3F7] bg-white text-[#5D6886] flex items-center justify-center opacity-50"><Icon name="chevron_right" size={18} /></button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {selectedRow && isHold(selectedRow) ? (
              <div className="lg:col-span-4">
                <BlockedVendorDrawer
                  row={selectedRow}
                  detail={detail}
                  onClose={() => { setSelectedId(null); clearStateParam(); }}
                  onStatement={() => setStatementVendor({ id: selectedRow.id, name: selectedRow.name })}
                  onRequestDocuments={() => setDocumentsVendor({ id: selectedRow.id, name: selectedRow.name })}
                />
              </div>
            ) : selectedRow ? (
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-white rounded-xl border border-[#BFCBFF] shadow-md overflow-hidden">
                  <div className="p-5 bg-gradient-to-b from-[#F3F2FF] to-white border-b border-[#DCE3F7]">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl bg-[#315CF6] text-white flex items-center justify-center font-bold sp-headline-sm shadow-sm">{vendorInitials(selectedRow.name)}</div>
                        <div>
                          <h3 className="sp-headline-sm text-[#151A32] leading-tight">{selectedRow.name}</h3>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="font-mono text-xs text-[#5D6886] font-semibold">{vendorCode(selectedRow)}</span>
                            {selectedRow.is_preferred && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0040DB]"><Icon name="star" size={14} fill />Preferred Supplier</span>}
                          </div>
                        </div>
                      </div>
                      <Link href={`/dashboard/vendors/${encodeURIComponent(selectedRow.id)}`} aria-label="Open full supplier profile" className="text-[#5D6886] hover:text-[#151A32] p-1 rounded hover:bg-[#ECECFF]"><Icon name="open_in_new" size={20} /></Link>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-4">
                      <button type="button" onClick={() => setStatementVendor({ id: selectedRow.id, name: selectedRow.name })} className="h-9 px-3 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:border-[#315CF6] hover:text-[#0040DB] flex items-center justify-center gap-1.5 text-xs shadow-xs"><Icon name="history" size={16} />Statement</button>
                      <button type="button" onClick={() => setDocumentsVendor({ id: selectedRow.id, name: selectedRow.name })} className="h-9 px-3 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:border-[#315CF6] hover:text-[#0040DB] flex items-center justify-center gap-1.5 text-xs shadow-xs"><Icon name="folder_open" size={16} />Documents</button>
                    </div>
                  </div>
                  <div className="p-5 space-y-5">
                    <div>
                      <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider block mb-2">Legal Master Record</span>
                      <div className="bg-[#F3F2FF] p-3.5 rounded-lg space-y-2 sp-body-sm">
                        <KV label="Registered Name" value={detail?.name || selectedRow.name} />
                        <KV label="Headquarters" value={[detail?.address_line1, detail?.city, detail?.state, detail?.country].filter(Boolean).join(", ") || "Not provided"} />
                        <KV label="Remittance Email" value={detail?.email || selectedRow.email || "Not provided"} />
                        <KV label="Currency Profile" value={`${detail?.typical_currency || selectedRow.currency || reportingCurrency}`} />
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Tax &amp; Contact</span>
                        {detail?.is_verified && <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EFFAF4] text-[#0F6B4A] sp-label-sm"><Icon name="lock" size={12} />Record verified</span>}
                      </div>
                      <div className="p-3.5 rounded-lg border border-[#DCE3F7] bg-white space-y-2.5 sp-body-sm">
                        <KV label="Tax ID / VAT" value={detail?.tax_id || selectedRow.tax_id || "Not provided"} mono />
                        <KV label="Primary Contact" value={String((detail?.metadata?.primary_contact as string) || detail?.email || selectedRow.email || "Not provided")} />
                        <KV label="Payment Terms" value={paymentTerms(selectedRow)} />
                        <div className="pt-2 border-t border-[#DCE3F7] flex items-start gap-1.5 text-[#5D6886] text-[11px] leading-relaxed">
                          <Icon name="shield" size={14} className="text-[#8A5A00] shrink-0 mt-0.5" />
                          <span>Risk level {titleCase(String(detail?.risk_level || selectedRow.risk_level || "unknown"))} · score {detail?.risk_score ?? selectedRow.risk_score}/100. External sanctions or tax screening is not implied.</span>
                        </div>
                      </div>
                    </div>
                    <div>
                      <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider block mb-2">Governance &amp; Match Rules</span>
                      <div className="p-3.5 rounded-lg border border-[#DCE3F7] bg-white space-y-2 sp-body-sm">
                        <KV label="Supplier ID" value={vendorCode(selectedRow)} mono />
                        <KV label="Invoices" value={String(detail?.invoice_count ?? selectedRow.invoice_count ?? 0)} />
                        <KV label="Purchase orders" value={String(detail?.po_count ?? selectedRow.po_count ?? 0)} />
                        <KV label="Status" value={isHold(selectedRow) ? "Blocked / Hold" : selectedRow.is_active === false ? "Inactive" : "Active"} />
                      </div>
                    </div>
                    <Link href={`/dashboard/vendors/${encodeURIComponent(selectedRow.id)}`} className="w-full h-11 rounded-lg bg-[#315CF6] text-white sp-title-sm hover:bg-[#294BDC] flex items-center justify-center gap-2"><Icon name="open_in_new" size={18} />Open Full Profile</Link>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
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

function MetricCard({ label, value, icon, footerLeft, footerRight, tone }: { label: string; value: string; icon: string; footerLeft: string; footerRight: string; tone?: "danger" }) {
  return (
    <div className="p-5 rounded-xl bg-white border border-[#DCE3F7] shadow-sm flex flex-col justify-between">
      <div className="flex items-start justify-between">
        <div>
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider block">{label}</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className={`sp-headline-lg ${tone === "danger" ? "text-[#B4232F]" : "text-[#151A32]"} tabular-nums`}>{value}</span>
            {tone === "danger" && <span className="sp-body-sm text-[#5D6886]">Vendors on Hold</span>}
          </div>
        </div>
        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${tone === "danger" ? "bg-[#FDF1F2] border-[#FDF1F2] text-[#B4232F]" : "bg-[#F3F2FF] border-[#DCE3F7] text-[#0040DB]"}`}><Icon name={icon} size={22} /></div>
      </div>
      <div className="mt-4 pt-3 border-t border-[#DCE3F7] flex items-center justify-between sp-body-sm text-[#5D6886]">
        <span>{footerLeft}</span>
        <span className={`sp-title-sm ${tone === "danger" ? "text-[#B4232F]" : "text-[#0040DB]"}`}>{footerRight}</span>
      </div>
    </div>
  );
}

function KV({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between items-start gap-3">
      <span className="text-[#5D6886] shrink-0">{label}:</span>
      <span className={`text-right font-medium text-[#151A32] ${mono ? "font-mono text-xs" : ""}`}>{value}</span>
    </div>
  );
}
