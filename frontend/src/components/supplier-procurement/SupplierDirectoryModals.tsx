"use client";

import { useEffect, useRef, useState } from "react";
import { useCreateVendor, useUnblockVendor, useVendorStatement } from "@/hooks/useAP";
import type { VendorDetail, VendorListRow } from "@/api/ap";
import { ledgerAmount, ledgerCurrency, statementAmount } from "@/lib/supplierLedger";
import { Icon, currencyOrNull, errorDetail, fmtDate, fmtDateTime, moneyIn, readableAmount, titleCase } from "./ui";
import { ModalFrame } from "./SupplierModals";
import { useFocusTrap } from "@/hooks/useFocusTrap";

/* ── Add Supplier Master Record (74d7257e) ─────────────────────────── */
export function AddSupplierMasterModal({ onClose }: { onClose: () => void }) {
  const create = useCreateVendor();
  const [form, setForm] = useState({
    name: "", country: "", tax_id: "", registration_number: "", email: "", phone: "", website: "",
    address_line1: "", address_line2: "", city: "", state: "", postal_code: "", category: "", industry: "",
  });
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);
  const fieldClass = "w-full h-11 px-3.5 bg-white border border-[#DCE3F7] rounded-lg sp-body-md text-[#151A32]";
  const labelClass = "sp-title-sm text-[#151A32] flex items-center gap-1";
  function set<K extends keyof typeof form>(key: K, value: string) { setForm((prev) => ({ ...prev, [key]: value })); }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) { setError("Company legal name is required."); return; }
    if (!form.email.trim()) { setError("Primary AP billing contact email is required."); return; }
    if (submitted.current || create.isPending) return;
    submitted.current = true;
    setError(null);
    create.mutate({
      name: form.name.trim(),
      country: form.country.trim() || null,
      tax_id: form.tax_id.trim() || null,
      registration_number: form.registration_number.trim() || null,
      email: form.email.trim(),
      phone: form.phone.trim() || null,
      website: form.website.trim() || null,
      address_line1: form.address_line1.trim() || null,
      address_line2: form.address_line2.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      postal_code: form.postal_code.trim() || null,
      category: form.category.trim() || null,
      industry: form.industry.trim() || null,
      is_active: true,
    }, {
      onSuccess: onClose,
      onError: (e) => { submitted.current = false; setError(errorDetail(e, "Could not create the supplier master record.")); },
    });
  }

  return (
    <ModalFrame
      title="Add Supplier Master Record"
      subtitle="Configure vendor entity, tax identification and AP contact routing."
      onClose={onClose}
      width={896}
      labelledBy="add-supplier-title"
      disabledClose={create.isPending}
    >
      <form onSubmit={submit} noValidate>
        <div className="px-6 py-4 max-h-[70vh] overflow-y-auto space-y-6">
          {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
          <section className="p-4 rounded-xl bg-white border border-[#DCE3F7] flex flex-col gap-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7]">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center"><Icon name="apartment" size={18} /></span>
                <span className="sp-title-md text-[#151A32]">Legal Entity Information</span>
              </div>
              <span className="sp-label-sm uppercase tracking-wider text-[#5D6886]">Core Registry</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="md:col-span-2 flex flex-col gap-1.5"><span className={labelClass}>Company Legal Name<span className="text-[#B4232F]">*</span></span><input required className={fieldClass} placeholder="e.g. Datadog Cloud Analytics SAS" value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={200} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Country / Region</span><input className={fieldClass} placeholder="France (EU)" value={form.country} onChange={(e) => set("country", e.target.value)} maxLength={100} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Tax ID / VAT Number</span><input className={fieldClass} placeholder="e.g. FR 84 480123456" value={form.tax_id} onChange={(e) => set("tax_id", e.target.value)} maxLength={100} /></label>
              <label className="md:col-span-2 flex flex-col gap-1.5"><span className={labelClass}>Trade Register # (SIREN / Registration Code)</span><input className={fieldClass} placeholder="e.g. RCS Paris 844 801 234" value={form.registration_number} onChange={(e) => set("registration_number", e.target.value)} maxLength={100} /></label>
            </div>
          </section>

          <section className="p-4 rounded-xl bg-white border border-[#DCE3F7] flex flex-col gap-4">
            <div className="flex items-center justify-between pb-2 border-b border-[#DCE3F7]">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-[#F3F2FF] text-[#0040DB] flex items-center justify-center"><Icon name="payments" size={18} /></span>
                <span className="sp-title-md text-[#151A32]">AP Contact &amp; Classification</span>
              </div>
              <span className="sp-label-sm uppercase tracking-wider text-[#5D6886]">Vendor Master</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Primary AP Billing Contact Email<span className="text-[#B4232F]">*</span></span><input required type="email" className={fieldClass} placeholder="remittance@vendor.com" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={254} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Phone</span><input className={fieldClass} value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={60} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Website</span><input className={fieldClass} value={form.website} onChange={(e) => set("website", e.target.value)} maxLength={300} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Category</span><input className={fieldClass} value={form.category} onChange={(e) => set("category", e.target.value)} maxLength={100} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Industry</span><input className={fieldClass} value={form.industry} onChange={(e) => set("industry", e.target.value)} maxLength={100} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Address line 1</span><input className={fieldClass} value={form.address_line1} onChange={(e) => set("address_line1", e.target.value)} maxLength={200} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Address line 2</span><input className={fieldClass} value={form.address_line2} onChange={(e) => set("address_line2", e.target.value)} maxLength={200} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>City</span><input className={fieldClass} value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={100} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>State / region</span><input className={fieldClass} value={form.state} onChange={(e) => set("state", e.target.value)} maxLength={100} /></label>
              <label className="flex flex-col gap-1.5"><span className={labelClass}>Postal code</span><input className={fieldClass} value={form.postal_code} onChange={(e) => set("postal_code", e.target.value)} maxLength={40} /></label>
            </div>
          </section>

          <div className="p-3.5 rounded-xl bg-[#F3F2FF] border border-[#DCE3F7] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Icon name="verified_user" size={20} className="text-[#0040DB]" />
              <span className="sp-title-sm text-[#151A32]">Master record scope:</span>
              <span className="sp-body-md text-[#5D6886]">Payment terms, settlement currency, GL defaults and domain allowlists are not part of the approved create contract and are not fabricated.</span>
            </div>
          </div>
        </div>
        <div className="shrink-0 px-6 py-4 bg-white border-t border-[#DCE3F7] flex items-center justify-between gap-4 shadow-[0_-4px_16px_rgba(16,21,45,0.03)]">
          <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]"><Icon name="shield" size={18} className="text-[#0040DB]" /><span>Controlled supplier master ledger</span></div>
          <div className="flex items-center gap-2 justify-end">
            <button type="button" onClick={onClose} disabled={create.isPending} className="h-11 px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-title-sm hover:bg-[#F3F2FF]">Cancel</button>
            <button type="submit" disabled={create.isPending} className="h-11 px-5 rounded-lg bg-[#315CF6] text-white sp-title-sm shadow-sm hover:bg-[#294BDC] inline-flex items-center gap-2 disabled:opacity-55"><Icon name="check" size={18} /><span>{create.isPending ? "Creating…" : "Create Supplier Master"}</span></button>
          </div>
        </div>
      </form>
    </ModalFrame>
  );
}

/* ── Read-only Statement Reconciliation (354f5473) ─────────────────── */
export function StatementReconciliationModal({ vendorId, vendorName, onClose, onRequestDocuments }: { vendorId: string; vendorName: string; onClose: () => void; onRequestDocuments?: () => void }) {
  const statement = useVendorStatement(vendorId);
  const data = statement.data;
  // Kevin's finding: the modal defaulted a missing currency to USD and a missing figure to
  // 0, so an unanswered statement read looked like a confirmed $0.00 balance. Both are
  // now unknown: the currency is only shown when the workspace returned one, and an
  // amount it did not return is stated as unavailable.
  const currency = ledgerCurrency(data?.currency);
  const currencyLabel = currency ?? "Currency not returned";
  const total = ledgerAmount(data?.total_purchases);
  const paid = ledgerAmount(data?.total_payments);
  const balance = ledgerAmount(data?.total_balance);
  const recent = data?.recent_invoices ?? [];
  const openInvoices = recent.filter((inv) => !["paid", "reconciled"].includes(String(inv.status || "").toLowerCase()));
  // A ratio is only arithmetic when both sides were returned, and only meaningful when the
  // invoiced total is above zero.
  const health = total !== null && paid !== null && total > 0 ? Math.min(100, Math.max(0, (paid / total) * 100)) : null;
  const show = (value: unknown, rowCurrency?: unknown) => {
    const formatted = statementAmount(value, rowCurrency ?? currency);
    if (formatted.state === "amount") return formatted.text;
    if (formatted.state === "amount_no_currency") return formatted.text;
    return "Unavailable";
  };

  const reconciliationRef = useRef<HTMLDivElement>(null);
  useFocusTrap(reconciliationRef, true, onClose);

  return (
    <div ref={reconciliationRef} className="fixed inset-0 z-[82] flex items-center justify-center p-4 sm:p-6 bg-[#151A32]/40 backdrop-blur-[2px] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="reconciliation-modal-title">
      <section className="relative w-full max-w-6xl my-auto bg-white rounded-xl shadow-[0_22px_48px_rgba(16,21,45,0.18)] flex flex-col max-h-[942px] overflow-hidden">
        <div className="bg-[#F3F2FF] px-6 py-2.5 flex flex-wrap items-center justify-between text-[#151A32] gap-y-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#315CF6] text-white"><Icon name="sync_alt" size={14} /></span>
            <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Read-only supplier statement</span>
            <span className="w-1.5 h-1.5 rounded-full bg-[#BFCBFF]" />
            <span className="sp-label-sm text-[#0040DB] font-semibold">Approved contract: GET /vendors/{"{id}"}/statement</span>
          </div>
          <div className="flex items-center gap-1 text-[#5D6886]"><Icon name="verified_user" size={16} /><span className="sp-body-sm">Tenant-scoped · server-authoritative figures</span></div>
        </div>

        <header className="px-6 py-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="sp-label-sm uppercase px-2 py-0.5 rounded-full bg-[#ECECFF] text-[#0040DB] font-bold">Vendor {vendorId.length > 14 ? vendorId.slice(0, 8) : vendorId}</span>
              <span className="sp-label-sm uppercase px-2.5 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886]">Currency: {currencyLabel}</span>
              <span className="sp-label-sm uppercase px-2.5 py-0.5 rounded-full bg-[#ECECFF] text-[#434655] font-semibold">Live statement</span>
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <h2 id="reconciliation-modal-title" className="sp-headline-md text-[#151A32] tracking-tight">Supplier Statement Reconciliation</h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] sp-label-md text-[#151A32] font-medium"><Icon name="domain" size={16} className="text-[#0040DB]" />{data?.vendor_name || vendorName}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex flex-col text-right">
              <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Source</span>
              <span className="sp-title-sm text-[#151A32]">Vendor statement ledger</span>
            </div>
            <button aria-label="Close modal dialog" onClick={onClose} className="w-11 h-11 rounded-lg flex items-center justify-center text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF]"><Icon name="close" size={24} /></button>
          </div>
        </header>

        <div className="overflow-y-auto px-6 py-4 space-y-4 bg-[#F7F9FF]">
          {statement.isLoading && <div className="p-6 rounded-xl bg-white border border-[#DCE3F7] sp-body-md text-[#5D6886]" role="status">Loading supplier statement…</div>}
          {statement.isError && (
            <div role="alert" className="p-4 rounded-xl bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-md flex items-center justify-between gap-3">
              <span>{errorDetail(statement.error, "Could not load this supplier statement.")}</span>
              <button type="button" onClick={() => statement.refetch()} className="underline font-medium">Retry</button>
            </div>
          )}
          {data && (
            <>
              <div className="p-3 rounded-xl bg-white border border-[#DCE3F7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#ECECFF] flex items-center justify-center text-[#0040DB] shrink-0"><Icon name="receipt_long" size={18} /></div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="sp-title-sm text-[#151A32] truncate">Statement for {data.vendor_name || vendorName}</span>
                      <span className="sp-label-sm px-2 py-0.5 rounded bg-[#EFFAF4] text-[#0F6B4A] uppercase font-semibold">Read-only</span>
                    </div>
                    <span className="sp-body-sm text-[#5D6886] truncate">Recent invoices and ledger totals are returned by the approved statement contract. Import, OCR and auto-match are not supported.</span>
                  </div>
                </div>
                {onRequestDocuments && (
                  <button type="button" onClick={onRequestDocuments} className="px-3 py-1.5 h-8 rounded-lg border border-[#DCE3F7] bg-white text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF] sp-title-sm flex items-center gap-1 shrink-0"><Icon name="folder_open" size={16} />Document requests</button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Statement Total" icon="receipt_long" value={show(data.total_purchases)} badge={total === null ? "not returned" : `${recent.length} items`} />
                <StatCard label="Payments Recorded" icon="task_alt" value={show(data.total_payments)} badge={paid === null ? "not returned" : `${recent.filter((i) => ["paid", "reconciled"].includes(String(i.status || "").toLowerCase())).length} paid`} tone="success" />
                <StatCard label="Open Balance (statement)" icon="warning" value={show(data.total_balance)} badge={balance === null ? "not returned" : `${openInvoices.length} open`} tone="warning" />
                <StatCard label="Paid / Invoiced" icon="analytics" value={health === null ? "—" : `${health.toFixed(1)}%`} badge={health === null ? "needs both totals" : "statement figures only"} tone="primary" />
              </div>

              <section className="bg-white rounded-xl border border-[#DCE3F7] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#DCE3F7] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="sp-title-md text-[#151A32]">Statement lines &amp; AP subledger</h3>
                    <span className="sp-label-sm px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886]">{recent.length} recent invoices</span>
                  </div>
                  <span className="sp-body-sm text-[#5D6886]">Read-only view · no reconciliation write actions</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7]">
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Invoice</th>
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Issue date</th>
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Due date</th>
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase">Status</th>
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase text-right">Statement amount</th>
                      <th className="px-4 sp-label-sm text-[#5D6886] uppercase text-right">AP subledger</th>
                    </tr></thead>
                    <tbody className="divide-y divide-[#DCE3F7]">
                      {recent.map((inv, index) => (
                        <tr key={inv.document_id || inv.id || index} className="h-12 hover:bg-[#F7F9FF]">
                          <td className="px-4 sp-body-md font-medium text-[#151A32] tabular-nums">{inv.invoice_number || inv.document_id?.slice(0, 8) || "—"}</td>
                          <td className="px-4 sp-body-md text-[#5D6886] tabular-nums">{inv.issue_date || "—"}</td>
                          <td className="px-4 sp-body-md text-[#5D6886] tabular-nums">{inv.due_date || "—"}</td>
                          <td className="px-4"><span className="inline-flex items-center px-2.5 h-6 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm uppercase">{titleCase(inv.status)}</span></td>
                          <td className="px-4 text-right sp-financial-md text-[#151A32] tabular-nums">{show(inv.amount, inv.currency)}</td>
                          {/* The statement contract returns no independent subledger figure for a
                              statement line. Repeating the statement amount here presented one number
                              as two sources that agreed; the gap is stated instead. */}
                          <td className="px-4 text-right sp-body-sm text-[#5D6886]">Not returned by this contract</td>
                        </tr>
                      ))}
                      {!recent.length && <tr><td colSpan={6} className="px-6 py-8 text-center sp-body-sm text-[#5D6886]">No recent statement lines were returned for this supplier.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
              <p className="sp-body-sm text-[#5D6886]">The approved statement contract exposes aggregate totals and recent invoice rows only. It returns no independent AP subledger figure per line, so the subledger column says so rather than repeating the statement amount. Ledger matching, statement upload, OCR extraction and discrepancy flagging are owner-gated and not implemented here.</p>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function StatCard({ label, icon, value, badge, tone }: { label: string; icon: string; value: string; badge: string; tone?: "success" | "warning" | "primary" }) {
  const iconCls = tone === "success" ? "bg-[#EFFAF4] text-[#0F6B4A]" : tone === "warning" ? "bg-[#FFF8E8] text-[#8A5A00]" : tone === "primary" ? "bg-[#DDE1FF] text-[#0040DB]" : "bg-[#F3F2FF] text-[#294BDC]";
  const valueCls = tone === "warning" ? "text-[#8A5A00]" : tone === "primary" ? "text-[#0040DB]" : "text-[#151A32]";
  return (
    <div className="p-4 rounded-xl bg-white border border-[#DCE3F7] shadow-xs flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">{label}</span>
        <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${iconCls}`}><Icon name={icon} size={16} /></span>
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <span className={`sp-financial-lg ${valueCls} tabular-nums`}>{value}</span>
        <span className="sp-label-sm px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] whitespace-nowrap">{badge}</span>
      </div>
    </div>
  );
}

/* ── Blocked & Compliance Held Vendor Profile Drawer (fbfbc843) ─────── */
export function BlockedVendorDrawer({ row, detail, onClose, onStatement, onRequestDocuments }: {
  row: VendorListRow;
  detail?: VendorDetail;
  onClose: () => void;
  onStatement: () => void;
  onRequestDocuments: () => void;
}) {
  const vendor = detail && !Array.isArray(detail) ? detail : undefined;
  const unblock = useUnblockVendor(row.id);
  const statement = useVendorStatement(row.id);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "vouchers" | "bank" | "audit">("overview");
  const name = vendor?.name || row.name;
  const isBlocked = Boolean(vendor?.is_blocked ?? row.is_blocked);
  const hold = Boolean(vendor?.payment_hold ?? row.payment_hold);
  const reason = vendor?.blocked_reason || vendor?.payment_hold_reason || row.blocked_reason || (isBlocked ? "Supplier is blocked for AP payments." : hold ? "Payment hold active." : "No compliance hold on record.");
  // An unknown currency is never USD: the drawer states the currency is not returned.
  const currency = currencyOrNull(statement.data?.currency, row.currency, vendor?.typical_currency);
  const currencyLabel = currency ?? "Currency not returned";
  const recent = statement.data?.recent_invoices ?? [];
  const openInvoices = recent.filter((inv) => !["paid", "reconciled", "void", "cancelled", "rejected"].includes(String(inv.status || "").toLowerCase()));
  const voucherRows = openInvoices.length ? openInvoices : recent;
  // Only readable amounts are totalled; a voucher with no amount never counts as zero.
  const voucherAmounts = voucherRows
    .map((inv) => readableAmount(inv.amount))
    .filter((value): value is number => value !== null);
  const voucherTotal = voucherAmounts.reduce((sum, value) => sum + value, 0);
  const vouchersUnpriced = voucherRows.length - voucherAmounts.length;
  const statementBalance = readableAmount(statement.data?.total_balance);
  const displayedTotal = statementBalance !== null && voucherRows.length === openInvoices.length
    ? statementBalance
    : voucherTotal;
  const code = `#${row.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function requestUnblock() {
    setError(null);
    unblock.mutate(undefined, { onError: (e) => setError(errorDetail(e, "Could not unblock this supplier.")) });
  }

  const vouchersCard = (
    <div className="border border-[#DCE3F7] rounded-xl overflow-hidden bg-white">
      <div className="p-3 bg-[#F7F9FF] border-b border-[#DCE3F7] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider font-semibold">Vouchers Under Hold ({voucherRows.length})</span>
          {isBlocked || hold ? <span className="bg-[#FDF1F2] text-[#B4232F] sp-label-sm text-[11px] font-bold px-2 py-0.5 rounded-full">Disbursements Frozen</span> : null}
        </div>
        <span className="sp-financial-md text-[#B4232F] font-bold tabular-nums">Total: {moneyIn(displayedTotal, currency)}{vouchersUnpriced ? ` · ${vouchersUnpriced} without a readable amount` : ""}</span>
      </div>
      {statement.isLoading ? (
        <p className="p-4 sp-body-sm text-[#5D6886]" role="status">Loading vendor statement…</p>
      ) : statement.isError ? (
        <div className="p-4 sp-body-sm text-[#B4232F] flex items-center justify-between gap-2">
          <span>{errorDetail(statement.error, "Could not load open vouchers.")}</span>
          <button type="button" onClick={() => void statement.refetch()} className="underline font-medium">Retry</button>
        </div>
      ) : !voucherRows.length ? (
        <p className="p-4 sp-body-sm text-[#5D6886]">No recent invoices were returned by the statement API for this supplier.</p>
      ) : (
        <table className="w-full text-left border-collapse sp-body-sm">
          <thead>
            <tr className="bg-white border-b border-[#DCE3F7] text-[11px] sp-label-sm text-[#5D6886] uppercase tracking-wider">
              <th className="p-2.5 font-semibold">Voucher / Invoice</th>
              <th className="p-2.5 font-semibold text-right">Gross Value</th>
              <th className="p-2.5 font-semibold">Status &amp; Due Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3F7] text-[#151A32]">
            {voucherRows.map((inv, index) => (
              <tr key={inv.document_id || inv.id || index} className="hover:bg-[#F7F9FF] transition-colors">
                <td className="p-2.5 align-top">
                  <div className="sp-title-sm text-[13px] font-semibold text-[#151A32] font-mono">{inv.invoice_number || inv.document_id?.slice(0, 10) || "—"}</div>
                  <span className="text-[11px] text-[#5D6886] block">{inv.issue_date ? `Issued ${fmtDate(inv.issue_date)}` : "Statement line"}</span>
                </td>
                <td className="p-2.5 align-top text-right sp-financial-md text-[#B4232F] font-bold whitespace-nowrap tabular-nums">{moneyIn(inv.amount, currencyOrNull(inv.currency, currency))}</td>
                <td className="p-2.5 align-top">
                  <span className={`inline-flex items-center gap-1 sp-label-sm text-[11px] px-1.5 py-0.5 rounded font-medium ${String(inv.status || "").toLowerCase() === "overdue" ? "text-[#B4232F] bg-[#FDF1F2]" : "text-[#8A5A00] bg-[#FFF8E8]"}`}>
                    {titleCase(inv.status || "open")}
                  </span>
                  <span className="text-[11px] text-[#5D6886] block mt-0.5">{inv.due_date ? `Due: ${fmtDate(inv.due_date)}` : "Due date not provided"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  const bankCard = (
    <div className="p-4 bg-[#F7F9FF] border border-[#DCE3F7] rounded-xl flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider font-semibold">Registered Bank Instruction Profile</span>
        <span className={`sp-label-sm px-2 py-0.5 rounded font-semibold border ${isBlocked || hold ? "bg-[#FDF1F2] text-[#B4232F] border-[#B4232F]/20" : "bg-[#EFFAF4] text-[#0F6B4A] border-[#0F6B4A]/20"}`}>{isBlocked || hold ? "Verification Required" : "On File"}</span>
      </div>
      <div className="p-3 bg-white border border-[#DCE3F7] rounded-lg flex flex-col gap-2">
        <div className="flex items-center justify-between sp-body-sm">
          <div className="flex items-center gap-2"><Icon name="account_balance" size={20} className="text-[#0040DB]" /><span className="sp-title-sm text-[#151A32]">{vendor?.bank_name || "Bank details not provided"}</span></div>
          <span className="sp-label-sm text-[#5D6886]">{[vendor?.bank_country, currencyOrNull(vendor?.typical_currency, row.currency)].filter(Boolean).join(" ") || currencyLabel}</span>
        </div>
        <div className="bg-[#F3F2FF] p-2 rounded font-mono sp-financial-md text-[13px] text-[#151A32] flex items-center justify-between gap-2">
          <span>{vendor?.bank_name ? "Bank account on file" : "No bank account on file"}</span>
          <span className={`text-[11px] sp-title-sm flex items-center gap-1 shrink-0 ${isBlocked || hold ? "text-[#B4232F]" : "text-[#0F6B4A]"}`}>
            <Icon name={isBlocked || hold ? "warning" : "lock"} size={14} />{isBlocked || hold ? "Not Confirmed" : "Recorded"}
          </span>
        </div>
        <div className="text-[11px] text-[#5D6886] flex items-start gap-1.5">
          <Icon name="verified_user" size={15} className="text-[#5D6886] shrink-0 mt-0.5" />
          <span>Account numbers are not exposed by the vendor API. Bank-change review is an internal control and does not imply external bank confirmation.</span>
        </div>
      </div>
    </div>
  );

  return (
    <aside role="dialog" aria-modal="true" aria-label="Supplier profile and compliance hold" className="w-full xl:w-[460px] shrink-0 bg-white rounded-xl shadow-lg flex flex-col overflow-hidden border border-[#DCE3F7]">
      <div className="p-4 bg-white border-b border-[#DCE3F7] flex items-start justify-between gap-2">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-[#FDF1F2] text-[#B4232F] flex items-center justify-center font-bold text-sm shrink-0 mt-0.5 border border-[#B4232F]/20">
            <Icon name="gavel" size={22} />
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider">Supplier Profile &amp; Compliance Hold</span>
              {isBlocked || hold ? (
                <span className="inline-flex items-center gap-1 bg-[#FDF1F2] text-[#B4232F] border border-[#B4232F]/30 sp-label-sm text-[11px] font-bold px-2 py-0.5 rounded-full"><span className="w-1.5 h-1.5 rounded-full bg-[#B4232F]" />{isBlocked ? "Compliance Blocked" : "Payment Hold"}</span>
              ) : (
                <span className="inline-flex items-center gap-1 bg-[#EFFAF4] text-[#0F6B4A] border border-[#0F6B4A]/20 sp-label-sm text-[11px] font-bold px-2 py-0.5 rounded-full">Active</span>
              )}
            </div>
            <h2 className="sp-title-md text-[#151A32] truncate mt-1">{name}</h2>
            <span className="sp-body-sm text-[#5D6886]">Vendor ID: {code}{row.country ? ` • ${row.country}` : ""}{vendor?.category ? ` • ${vendor.category}` : ""}</span>
          </div>
        </div>
        <button aria-label="Close Drawer" onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[#F3F2FF] flex items-center justify-center text-[#5D6886] hover:text-[#151A32] shrink-0"><Icon name="close" size={20} /></button>
      </div>

      <div className={`px-4 py-3 border-b border-[#DCE3F7] flex flex-col gap-2 ${isBlocked || hold ? "bg-[#FDF1F2]/70" : "bg-[#F3F2FF]"}`}>
        <div className="flex items-start justify-between gap-2">
          <div className={`flex items-center gap-2 ${isBlocked || hold ? "text-[#B4232F]" : "text-[#151A32]"}`}>
            <Icon name={isBlocked || hold ? "error" : "verified"} size={18} />
            <span className="sp-title-sm font-bold tracking-tight">{reason}</span>
          </div>
          {vendor?.risk_level && <span className="font-mono sp-label-sm text-[#B4232F] bg-white/80 border border-[#B4232F]/20 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0">RISK {String(vendor.risk_level).toUpperCase()}</span>}
        </div>
        <div className="flex items-center justify-between sp-body-sm text-[#5D6886] border-t border-[#B4232F]/10 pt-2">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded-full bg-[#B4232F] text-white flex items-center justify-center font-bold text-[10px]">{name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase()}</div>
            <span className="text-[12px]"><strong className="text-[#151A32] font-medium">Risk score {vendor?.risk_score ?? row.risk_score ?? 0}/100</strong></span>
          </div>
          <span className="text-[11px] font-mono text-[#5D6886]">Updated {fmtDate(vendor?.updated_at || vendor?.blocked_at || row.updated_at)}</span>
        </div>
      </div>

      <div className="flex items-center px-4 border-b border-[#DCE3F7] bg-white gap-4 sp-body-sm overflow-x-auto">
        <button type="button" onClick={() => setActiveTab("overview")} className={`py-3 border-b-2 whitespace-nowrap ${activeTab === "overview" ? "border-[#315CF6] text-[#0040DB] sp-title-sm" : "border-transparent text-[#5D6886] hover:text-[#151A32]"}`}>Overview &amp; Holds</button>
        <button type="button" onClick={() => setActiveTab("vouchers")} className={`py-3 border-b-2 whitespace-nowrap flex items-center gap-1.5 ${activeTab === "vouchers" ? "border-[#315CF6] text-[#0040DB] sp-title-sm" : "border-transparent text-[#5D6886] hover:text-[#151A32]"}`}>
          <span>Blocked Vouchers</span>
          <span className="bg-[#FDF1F2] text-[#B4232F] sp-label-sm text-[11px] font-bold px-1.5 rounded-full">{voucherRows.length}</span>
        </button>
        <button type="button" onClick={() => setActiveTab("bank")} className={`py-3 border-b-2 whitespace-nowrap ${activeTab === "bank" ? "border-[#315CF6] text-[#0040DB] sp-title-sm" : "border-transparent text-[#5D6886] hover:text-[#151A32]"}`}>KYC &amp; Banking Evidence</button>
        <button type="button" onClick={() => setActiveTab("audit")} className={`py-3 border-b-2 whitespace-nowrap ${activeTab === "audit" ? "border-[#315CF6] text-[#0040DB] sp-title-sm" : "border-transparent text-[#5D6886] hover:text-[#151A32]"}`}>Audit Trail</button>
      </div>

      <div className="p-4 space-y-4 overflow-y-auto max-h-[calc(100vh-270px)]">
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-[#FDF1F2] border border-[#B4232F]/25 text-[#B4232F] sp-body-sm">{error}</div>}
        {activeTab === "overview" && (
          <>
            {vouchersCard}
            {bankCard}
            <div className="border border-[#DCE3F7] rounded-xl overflow-hidden bg-white">
              <div className="p-3 bg-[#F7F9FF] border-b border-[#DCE3F7] flex items-center justify-between">
                <span className="sp-label-sm text-[#5D6886] uppercase tracking-wider font-semibold">Supplier master summary</span>
                <button type="button" onClick={onStatement} className="sp-label-sm text-[#0040DB] font-semibold hover:underline">Open statement</button>
              </div>
              <table className="w-full text-left border-collapse sp-body-sm">
                <tbody className="divide-y divide-[#DCE3F7]">
                  <DrawerRow label="Legal name" value={name} />
                  <DrawerRow label="Tax ID / VAT" value={vendor?.tax_id || row.tax_id || "Not provided"} />
                  <DrawerRow label="Category" value={vendor?.category || row.category || "Not provided"} />
                  <DrawerRow label="Primary contact" value={vendor?.email || row.email || "Not provided"} />
                  <DrawerRow label="Payment terms" value={String((vendor?.metadata?.payment_terms as string) || "Not provided")} />
                  <DrawerRow label="Open invoices" value={String(statement.data?.open_invoices ?? row.invoice_count ?? voucherRows.length)} />
                </tbody>
              </table>
            </div>
            {vendor?.notes && <div className="p-4 bg-white border border-[#DCE3F7] rounded-xl"><div className="sp-label-sm text-[#5D6886] uppercase mb-1">AP notes</div><p className="sp-body-sm text-[#151A32] leading-relaxed">{vendor.notes}</p></div>}
          </>
        )}
        {activeTab === "vouchers" && (
          <>
            {vouchersCard}
            <p className="sp-body-sm text-[#5D6886]">Voucher rows come from the approved vendor statement endpoint. Invoice-level hold root causes are not returned by the API, so no unsupported compliance reason is shown per invoice.</p>
          </>
        )}
        {activeTab === "bank" && (
          <>
            {bankCard}
            <div className="p-4 border border-[#DCE3F7] rounded-xl bg-white space-y-2 sp-body-sm">
              <div className="flex justify-between"><span className="text-[#5D6886]">Bank institution</span><span className="text-[#151A32] font-medium">{vendor?.bank_name || "Not provided"}</span></div>
              <div className="flex justify-between"><span className="text-[#5D6886]">Bank country</span><span className="text-[#151A32] font-medium">{vendor?.bank_country || "Not provided"}</span></div>
              <div className="flex justify-between"><span className="text-[#5D6886]">Settlement currency</span><span className="text-[#151A32] font-medium">{currencyOrNull(vendor?.typical_currency, currency) ?? "Not returned"}</span></div>
              <div className="flex justify-between"><span className="text-[#5D6886]">Verified tax ID</span><span className="text-[#151A32] font-medium">{vendor?.is_verified ? "Recorded as verified" : "Not verified"}</span></div>
            </div>
          </>
        )}
        {activeTab === "audit" && (
          <div className="border border-[#DCE3F7] rounded-xl overflow-hidden bg-white">
            <table className="w-full text-left border-collapse sp-body-sm">
              <tbody className="divide-y divide-[#DCE3F7]">
                <DrawerRow label="Vendor record ID" value={row.id} />
                <DrawerRow label="Created" value={vendor?.created_at ? fmtDateTime(vendor.created_at) : "Not provided"} />
                <DrawerRow label="Last updated" value={vendor?.updated_at ? fmtDateTime(vendor.updated_at) : "Not provided"} />
                <DrawerRow label="Blocked at" value={vendor?.blocked_at ? fmtDateTime(vendor.blocked_at) : "Not provided"} />
                <DrawerRow label="Blocked by" value={vendor?.blocked_by || "Not provided"} />
                <DrawerRow label="Block reason" value={reason} />
              </tbody>
            </table>
            <p className="p-3 sp-body-sm text-[#5D6886]">Full per-event audit history is not returned by the vendor API; these are the authoritative record fields available.</p>
          </div>
        )}
      </div>

      <div className="p-4 bg-white border-t border-[#DCE3F7] shadow-[0_-4px_12px_rgba(16,21,45,0.04)] flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onRequestDocuments} className="h-11 px-3 bg-[#315CF6] text-white sp-title-sm rounded-lg shadow-sm hover:bg-[#294BDC] flex items-center justify-center gap-2">
            <Icon name="verified" size={18} /><span>Request Bank Verification</span>
          </button>
          {isBlocked || hold ? (
            confirming ? (
              <div className="grid grid-cols-2 gap-1">
                <button type="button" onClick={() => setConfirming(false)} disabled={unblock.isPending} className="h-11 px-2 bg-white border border-[#DCE3F7] sp-label-md rounded-lg">Keep blocked</button>
                <button type="button" onClick={requestUnblock} disabled={unblock.isPending} className="h-11 px-2 bg-[#B4232F] text-white sp-label-md rounded-lg disabled:opacity-55">{unblock.isPending ? "Unblocking…" : "Confirm unblock"}</button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className="h-11 px-3 bg-[#F3F2FF] text-[#B4232F] hover:bg-[#FDF1F2] border border-[#B4232F]/30 sp-title-sm rounded-lg flex items-center justify-center gap-2">
                <Icon name="lock_open" size={18} /><span>Unblock supplier</span>
              </button>
            )
          ) : (
            <button type="button" disabled className="h-11 px-3 bg-[#F3F2FF] text-[#5D6886] border border-[#DCE3F7] sp-title-sm rounded-lg flex items-center justify-center gap-2 opacity-70"><Icon name="lock_open" size={18} />No active hold</button>
          )}
        </div>
        <button type="button" onClick={onClose} className="h-11 w-full bg-white border border-[#DCE3F7] text-[#5D6886] hover:text-[#151A32] hover:bg-[#F3F2FF] sp-title-sm rounded-lg flex items-center justify-center gap-1.5">Close Drawer</button>
      </div>
    </aside>
  );
}

function DrawerRow({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <td className="p-2.5 text-[#5D6886]">{label}</td>
      <td className="p-2.5 text-right font-medium text-[#151A32]">{value}</td>
    </tr>
  );
}
