"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { AlertCircle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Filter, Inbox, Plus, RefreshCw, Search, ShieldAlert, X } from "lucide-react";
import { useAPInvoices, useVendorsList } from "@/hooks/useAP";
import { getErrorMessage } from "@/api/client";
import PageHeading from "@/components/stitch/PageHeading";
import { countLabel, money } from "@/lib/money";
import { recordArray } from "@/lib/response-validation";
import type { APDashboardInvoiceFilters, APInvoiceRow, APWorkflowStage, InvoiceStatusFilter } from "@/api/ap";
import "./document-workbench.css";
import "./invoice-history.css";

const statuses: InvoiceStatusFilter[] = ["open", "overdue", "partially_paid", "paid", "rejected", "match_exception", "coding_exception", "awaiting_approval", "approved", "payment_ready"];
const stages: APWorkflowStage[] = ["received", "extracting", "validating", "matching", "coding", "awaiting_approval", "approved", "syncing_to_erp", "payment_ready", "paid", "reconciled", "match_exception", "coding_exception", "rejected", "on_hold"];
const currencyChoices = ["USD", "GBP", "EUR", "NGN", "CAD", "AUD"];
const label = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
function amount(row: APInvoiceRow) {
  return money(row.amount, row.currency);
}
function issueDate(value: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export default function InvoiceHistory() {
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") || "");
  const [advanced, setAdvanced] = useState(params.get("advanced") === "1");
  const [dateOpen, setDateOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState(params.get("date_from") || "");
  const [dateTo, setDateTo] = useState(params.get("date_to") || "");
  const [dateError, setDateError] = useState("");
  const rawPage = params.get("page") || "1";
  const page = /^\d+$/.test(rawPage) && Number.isSafeInteger(Number(rawPage)) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const filters: APDashboardInvoiceFilters = {
    search: params.get("search") || undefined, status: (params.get("status") || undefined) as InvoiceStatusFilter | undefined,
    ap_status: (params.get("ap_status") || undefined) as APWorkflowStage | undefined, vendor_id: params.get("vendor_id") || undefined,
    date_from: params.get("date_from") || undefined, date_to: params.get("date_to") || undefined, currency: params.get("currency") || undefined,
    priority: (params.get("priority") || undefined) as APDashboardInvoiceFilters["priority"], reporting_currency: params.get("reporting_currency") || undefined,
    sort_by: (params.get("sort_by") || "issue_date") as APDashboardInvoiceFilters["sort_by"], sort_order: (params.get("sort_order") || "desc") as "asc" | "desc",
    limit: 10, offset: (page - 1) * 10,
  };
  const invoices = useAPInvoices(filters);
  const vendors = useVendorsList();
  const denied = (invoices.error as { response?: { status?: number } } | null)?.response?.status === 403;
  const parsedRows = recordArray<APInvoiceRow>(invoices.data?.items);
  const rows = parsedRows ?? [];
  const payloadMalformed = !invoices.isPending && !invoices.isError && invoices.data !== undefined && (parsedRows === null || typeof invoices.data !== "object" || Array.isArray(invoices.data));
  const total = Number.isFinite(Number(invoices.data?.total)) ? Number(invoices.data?.total) : 0;
  const totalPages = Math.max(1, Math.ceil(total / 10));
  const hasFilters = ["search", "status", "ap_status", "vendor_id", "date_from", "date_to", "currency", "priority"].some((key) => params.get(key));
  const activeChips = ([['search', 'Search'], ['status', 'Status'], ['ap_status', 'AP stage'], ['vendor_id', 'Vendor'], ['date_from', 'From'], ['date_to', 'To'], ['currency', 'Currency'], ['priority', 'Priority']] as Array<[string, string]>)
    .filter(([key]) => params.get(key))
    .map(([key, name]) => {
      const value = params.get(key) as string;
      const text = key === "vendor_id" ? (Array.isArray(vendors.data) ? vendors.data : []).find((vendor) => vendor.id === value)?.name ?? value
        : key === "status" ? (value === "paid" ? "Paid (customer-reported)" : label(value))
        : key === "ap_status" || key === "priority" ? label(value) : value;
      return { key, name, text };
    });
  const update = (changes: Record<string, string>, preservePage = false) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    if (!preservePage) next.delete("page");
    router.replace(next.size ? `/dashboard/history?${next}` : "/dashboard/history", { scroll: false });
  };
  const reset = () => router.replace("/dashboard/history", { scroll: false });
  const currencies = Array.from(new Set([...currencyChoices, ...rows.map((row) => row.currency), filters.currency || "", filters.reporting_currency || ""])).filter(Boolean);
  const select = (name: string, key: string, options: Array<{ value: string; text: string }>, placeholder: string) => <label className="hh-select"><span className={advanced ? "" : "hh-sr-only"}>{name}</span><select aria-label={name} value={params.get(key) || ""} disabled={denied} onChange={(event) => update({ [key]: event.target.value })}><option value="">{placeholder}</option>{options.map((option) => <option value={option.value} key={option.value}>{option.text}</option>)}</select></label>;

  return <div className="hc-workbench hh-history">
    <div className="hh-page-head"><PageHeading eyebrow="FINANCE WORKSPACE" title="Invoice History" note="Search and filter your invoice register" actions={!denied ? <Link className="hc-button hc-primary" href="/dashboard/upload"><Plus size={18}/>Add invoice</Link> : undefined} /></div>
    <section className={`hc-panel hh-filters${advanced ? " hh-expanded" : ""}`} aria-label="Invoice filters">
      <div className="hh-filter-row"><form className="hh-search" onSubmit={(event) => { event.preventDefault(); update({ search: search.trim() }); }}><label className={advanced ? "hh-search-label" : "hh-sr-only"} htmlFor="hh-search">Search invoices</label><div><Search size={18}/><input id="hh-search" value={search} disabled={denied} placeholder="Search by vendor, invoice number…" onChange={(event) => setSearch(event.target.value)}/>{search && <button type="button" aria-label="Clear search" onClick={() => update({ search: "" })}><X size={15}/></button>}</div></form>
        {select("Invoice status", "status", statuses.map((value) => ({ value, text: value === "paid" ? "Paid (customer-reported)" : label(value) })), "All Statuses")}
        {select("AP stage", "ap_status", stages.map((value) => ({ value, text: label(value) })), "All AP Stages")}
        {select("Vendor", "vendor_id", (Array.isArray(vendors.data) ? vendors.data : []).filter((vendor) => Boolean(vendor)).map((vendor) => ({ value: vendor.id, text: vendor.name })), "All Vendors")}
        <div className="hh-date-wrap"><button className="hc-button" aria-label="Date range" aria-expanded={dateOpen} disabled={denied} onClick={() => setDateOpen((open) => !open)}><CalendarDays size={18}/>{filters.date_from || filters.date_to ? `${filters.date_from || "Any start"} – ${filters.date_to || "Any end"}` : "All dates"}</button>{dateOpen && <div className="hh-date-panel"><label>Date from<input aria-label="Date from" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)}/></label><label>Date to<input aria-label="Date to" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)}/></label>{dateError && <p role="alert">{dateError}</p>}<button className="hc-button hc-primary" onClick={() => { if (dateFrom && dateTo && dateFrom > dateTo) { setDateError("The end date must not precede the start date."); return; } update({ date_from: dateFrom, date_to: dateTo }); setDateOpen(false); }}>Apply date range</button></div>}</div>
      </div>
      {vendors.isError && <p className="hh-filter-notice" role="status">Vendor options could not be loaded. Other invoice filters remain available.</p>}
      <div className="hh-more-row">{select("Original currency", "currency", currencies.map((value) => ({ value, text: value })), "All Currencies")}{advanced && <>{select("Priority", "priority", ["low", "medium", "high", "urgent"].map((value) => ({ value, text: label(value) })), "All Priorities")}{select("Reporting currency", "reporting_currency", currencies.map((value) => ({ value, text: value })), "No conversion")}{select("Sort by", "sort_by", ["issue_date", "created_at", "due_date", "amount"].map((value) => ({ value, text: label(value) })), "Issue Date")}{select("Sort order", "sort_order", [{ value: "asc", text: "Ascending" }, { value: "desc", text: "Descending" }], "Descending")}</>}
        <button className="hc-button" disabled={denied} aria-expanded={advanced} onClick={() => setAdvanced((open) => !open)}><Filter size={17}/>{advanced ? "Fewer filters" : "More filters"}</button>{hasFilters && !activeChips.length && <button className="hh-clear" onClick={reset}><X size={14}/>Clear filters</button>}
      </div>
      {activeChips.length > 0 && <div className="hh-active-filters" aria-label="Active filters"><span>Active filters</span>{activeChips.map((chip) => <button key={chip.key} className="hh-chip" aria-label={`Remove ${chip.name} filter: ${chip.text}`} onClick={() => update({ [chip.key]: "" })}>{chip.name}: {chip.text}<X size={12}/></button>)}<button className="hh-clear" onClick={reset}><X size={14}/>Reset all filters</button></div>}
    </section>
    <section className="hc-panel hh-register" aria-label="Invoice register" aria-busy={invoices.isFetching}>
      {invoices.isPending ? <div className="hh-loading" role="status"><span className="hh-sr-only">Loading invoice history</span>{Array.from({ length: 10 }, (_, index) => <div key={index}><span/><span/><span/><span/><span/></div>)}</div> : invoices.isError || payloadMalformed ? <div className="hh-state" role="alert">{denied ? <ShieldAlert size={36}/> : <AlertCircle size={36}/>}<h2>{denied ? "Permission denied" : "Unable to load invoices"}</h2><p>{denied ? "You don't have permission to view this workspace's invoice register." : payloadMalformed ? "The invoice register response was malformed, so no records are shown." : getErrorMessage(invoices.error, "The invoice register could not be retrieved. No records have been changed.")}</p>{!denied && <button className="hc-button hc-primary" onClick={() => void invoices.refetch()}><RefreshCw size={16}/>Retry</button>}<Link className="hc-button" href="/dashboard/work-queue">Back to Work Queue</Link></div> : !rows.length ? <div className="hh-state"><Inbox size={40}/><h2>{!hasFilters ? "No invoices available" : filters.search && !["status", "vendor_id", "ap_status", "date_from", "date_to", "currency", "priority"].some((key) => params.get(key)) ? "No search results" : "No invoices match these filters"}</h2><p>{hasFilters ? "Try a different search or clear the current filters to restore your register." : "Your invoice register will appear here after you add your first invoice."}</p>{hasFilters ? <button className="hc-button hc-primary" onClick={reset}>Clear filters</button> : <Link className="hc-button hc-primary" href="/dashboard/upload"><Plus size={16}/>Add invoice</Link>}</div> : <><div className="hh-table-scroll"><table><thead><tr><th>Invoice #</th><th>Vendor</th><th>Issue date</th><th>Invoice status</th><th>AP stage</th><th>Amount &amp; currency</th><th>Row action</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.invoice_number || "Not provided"}</strong></td><td>{row.vendor_name || "Not provided"}</td><td>{issueDate(row.issue_date)}</td><td><span className={`hc-badge ${["paid", "approved", "payment_ready"].includes(row.status) ? "hc-green" : ["overdue", "rejected", "match_exception", "coding_exception"].includes(row.status) ? "hc-red" : row.status === "awaiting_approval" ? "hc-amber" : "hc-blue"}`} title={row.status === "paid" ? "Customer-reported payment status, not independently verified settlement" : undefined}>{["paid", "approved"].includes(row.status) ? <CheckCircle2 size={13}/> : <AlertCircle size={13}/>} {row.status === "paid" ? "Paid (reported)" : label(row.status)}</span></td><td>{row.ap_status ? label(row.ap_status) : "Not started"}</td><td className="hh-amount"><strong>{amount(row)} {row.currency}</strong></td><td>{row.document_id ? <Link className="hh-open" href={`/dashboard/document/${encodeURIComponent(row.document_id)}`}>Open invoice</Link> : <span>Document unavailable</span>}</td></tr>)}</tbody></table></div><footer className="hh-pager"><p>Showing {filters.offset! + 1}–{Math.min(filters.offset! + rows.length, total)} of {countLabel(total)} invoices</p><nav aria-label="Invoice history pagination"><button aria-label="Previous page" disabled={page <= 1} onClick={() => update({ page: String(page - 1) }, true)}><ChevronLeft size={14}/><span>Previous</span></button>{Array.from(new Set([1, page, Math.min(page + 1, totalPages), totalPages])).sort((a, b) => a - b).map((number, index, pages) => <span className="hh-page-item" key={number}>{index > 0 && number - pages[index - 1] > 1 && <span className="hh-ellipsis">…</span>}<button aria-label={`Page ${number}`} aria-current={page === number ? "page" : undefined} onClick={() => update({ page: String(number) }, true)}>{number}</button></span>)}<button aria-label="Next page" disabled={page >= totalPages} onClick={() => update({ page: String(page + 1) }, true)}><span>Next</span><ChevronRight size={14}/></button></nav></footer></>}
    </section>
    <p className="hh-scope-note">This register covers invoices admitted to Accounts Payable. Uploads awaiting AP handoff and other document types remain in the document register.</p>
    <Link className="hh-all-documents" href="/dashboard/history?view=documents">View all document types</Link>
  </div>;
}
