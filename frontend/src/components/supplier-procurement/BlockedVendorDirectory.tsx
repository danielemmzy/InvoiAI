"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { VendorDetail, VendorListRow } from "@/api/ap";
import { useAPSummary, useVendorDetail, useVendorsList } from "@/hooks/useAP";
import { VendorDocumentRequestsDrawer } from "./VendorDrawers";
import { AddSupplierMasterModal, BlockedVendorDrawer, StatementReconciliationModal } from "./SupplierDirectoryModals";
import { Icon, currencyOrNull, errorDetail, moneyIn, readableAmount } from "./ui";

type HoldFilter = "all" | "hold" | "preferred" | "pending";

function isDetail(value: unknown): value is VendorDetail {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && "name" in (value as Record<string, unknown>));
}
function isHold(row: VendorListRow) {
  return Boolean(row.is_blocked || row.payment_hold);
}
function codeFor(row: VendorListRow) {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  if (typeof meta.supplier_code === "string" && meta.supplier_code) return meta.supplier_code;
  return `#SUP-${row.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase()}`;
}
function initialsFor(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "SU";
}

export function BlockedVendorDirectory() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState<HoldFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [statementVendor, setStatementVendor] = useState<{ id: string; name: string } | null>(null);
  const [documentsVendor, setDocumentsVendor] = useState<{ id: string; name: string } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const vendors = useVendorsList();
  const summary = useAPSummary();
  const rows = useMemo(() => vendors.data ?? [], [vendors.data]);
  const holdRows = rows.filter(isHold);
  const selectedRow = rows.find((r) => r.id === selectedId) ?? holdRows[0] ?? rows[0] ?? null;
  const detailQuery = useVendorDetail(selectedRow?.id ?? null);
  const detail = isDetail(detailQuery.data) ? detailQuery.data : undefined;

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "hold" && !isHold(row)) return false;
      if (filter === "preferred" && !row.is_preferred) return false;
      if (filter === "pending" && !row.requires_w9 && !(row.tax_id && row.is_verified === false)) return false;
      if (!q) return true;
      return [row.name, row.id, row.tax_id, row.country, row.city, row.category].some((value) => String(value || "").toLowerCase().includes(q));
    });
  }, [rows, filter, query]);

  const activeCount = rows.filter((row) => row.is_active !== false && !isHold(row)).length;
  const preferredCount = rows.filter((row) => row.is_preferred).length;
  const verifiedCount = rows.filter((row) => Boolean(row.is_verified || row.tax_id)).length;
  const verifiedPct = rows.length ? Math.round((verifiedCount / rows.length) * 1000) / 10 : 0;
  // A missing balance is not a zero balance: only readable amounts are totalled, and the
  // rest are named in the label instead of quietly shrinking the figure.
  const atRiskAmounts = holdRows
    .map((row) => readableAmount(row.open_balance))
    .filter((value): value is number => value !== null);
  const atRiskTotal = atRiskAmounts.reduce((sum, value) => sum + value, 0);
  const atRiskUnpriced = holdRows.length - atRiskAmounts.length;
  const currency = currencyOrNull(rows[0]?.currency, rows[0]?.typical_currency, summary.data?.currency);
  const totalVendors = summary.data?.total_vendors ?? rows.length;

  function closeState() {
    if (searchParams.get("state") !== "blocked") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("state");
    const qs = next.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
  }

  function exportCsv() {
    setExportError(null);
    try {
      const header = ["Vendor Entity", "Vendor ID", "Tier & Compliance", "Tax ID", "YTD Spend", "At-Risk AP", "Currency"];
      const lines = visibleRows.map((row) => [
        row.name, codeFor(row), isHold(row) ? "Blocked" : row.is_preferred ? "Preferred" : "Active",
        row.tax_id || "", String(row.total_spend ?? ""), String(row.open_balance ?? ""), row.currency || row.typical_currency || currency,
      ].map((c) => `"${String(c).replaceAll('"', '""')}"`).join(","));
      const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "vendor-master-directory.csv"; a.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Could not export the vendor master directory in this browser.");
    }
  }

  return (
    <div className="sp-root">
      <main className="w-full bg-[#F7F9FF] min-h-[calc(100vh-64px)]">
        <div className="flex flex-col w-full relative">
          <div className="px-6 py-4 flex flex-col gap-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div className="flex flex-col">
                <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[#5D6886] sp-label-sm uppercase tracking-wider mb-1">
                  <Link href="/dashboard/vendors" className="hover:text-[#151A32]">Suppliers</Link>
                  <Icon name="chevron_right" size={14} />
                  <span>Entity Directory</span>
                  <Icon name="chevron_right" size={14} />
                  <span className="text-[#B4232F] font-bold">Escalated Governance Holds ({holdRows.length})</span>
                </nav>
                <div className="flex items-center gap-3">
                  <h1 className="sp-headline-md text-[#151A32]">Vendor &amp; Counterparty Directory</h1>
                  <span className="bg-[#ECECFF] text-[#0040DB] sp-label-sm px-2.5 py-1 rounded-full flex items-center gap-1.5">
                    <Icon name="verified" size={14} />Tenant-scoped master
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={exportCsv} className="h-11 px-4 bg-white text-[#151A32] sp-title-sm rounded-lg shadow-sm hover:bg-[#F3F2FF] flex items-center gap-2">
                  <Icon name="file_download" size={20} className="text-[#5D6886]" /><span>Export Master (.CSV)</span>
                </button>
                <button type="button" onClick={() => setAddOpen(true)} className="h-11 px-4 bg-[#315CF6] text-white sp-title-sm rounded-lg shadow-sm hover:bg-[#294BDC] flex items-center gap-2">
                  <Icon name="add" size={20} /><span>Onboard Supplier</span>
                </button>
              </div>
            </div>

            {exportError && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{exportError}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-xl shadow-sm flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Total Active Suppliers</span>
                  <span className="w-8 h-8 rounded-lg bg-[#ECECFF] flex items-center justify-center text-[#0040DB]"><Icon name="corporate_fare" size={18} /></span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="sp-financial-lg text-[#151A32] tabular-nums">{activeCount}</span>
                  <span className="sp-label-sm text-[#0F6B4A] bg-[#EFFAF4] px-2 py-0.5 rounded-full font-semibold">{totalVendors} total</span>
                </div>
                <span className="sp-body-sm text-[#5D6886] mt-1">Cross-entity operational accounts</span>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">VIES / Tax TIN Verified</span>
                  <span className="w-8 h-8 rounded-lg bg-[#EFFAF4] flex items-center justify-center text-[#0F6B4A]"><Icon name="gavel" size={18} /></span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="sp-financial-lg text-[#151A32] tabular-nums">{verifiedCount}<span className="sp-body-md text-[#5D6886] font-normal"> / {rows.length}</span></span>
                  <span className="sp-label-sm text-[#0F6B4A] bg-[#EFFAF4] px-2 py-0.5 rounded-full font-semibold">{verifiedPct.toFixed(1)}%</span>
                </div>
                <div className="w-full bg-[#F3F2FF] h-1.5 rounded-full mt-2 overflow-hidden"><div className="bg-[#0F6B4A] h-full rounded-full" style={{ width: `${verifiedPct}%` }} /></div>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm flex flex-col justify-between ring-2 ring-[#B4232F]/20">
                <div className="flex items-center justify-between">
                  <span className="sp-label-sm text-[#B4232F] uppercase tracking-wider font-bold">On Hold / Blocked</span>
                  <span className="w-8 h-8 rounded-lg bg-[#FDF1F2] flex items-center justify-center text-[#B4232F]"><Icon name="block" size={18} /></span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="sp-financial-lg text-[#B4232F] tabular-nums">{holdRows.length}</span>
                  <span className="inline-flex items-center gap-1.5 sp-label-sm text-[#B4232F] bg-[#FDF1F2] px-2 py-0.5 rounded-full font-semibold"><span className="w-2 h-2 rounded-full bg-[#B4232F]" />Active AP Block</span>
                </div>
                <span className="sp-body-sm text-[#B4232F] mt-1 font-medium">{moneyIn(atRiskTotal, currency)} at-risk commitments{atRiskUnpriced ? ` · ${atRiskUnpriced} without a readable balance` : ""}</span>
              </div>
              <div className="bg-white p-4 rounded-xl shadow-sm flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Preferred Fast-Track</span>
                  <span className="w-8 h-8 rounded-lg bg-[#F3F2FF] flex items-center justify-center text-[#294BDC]"><Icon name="bolt" size={18} /></span>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="sp-financial-lg text-[#151A32] tabular-nums">{preferredCount}</span>
                  <span className="sp-label-sm text-[#5D6886] bg-[#F3F2FF] px-2 py-0.5 rounded-full">Eligible</span>
                </div>
                <span className="sp-body-sm text-[#5D6886] mt-1">Preferred vendor records</span>
              </div>
            </div>
          </div>

          <div className="px-6 pb-12 flex flex-col xl:flex-row gap-6 items-start">
            <div className="w-full xl:flex-1 bg-white rounded-xl shadow-sm overflow-hidden flex flex-col">
              <div className="p-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
                  {([
                    ["all", "All Vendors", rows.length],
                    ["hold", "Compliance Holds", holdRows.length],
                    ["preferred", "Preferred Fast-Track", preferredCount],
                    ["pending", "Pending W-8 / W-9", rows.filter((r) => r.requires_w9 || (r.tax_id && r.is_verified === false)).length],
                  ] as const).map(([value, label, count]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFilter(value)}
                      aria-pressed={filter === value}
                      className={`h-9 px-3 rounded-lg sp-title-sm flex items-center gap-1.5 whitespace-nowrap ${
                        filter === value
                          ? value === "hold"
                            ? "bg-[#FDF1F2] text-[#B4232F] font-semibold"
                            : "bg-[#ECECFF] text-[#0040DB]"
                          : "bg-white text-[#5D6886] hover:bg-[#F3F2FF]"
                      }`}
                    >
                      {value === "hold" && <span className="w-2 h-2 rounded-full bg-[#B4232F]" />}
                      <span>{label}</span>
                      <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full ${filter === value ? "bg-white" : "text-[#5D6886]"}`}>{count}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <label className="relative flex items-center">
                    <Icon name="filter_list" size={18} className="absolute left-3 text-[#5D6886]" />
                    <input
                      aria-label="Filter by region, ID or vendor"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter by region, ID..."
                      className="h-9 pl-9 pr-3 bg-[#F3F2FF] text-[#151A32] rounded-lg sp-body-sm focus:outline-none focus:ring-2 focus:ring-[#315CF6]"
                    />
                  </label>
                </div>
              </div>

              <div className="overflow-x-auto w-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F7F9FF] h-10 sp-label-sm text-[#5D6886] uppercase tracking-wider">
                      <th className="w-12 px-4 py-2 text-center"><span className="sr-only">Select</span></th>
                      <th className="px-4 py-2 font-semibold">Vendor Entity</th>
                      <th className="px-4 py-2 font-semibold">Tier &amp; Compliance</th>
                      <th className="px-4 py-2 font-semibold">Tax Identification</th>
                      <th className="px-4 py-2 font-semibold text-right">YTD Spend</th>
                      <th className="px-4 py-2 font-semibold text-right">At-Risk AP</th>
                      <th className="w-12 px-4 py-2 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="text-[#151A32] sp-body-md">
                    {vendors.isLoading ? (
                      <tr><td colSpan={7} className="px-4 py-10 text-center sp-body-md text-[#5D6886]" role="status">Loading vendors…</td></tr>
                    ) : vendors.isError ? (
                      <tr><td colSpan={7} className="px-4 py-8 text-center">
                        <span className="sp-body-md text-[#B4232F]">{errorDetail(vendors.error, "Could not load the vendor directory.")}</span>
                        <button type="button" onClick={() => void vendors.refetch()} className="ml-3 px-3 py-1.5 rounded-lg bg-[#315CF6] text-white sp-label-md">Retry</button>
                      </td></tr>
                    ) : !visibleRows.length ? (
                      <tr><td colSpan={7} className="px-4 py-10 text-center sp-body-sm text-[#5D6886]">No vendors match this filter.</td></tr>
                    ) : visibleRows.map((row) => {
                      const selected = selectedRow?.id === row.id;
                      const blocked = isHold(row);
                      const preferred = row.is_preferred;
                      const location = [row.country, row.city].filter(Boolean).join(" • ");
                      return (
                        <tr key={row.id} onClick={() => setSelectedId(row.id)} className={`transition-colors cursor-pointer ${blocked && selected ? "h-14 bg-[#FDF1F2]/70 shadow-sm" : "h-12 hover:bg-[#F7F9FF]"}`}>
                          <td className="w-12 px-4 text-center">
                            <input type="checkbox" aria-label={`Select ${row.name}`} checked={selected} onChange={() => setSelectedId(row.id)} onClick={(e) => e.stopPropagation()} className="w-4 h-4 rounded" />
                          </td>
                          <td className="px-4 py-2">
                            <div className="flex items-center gap-3">
                              <div className={`${blocked && selected ? "w-9 h-9" : "w-8 h-8"} rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${selected ? "bg-[#315CF6] text-white" : blocked ? "bg-[#FDF1F2] text-[#B4232F]" : "bg-[#ECECFF] text-[#0040DB]"}`}>{initialsFor(row.name)}</div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className={`sp-title-sm truncate ${blocked && selected ? "text-[#B4232F] font-bold" : "text-[#151A32]"}`}>{row.name}</span>
                                  {blocked && <span className="inline-flex items-center gap-0.5 bg-[#B4232F] text-white text-[10px] uppercase font-bold px-1.5 py-0.5 rounded"><Icon name="lock" size={12} />Blocked</span>}
                                  {preferred && !blocked && <Icon name="star" size={15} className="text-[#0040DB]" />}
                                </div>
                                <span className={`sp-body-sm ${blocked && selected ? "text-[#B4232F]/80" : "text-[#5D6886]"}`}>{codeFor(row)}{location ? ` • ${location}` : ""}</span>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2">
                            {blocked ? (
                              <div className="flex flex-col">
                                <span className="inline-flex items-center gap-1 sp-label-sm bg-[#FDF1F2] text-[#B4232F] px-2 py-0.5 rounded-full w-fit font-bold"><Icon name="warning" size={14} />Compliance Hold</span>
                                <span className="sp-body-sm text-[#B4232F] mt-0.5">{row.is_blocked ? "Payments blocked" : "Payment hold"}</span>
                              </div>
                            ) : (
                              <span className={`inline-flex items-center gap-1 sp-label-sm px-2.5 py-0.5 rounded-full ${preferred ? "bg-[#EFFAF4] text-[#0F6B4A]" : "bg-[#F3F2FF] text-[#434655]"}`}>
                                {preferred && <Icon name="verified" size={13} />}{preferred ? "Preferred / Verified" : "Active"}
                              </span>
                            )}
                          </td>
                          <td className={`px-4 py-2 sp-financial-md ${blocked && selected ? "text-[#B4232F] line-through opacity-70" : "text-[#5D6886]"}`}>{row.tax_id || "—"}</td>
                          <td className="px-4 py-2 text-right sp-financial-md text-[#151A32] tabular-nums">{moneyIn(row.total_spend, currencyOrNull(row.currency, row.typical_currency, currency))}</td>
                          <td className="px-4 py-2 text-right">
                            {blocked || row.open_balance ? (
                              <>
                                <span className={`sp-financial-md font-bold tabular-nums ${blocked ? "text-[#B4232F]" : "text-[#8A5A00]"}`}>{moneyIn(row.open_balance, currencyOrNull(row.currency, row.typical_currency, currency))}</span>
                                <span className={`block sp-body-sm ${blocked ? "text-[#B4232F]/80" : "text-[#5D6886]"}`}>{row.invoice_count ?? 0} open invoice{(row.invoice_count ?? 0) === 1 ? "" : "s"}</span>
                              </>
                            ) : <span className="sp-financial-md text-[#5D6886]">—</span>}
                          </td>
                          <td className="w-12 px-4 text-center">
                            {selected && blocked ? (
                              <span className="w-7 h-7 rounded-full bg-[#B4232F]/10 text-[#B4232F] flex items-center justify-center mx-auto"><Icon name="chevron_right" size={16} /></span>
                            ) : (
                              <Link href={`/dashboard/vendors/${encodeURIComponent(row.id)}`} onClick={(e) => e.stopPropagation()} aria-label={`Open ${row.name} profile`} className="w-8 h-8 rounded hover:bg-[#ECECFF] flex items-center justify-center text-[#5D6886] hover:text-[#151A32] mx-auto"><Icon name="more_vert" size={18} /></Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 bg-white border-t border-[#F3F2FF] flex items-center justify-between sp-body-sm text-[#5D6886]">
                <span>Showing <strong className="text-[#151A32]">1 - {visibleRows.length}</strong> of <strong className="text-[#151A32]">{rows.length}</strong> suppliers</span>
                <div className="flex items-center gap-1">
                  <button type="button" disabled aria-label="Previous suppliers page" className="w-8 h-8 rounded bg-[#F3F2FF] flex items-center justify-center text-[#151A32] disabled:opacity-40"><Icon name="chevron_left" size={18} /></button>
                  <span className="px-2 py-1 sp-title-sm text-[#151A32]">1</span>
                  <button type="button" disabled aria-label="Next suppliers page" className="w-8 h-8 rounded bg-[#F3F2FF] flex items-center justify-center text-[#151A32] disabled:opacity-40"><Icon name="chevron_right" size={18} /></button>
                </div>
              </div>
            </div>

            {selectedRow ? (
              <BlockedVendorDrawer
                row={selectedRow}
                detail={detail}
                onClose={() => { setSelectedId(null); closeState(); }}
                onStatement={() => setStatementVendor({ id: selectedRow.id, name: selectedRow.name })}
                onRequestDocuments={() => setDocumentsVendor({ id: selectedRow.id, name: selectedRow.name })}
              />
            ) : null}
          </div>
        </div>
      </main>

      {addOpen && <AddSupplierMasterModal onClose={() => setAddOpen(false)} />}
      {statementVendor && (
        <StatementReconciliationModal
          vendorId={statementVendor.id}
          vendorName={statementVendor.name}
          onClose={() => setStatementVendor(null)}
          onRequestDocuments={() => { setDocumentsVendor(statementVendor); setStatementVendor(null); }}
        />
      )}
      {documentsVendor && <VendorDocumentRequestsDrawer vendorId={documentsVendor.id} vendorName={documentsVendor.name} onClose={() => setDocumentsVendor(null)} />}
    </div>
  );
}
