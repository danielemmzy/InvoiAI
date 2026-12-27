"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { APInvoiceRow, VendorCredit, VendorDetail, VendorStatement } from "@/api/ap";
import { formatAmountSummary, summariseAmounts } from "@/lib/supplierLedger";
import { Icon, currencyOrNull, fmtDate, moneyIn, readableAmount, statusTone, titleCase } from "./ui";

export interface SupplierProfileModel {
  vendorId: string;
  vendor?: VendorDetail;
  statement: VendorStatement;
  vendorName: string;
  /** The currency the workspace returned, or null when it returned none (never a default). */
  currency: string | null;
  code: string;
  initials: string;
  address: string;
  addressLines: string[];
  terms: string;
  category: string;
  primaryContact: string;
  contactTitle: string;
  remittance: string;
  erp: string;
  secondaryContact: string;
  missingRequired: string[];
  hasPreferred: boolean;
  isActive: boolean;
  isBlocked: boolean;
  invoices: APInvoiceRow[];
  credits: VendorCredit[];
  /** State of the credits read: a failure must not look like "no credits". */
  creditsLoading?: boolean;
  creditsError?: string | null;
  /** Why the invoice list on screen is not the whole ledger, when it is not. */
  invoicesNote?: string | null;
  onEdit: () => void;
  canManage: boolean;
  /**
   * True only when a supplier credit may actually be created: the permission **and** the
   * supplier's currency. Without a returned currency the outgoing record would carry an
   * invented code, so the action is refused rather than defaulted.
   */
  canCreateCredit: boolean;
  /** Why credit creation is unavailable, when it is. Used as the control's title. */
  manageBlockedReason?: string;
  onRecordCredit: () => void;
  onOpenCreditsEvents: (credit: VendorCredit) => void;
  onApplyCredit: (credit: VendorCredit) => void;
  onCancelCredit: (credit: VendorCredit) => void;
  onOpenDocuments: () => void;
  onOpenMenu: () => void;
  tabHref: (tab: string) => string;
  vendorPath: string;
}

function StatusPill({ tone, icon, children }: { tone: "success" | "warning" | "danger" | "primary" | "neutral"; icon?: string; children: React.ReactNode }) {
  const map: Record<string, string> = {
    success: "bg-[#EFFAF4] text-[#0F6B4A]",
    warning: "bg-[#FFF8E8] text-[#8A5A00]",
    danger: "bg-[#FDF1F2] text-[#B4232F]",
    primary: "bg-[#DD E1FF] text-[#0040DB]",
    neutral: "bg-[#F3F2FF] text-[#5D6886]",
  };
  const cls = tone === "primary" ? "bg-[#DDE1FF] text-[#0040DB]" : map[tone];
  return (
    <span className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full sp-label-sm uppercase whitespace-nowrap ${cls}`}>
      {icon && <Icon name={icon} size={14} fill={icon === "check_circle" || icon === "verified" || icon === "star" || icon === "lock"} />}
      <span>{children}</span>
    </span>
  );
}

function TabBar({ tab, tabHref, invoiceCount }: { tab: "overview" | "invoices"; tabHref: (tab: string) => string; invoiceCount?: number }) {
  return (
    <div className="border-b border-[#DCE3F7]">
      <div aria-label="Supplier Profile Tabs" className="flex items-center gap-8" role="tablist">
        <Link role="tab" aria-selected={tab === "overview"} href={tabHref("overview")} className={`min-h-[44px] px-1 flex items-center gap-2 sp-title-sm border-b-2 ${tab === "overview" ? "text-[#0040DB] border-[#0040DB]" : "text-[#5D6886] hover:text-[#151A32] border-transparent"}`}>
          <span>Overview</span>
        </Link>
        <Link role="tab" aria-selected={tab === "invoices"} href={tabHref("invoices")} className={`min-h-[44px] px-1 flex items-center gap-2 sp-title-sm border-b-2 ${tab === "invoices" ? "text-[#0040DB] border-[#0040DB]" : "text-[#5D6886] hover:text-[#151A32] border-transparent"}`}>
          <span>Related Invoices</span>
          {typeof invoiceCount === "number" && <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm tabular-nums">{invoiceCount}</span>}
        </Link>
      </div>
    </div>
  );
}

function EditButton({ onClick, label = "Edit Profile" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] hover:border-[#BFCBFF] transition-all">
      <Icon name="edit" size={18} />
      <span>{label}</span>
    </button>
  );
}

/* ── Loading / error states live in SupplierProfileStates ─────────────── */

/* ── Canonical Overview Tab (55a771d5) ─────────────────────────────────── */
export function SupplierOverviewLayout({ model, invoiceCount, openInvoicesCount }: { model: SupplierProfileModel; invoiceCount: number; openInvoicesCount?: number }) {
  const { statement, vendor } = model;
  const recent = statement.recent_invoices ?? [];
  const overdue = recent.filter((inv) => isOverdue(inv) && !isPaid(inv));
  const exceptions = recent.filter((inv) => String(inv.status || "").includes("exception")).length;
  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Link className="hover:text-[#0040DB] transition-colors" href="/dashboard/vendors">Suppliers</Link>
          <Icon name="chevron_right" size={16} />
          <span className="text-[#151A32] font-medium">{model.vendorName}</span>
        </nav>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#DDE1FF] flex items-center justify-center text-[#0040DB] shrink-0 border border-[#DCE3F7]">
              <Icon name={model.category.toLowerCase().includes("logistic") || model.category.toLowerCase().includes("freight") ? "local_shipping" : model.category.toLowerCase().includes("soft") ? "memory" : "factory"} size={24} />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
                <StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "check_circle" : "block"}>{model.isActive ? "Active" : "Inactive"}</StatusPill>
                {model.hasPreferred && <StatusPill tone="primary" icon="star">Preferred</StatusPill>}
              </div>
              <p className="sp-body-md text-[#5D6886] tabular-nums">Supplier Code: {model.code}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <EditButton onClick={model.onEdit} label="Edit Profile" />
            <button type="button" aria-label="More supplier actions" onClick={model.onOpenMenu} className="w-11 h-11 inline-flex items-center justify-center rounded-lg bg-white border border-[#DCE3F7] text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32]"><Icon name="more_vert" size={20} /></button>
          </div>
        </div>
      </div>

      <TabBar tab="overview" tabHref={model.tabHref} invoiceCount={invoiceCount} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="flex items-center gap-2.5">
              <Icon name="badge" size={20} className="text-[#0040DB]" />
              <h2 className="sp-title-md text-[#151A32]">Supplier Identity</h2>
            </div>
            <span className="sp-label-sm text-[#5D6886] uppercase">Master Record</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            <Field label="Legal Name" value={vendor?.name || model.vendorName} />
            <Field label="Supplier Code" value={model.code} financial />
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Status</span>
              <div><StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "check_circle" : "block"}>{model.isActive ? "Active" : "Inactive"}</StatusPill></div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Supplier Tier</span>
              <div>{model.hasPreferred ? <StatusPill tone="primary" icon="star">Preferred</StatusPill> : <span className="sp-body-md text-[#5D6886]">Standard</span>}</div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="flex items-center gap-2.5">
              <Icon name="tune" size={20} className="text-[#0040DB]" />
              <h2 className="sp-title-md text-[#151A32]">Reference Information</h2>
            </div>
            <span className="sp-label-sm text-[#5D6886] uppercase">Defaults</span>
          </div>
          <div className="flex flex-col gap-4">
            <Row label="Default Currency" value={model.currency ?? "Not returned"} financial />
            <Row label="Payment Terms" value={model.terms} />
            <Row label="Created Date" value={fmtDate(vendor?.created_at)} last />
          </div>
        </section>

        <section className="lg:col-span-12 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="flex items-center gap-2.5">
              <Icon name="contact_mail" size={20} className="text-[#0040DB]" />
              <h2 className="sp-title-md text-[#151A32]">Contact Details</h2>
            </div>
            <span className="sp-label-sm text-[#5D6886] uppercase">Billing &amp; Location</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Primary Contact</span>
              <span className="sp-body-md font-medium text-[#151A32]">{model.primaryContact || "Not provided"}</span>
              {model.contactTitle && <span className="sp-body-sm text-[#5D6886]">{model.contactTitle}</span>}
            </div>
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Billing Email</span>
              {vendor?.email ? <a className="sp-body-md font-medium text-[#0040DB] hover:underline break-all" href={`mailto:${vendor.email}`}>{vendor.email}</a> : <span className="sp-body-md text-[#5D6886]">Not provided</span>}
            </div>
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Phone</span>
              <span className="sp-body-md font-medium text-[#151A32] tabular-nums">{vendor?.phone || "Not provided"}</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="sp-label-sm text-[#5D6886] uppercase">Registered Address</span>
              {model.addressLines.length ? (
                <span className="sp-body-md text-[#151A32] leading-relaxed">{model.addressLines.map((line, i) => <span key={i}>{line}{i < model.addressLines.length - 1 && <br />}</span>)}</span>
              ) : <span className="sp-body-md text-[#5D6886]">Not provided</span>}
            </div>
          </div>
        </section>
      </div>

      {(overdue.length > 0 || exceptions > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-white border border-[#DCE3F7]"><span className="sp-label-sm text-[#5D6886] uppercase">Open invoices</span><div className="sp-financial-lg text-[#151A32] tabular-nums mt-1">{openInvoicesCount ?? statement.open_invoices}</div></div>
          <div className="p-4 rounded-xl bg-white border border-[#DCE3F7]"><span className="sp-label-sm text-[#5D6886] uppercase">Open balance</span><div className="sp-financial-lg text-[#151A32] tabular-nums mt-1">{moneyIn(statement.total_balance, model.currency)}</div></div>
        </div>
      )}
      <CreditsSection model={model} />
    </div>
  );
}

function Field({ label, value, financial }: { label: string; value: React.ReactNode; financial?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="sp-label-sm text-[#5D6886] uppercase">{label}</span>
      <span className={`${financial ? "sp-financial-md" : "sp-body-md font-medium"} text-[#151A32] tabular-nums`}>{value || "—"}</span>
    </div>
  );
}

function Row({ label, value, financial, last }: { label: string; value: React.ReactNode; financial?: boolean; last?: boolean }) {
  return (
    <div className={`flex items-center justify-between py-1 ${last ? "" : "border-b border-[#DCE3F7]/60"}`}>
      <span className="sp-label-md text-[#5D6886]">{label}</span>
      <span className={`${financial ? "sp-financial-md" : "sp-body-md font-medium"} text-[#151A32] tabular-nums`}>{value || "—"}</span>
    </div>
  );
}

function isPaid(inv: APInvoiceRow) {
  const s = String(inv.status || inv.ap_status || "").toLowerCase();
  return ["paid", "reconciled", "posted"].includes(s);
}
function isOverdue(inv: APInvoiceRow) {
  if (isPaid(inv)) return false;
  if (String(inv.status || "").toLowerCase().includes("overdue")) return true;
  if (!inv.due_date) return false;
  const due = new Date(inv.due_date);
  if (Number.isNaN(due.getTime())) return false;
  return due.getTime() < Date.now() && !["void", "rejected", "cancelled"].includes(String(inv.status || "").toLowerCase());
}
function invoiceCategory(inv: APInvoiceRow): "All" | "Open" | "Overdue" | "Match Exception" | "Paid" {
  const s = String(inv.status || inv.ap_status || "").toLowerCase();
  if (isPaid(inv)) return "Paid";
  if (isOverdue(inv)) return "Overdue";
  if (s.includes("exception") || s.includes("mismatch")) return "Match Exception";
  return "Open";
}
function invoiceTone(inv: APInvoiceRow): "success" | "warning" | "danger" | "primary" | "neutral" {
  const cat = invoiceCategory(inv);
  if (cat === "Paid") return "success";
  if (cat === "Overdue") return "danger";
  if (cat === "Match Exception") return "warning";
  return "primary";
}
function invoiceIcon(inv: APInvoiceRow) {
  const cat = invoiceCategory(inv);
  if (cat === "Paid") return "check_circle";
  if (cat === "Overdue") return "error";
  if (cat === "Match Exception") return "warning";
  return "schedule";
}

/* ── Incomplete Supplier Details (c3c89fd9) ───────────────────────────── */
export function SupplierIncompleteLayout({ model, invoiceCount }: { model: SupplierProfileModel; invoiceCount: number }) {
  const { statement, vendor } = model;
  const readiness = Math.max(0, 60 - model.missingRequired.length * 10);
  return (
    <div className="max-w-7xl mx-auto flex flex-col gap-6">
      <div className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
        <Link className="hover:text-[#0040DB] transition-colors flex items-center gap-1" href="/dashboard/vendors"><Icon name="arrow_back" size={16} /><span>Suppliers</span></Link>
        <span>/</span>
        <span className="text-[#151A32] font-medium">{model.code}</span>
      </div>
      <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-4">
          <div className="w-14 h-14 rounded-xl bg-[#F3F2FF] border border-[#DCE3F7] flex items-center justify-center text-[#0040DB] shrink-0">
            <Icon name="local_shipping" size={28} />
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm tabular-nums">{model.code}</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFF8E8] text-[#8A5A00] sp-label-sm uppercase"><Icon name="warning" size={14} /><span>Incomplete Profile</span></span>
            </div>
            <p className="sp-body-md text-[#5D6886]">{model.category} • Added {fmtDate(vendor?.created_at)} • {model.terms}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button type="button" onClick={model.onEdit} className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[#315CF6] hover:bg-[#294BDC] text-white sp-label-md font-medium inline-flex items-center gap-2">
            <Icon name="edit" size={18} /><span>Edit Supplier</span>
          </button>
          <button type="button" aria-label="More supplier actions" onClick={model.onOpenMenu} className="w-11 h-11 inline-flex items-center justify-center rounded-lg bg-white border border-[#DCE3F7] text-[#5D6886] hover:bg-[#F3F2FF]"><Icon name="more_vert" size={20} /></button>
        </div>
      </section>

      <div className="flex items-start sm:items-center justify-between gap-4 px-5 py-4 rounded-xl bg-[#FFF8E8] border border-[#8A5A00]/20 text-[#8A5A00]" role="alert">
        <div className="flex items-start sm:items-center gap-3">
          <Icon name="warning" size={20} className="shrink-0 mt-0.5 sm:mt-0" />
          <p className="sp-body-md font-medium">Some supplier details are incomplete. Add missing {model.missingRequired.join(" and ")} to support AP matching.</p>
        </div>
        <button type="button" onClick={model.onEdit} className="sp-label-md font-semibold underline underline-offset-2 hover:opacity-80 shrink-0 min-h-[44px] px-2 flex items-center">Complete Details</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 flex flex-col gap-6">
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <SectionHead icon="business" title="Company & Tax Details" badge={`${model.missingRequired.length} Missing Field${model.missingRequired.length === 1 ? "" : "s"}`} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
              <Field label="Legal Business Name" value={vendor?.name || model.vendorName} />
              <Field label="Supplier ID" value={model.code} />
              <div className="flex flex-col gap-1">
                <span className="sp-label-sm text-[#5D6886] uppercase">Tax ID / EIN</span>
                {vendor?.tax_id ? <span className="sp-body-md font-medium text-[#151A32]">{vendor.tax_id}</span> : <span className="inline-flex items-center gap-1.5 text-[#8A5A00] bg-[#FFF8E8]/70 border border-[#8A5A00]/20 px-2.5 py-1 rounded-lg w-fit sp-body-md"><Icon name="error_outline" size={16} /><span className="font-medium">Not provided</span></span>}
              </div>
              <Field label="Supplier Category" value={vendor?.category || vendor?.industry || "Not provided"} />
              <Field label="ERP Sync Status" value={model.erp ? `Synced with ${model.erp}` : "Not synced"} />
              <Field label="Default Currency" value={model.currency ? `${model.currency} (${currencySymbol(model.currency)})` : "Not returned"} />
            </div>
          </section>
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <SectionHead icon="mail" title="Contact & Billing Address" badge={!vendor?.email ? "1 Missing Field" : undefined} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
              <Field label="Primary Contact" value={model.primaryContact || "Not provided"} />
              <Field label="Phone Number" value={vendor?.phone || "Not provided"} />
              <Field label="Billing Email" value={vendor?.email || "Not provided"} />
              <Field label="Remittance Method" value={model.remittance || "Not provided"} />
              <div className="sm:col-span-2 flex flex-col gap-1">
                <span className="sp-label-sm text-[#5D6886] uppercase">Billing Address</span>
                {model.address ? <span className="sp-body-md font-medium text-[#151A32]">{model.address}</span> : <span className="inline-flex items-center gap-1.5 text-[#8A5A00] bg-[#FFF8E8]/70 border border-[#8A5A00]/20 px-2.5 py-1 rounded-lg w-fit sp-body-md"><Icon name="location_off" size={16} /><span className="font-medium">Not provided</span></span>}
              </div>
            </div>
          </section>
        </div>
        <div className="lg:col-span-4 flex flex-col gap-6">
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="sp-title-md text-[#151A32]">AP Matching Readiness</h2>
              <span className="sp-title-sm text-[#8A5A00] tabular-nums">{readiness}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#F7F9FF] overflow-hidden border border-[#DCE3F7]">
              <div className="h-full bg-[#8A5A00] rounded-full" style={{ width: `${readiness}%` }} />
            </div>
            <p className="sp-body-sm text-[#5D6886]">Automated 3-way PO matching is partially restricted until required tax and billing fields are completed.</p>
            <ul className="flex flex-col gap-2.5 pt-2 border-t border-[#DCE3F7]">
              <ReadinessItem ok label="Legal Name & ID" />
              <ReadinessItem ok={!!vendor?.email} label="Billing Email" />
              <ReadinessItem ok={!!vendor?.tax_id} label="Tax ID / EIN" />
              <ReadinessItem ok={!!model.address} label="Billing Address" />
            </ul>
          </section>
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-4">
            <h2 className="sp-title-md text-[#151A32]">YTD Spend Summary</h2>
            <Row label="Total Invoiced (YTD)" value={moneyIn(statement.total_purchases, model.currency)} financial />
            <Row label="Open Invoices" value={`${statement.open_invoices} (${moneyIn(statement.total_balance, model.currency)})`} />
            <Row label="Payment Terms" value={model.terms} last />
            <div className="pt-2 border-t border-[#DCE3F7] sp-body-sm text-[#5D6886]">
              {invoiceCount} related invoice{invoiceCount === 1 ? "" : "s"} recorded.
            </div>
            {/* Entry point to the canonical reconciliation read model. It is a
                navigation link only: nothing on the statement summary is recomputed here. */}
            <Link
              href={`/dashboard/ap/reconciliation/suppliers/${encodeURIComponent(model.vendorId)}`}
              className="min-h-[44px] inline-flex items-center gap-2 px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-label-md hover:border-[#315CF6]"
            >
              <Icon name="balance" size={16} />
              <span>Supplier reconciliation</span>
            </Link>
          </section>
        </div>
      </div>
      <CreditsSection model={model} />
    </div>
  );
}

function SectionHead({ icon, title, badge }: { icon: string; title: string; badge?: string }) {
  return (
    <div className="flex items-center justify-between pb-4 mb-5 border-b border-[#DCE3F7]">
      <div className="flex items-center gap-2.5">
        <Icon name={icon} size={20} className="text-[#0040DB]" />
        <h2 className="sp-title-md text-[#151A32]">{title}</h2>
      </div>
      {badge && <span className="sp-label-sm text-[#8A5A00] bg-[#FFF8E8] px-2.5 py-1 rounded-full">{badge}</span>}
    </div>
  );
}

function ReadinessItem({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center justify-between sp-body-sm">
      <span className="flex items-center gap-2 text-[#151A32]">
        <Icon name={ok ? "check_circle" : "warning"} size={16} className={ok ? "text-[#0F6B4A]" : "text-[#8A5A00]"} />
        {label}
      </span>
      <span className={`font-medium ${ok ? "text-[#0F6B4A]" : "text-[#8A5A00]"}`}>{ok ? "Verified" : "Not provided"}</span>
    </li>
  );
}

/* ── Optional Information Unavailable (ae3e1cab) ──────────────────────── */
export function SupplierOptionalLayout({ model, invoiceCount }: { model: SupplierProfileModel; invoiceCount: number }) {
  const { statement, vendor } = model;
  const recent = statement.recent_invoices ?? [];
  return (
    <div className="max-w-7xl mx-auto flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Link className="hover:text-[#0040DB]" href="/dashboard/vendors">Suppliers</Link>
          <Icon name="chevron_right" size={16} />
          <span className="text-[#151A32] font-medium">{model.vendorName} ({model.code})</span>
        </nav>
        <div className="flex items-center gap-3">
          <button type="button" onClick={model.onEdit} className="inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF]"><Icon name="edit" size={18} /><span>Edit Supplier</span></button>
          <Link href="/dashboard/upload" className="inline-flex items-center gap-2 h-11 px-4 rounded-lg bg-[#315CF6] text-white sp-label-md font-medium hover:bg-[#0040DB]"><Icon name="add" size={18} /><span>Create Invoice</span></Link>
          <button type="button" aria-label="More supplier actions" onClick={model.onOpenMenu} className="w-11 h-11 inline-flex items-center justify-center rounded-lg bg-white border border-[#DCE3F7] text-[#5D6886] hover:bg-[#F3F2FF]"><Icon name="more_vert" size={20} /></button>
        </div>
      </div>
      <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(16,21,45,0.06)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-[#DDE1FF] text-[#0040DB] sp-headline-sm shrink-0">{model.initials}</div>
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
                <StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "check_circle" : "block"}>{model.isActive ? "Active" : "Inactive"}</StatusPill>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sp-body-md text-[#5D6886]">
                <span className="tabular-nums font-medium text-[#151A32]">{model.code}</span><span>•</span>
                <span>{model.category}</span><span>•</span>
                <span>{model.terms}</span>
                {vendor?.tax_id && <><span>•</span><span>Tax ID: {vendor.tax_id}</span></>}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-6 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[#DCE3F7] lg:pl-6">
            <div className="flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">YTD Spend</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{moneyIn(statement.total_purchases, model.currency)}</span></div>
            <div className="flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">Open Payables</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{moneyIn(statement.total_balance, model.currency)}</span></div>
            <div className="flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">Active POs</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{vendor?.po_count ?? "—"}</span></div>
          </div>
        </div>
      </section>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="flex items-center gap-2.5"><Icon name="badge" size={20} className="text-[#0040DB]" /><h2 className="sp-title-md text-[#151A32]">Core Identity &amp; Remittance</h2></div>
            <span className="sp-label-sm text-[#0F6B4A] bg-[#EFFAF4] px-2.5 py-1 rounded-full uppercase">{vendor?.is_verified ? "Verified" : "On File"}</span>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            <Field label="Legal Entity Name" value={vendor?.name || model.vendorName} />
            <Field label="Supplier ID" value={model.code} />
            <div className="flex flex-col gap-1"><dt className="sp-label-sm text-[#5D6886] uppercase">Primary Contact</dt><dd className="sp-body-md font-medium text-[#151A32]">{model.primaryContact || "Not provided"}</dd>{vendor?.email && <dd className="sp-body-sm text-[#5D6886]">{vendor.email}</dd>}</div>
            <div className="flex flex-col gap-1"><dt className="sp-label-sm text-[#5D6886] uppercase">Payment Method</dt><dd className="sp-body-md font-medium text-[#151A32]">{model.remittance || "Not provided"}</dd>{vendor?.bank_name && <dd className="sp-body-sm text-[#5D6886] tabular-nums">{vendor.bank_name}{vendor.bank_country ? ` · ${vendor.bank_country}` : ""}</dd>}</div>
            <div className="flex flex-col gap-1 sm:col-span-2"><dt className="sp-label-sm text-[#5D6886] uppercase">Remittance Address</dt><dd className="sp-body-md text-[#151A32]">{model.address || "Unavailable"}</dd></div>
          </dl>
        </section>
        <section className="lg:col-span-5 bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
            <div className="flex items-center gap-2.5"><Icon name="info" size={20} className="text-[#5D6886]" /><h2 className="sp-title-md text-[#151A32]">Optional Reference Information</h2></div>
          </div>
          <dl className="flex flex-col gap-5">
            <OptionalRow label="Secondary Contact" value={model.secondaryContact} />
            <OptionalRow label="Notes" value={vendor?.notes || null} />
            <OptionalRow label="External ERP Reference" value={model.erp || null} last />
          </dl>
        </section>
      </div>
      <RecentInvoicesTable model={model} invoices={recent} invoiceCount={invoiceCount} title="Recent Invoices" />
      <CreditsSection model={model} />
    </div>
  );
}

function OptionalRow({ label, value, last }: { label: string; value: string | null | undefined; last?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 ${last ? "" : "pb-4 border-b border-[#DCE3F7]"}`}>
      <dt className="sp-label-sm text-[#5D6886] uppercase">{label}</dt>
      <dd className="sp-body-md text-[#5D6886]">{value || "Unavailable"}</dd>
    </div>
  );
}

/* ── Populated (06b7ea03) ─────────────────────────────────────────────── */
export function SupplierPopulatedLayout({ model, invoiceCount }: { model: SupplierProfileModel; invoiceCount: number }) {
  const { statement, vendor } = model;
  const recent = statement.recent_invoices ?? [];
  const openBalance = statement.total_balance;
  const overdue = recent.filter((inv) => isOverdue(inv) && !isPaid(inv));
  // Only readable invoice amounts are totalled; an unreadable one is named, never counted as 0.
  const overdueAmounts = overdue.map((inv) => readableAmount(inv.amount)).filter((value): value is number => value !== null);
  const overdueAmount = overdueAmounts.reduce((sum, value) => sum + value, 0);
  const overdueUnpriced = overdue.length - overdueAmounts.length;
  return (
    <div className="max-w-7xl mx-auto flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-md text-[#5D6886]">
          <Link className="hover:text-[#0040DB]" href="/dashboard/vendors">Suppliers</Link>
          <span>/</span>
          <span className="text-[#151A32] font-medium">{model.vendorName}</span>
        </nav>
        {vendor?.is_verified && <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3F2FF] border border-[#DCE3F7] sp-label-sm text-[#5D6886]"><Icon name="info" size={14} /><span>Verified supplier record</span></span>}
      </div>
      <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-xl bg-[#DDE1FF] text-[#0040DB] flex items-center justify-center shrink-0"><Icon name="business" size={28} /></div>
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
              <StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "check_circle" : "block"}>{model.isActive ? "Active" : "Inactive"}</StatusPill>
            </div>
            <div className="flex items-center gap-3 sp-body-md text-[#5D6886]"><span>Supplier ID: <strong className="text-[#151A32] font-medium">{model.code}</strong></span></div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <EditButton onClick={model.onEdit} label="Edit Supplier" />
        </div>
      </section>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 flex flex-col gap-6">
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-6">
            <div className="flex items-center justify-between border-b border-[#DCE3F7] pb-4">
              <h2 className="sp-title-md text-[#151A32]">Overview</h2>
              <span className="sp-body-sm text-[#5D6886]">{vendor?.provider ? `${titleCase(vendor.provider)} supplier record` : "Supplier master record"}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
              <Field label="Tax ID" value={vendor?.tax_id || "Not provided"} />
              <Field label="Payment Terms" value={model.terms} />
              <Field label="Category" value={model.category} />
            </div>
            <div className="pt-4 border-t border-[#DCE3F7] flex flex-col gap-4">
              <h3 className="sp-title-sm text-[#151A32]">Contact Information</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                <div className="flex items-start gap-2.5"><Icon name="mail" size={18} className="text-[#5D6886] mt-0.5" /><div className="flex flex-col gap-0.5 min-w-0"><span className="sp-label-sm text-[#5D6886] uppercase">Billing Email</span>{vendor?.email ? <a className="sp-body-md text-[#0040DB] hover:underline truncate" href={`mailto:${vendor.email}`}>{vendor.email}</a> : <span className="sp-body-md text-[#5D6886]">Not provided</span>}</div></div>
                <div className="flex items-start gap-2.5"><Icon name="call" size={18} className="text-[#5D6886] mt-0.5" /><div className="flex flex-col gap-0.5"><span className="sp-label-sm text-[#5D6886] uppercase">Phone</span><span className="sp-body-md text-[#151A32] tabular-nums">{vendor?.phone || "Not provided"}</span></div></div>
                <div className="flex items-start gap-2.5"><Icon name="location_on" size={18} className="text-[#5D6886] mt-0.5" /><div className="flex flex-col gap-0.5"><span className="sp-label-sm text-[#5D6886] uppercase">Location</span><span className="sp-body-md text-[#151A32]">{[vendor?.city, vendor?.state, vendor?.country].filter(Boolean).join(", ") || "Not provided"}</span></div></div>
              </div>
            </div>
          </section>
          <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.05)] overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE3F7] flex items-center justify-between">
              <h2 className="sp-title-md text-[#151A32]">Related Invoice History</h2>
              <span className="sp-body-sm text-[#5D6886]">{recent.length} recent invoices</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7]">
                  <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Invoice #</th>
                  <th className="px-6 sp-label-sm text-[#5D6886] uppercase text-right">Amount</th>
                  <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Status</th>
                  <th className="px-6 sp-label-sm text-[#5D6886] uppercase text-right">Action</th>
                </tr></thead>
                <tbody className="divide-y divide-[#DCE3F7]">
                  {recent.slice(0, 5).map((inv) => (
                    <tr key={inv.document_id || inv.id} className="h-12 hover:bg-[#F7F9FF] transition-colors">
                      <td className="px-6 sp-body-md font-medium text-[#151A32]">{inv.invoice_number || inv.document_id?.slice(0, 8)}</td>
                      <td className="px-6 sp-financial-md text-[#151A32] text-right tabular-nums">{moneyIn(inv.amount, currencyOrNull(inv.currency, model.currency))}</td>
                      <td className="px-6"><StatusPill tone={invoiceTone(inv)} icon={invoiceIcon(inv)}>{invoiceCategory(inv)}</StatusPill></td>
                      <td className="px-6 text-right"><Link href={`/dashboard/document/${encodeURIComponent(inv.document_id)}/ap-processing?returnTo=${encodeURIComponent(model.vendorPath)}`} className="inline-flex items-center gap-1 min-h-[44px] px-2 sp-title-sm text-[#0040DB] hover:underline"><span>Open Invoice</span><Icon name="arrow_forward" size={16} /></Link></td>
                    </tr>
                  ))}
                  {!recent.length && <tr><td colSpan={4} className="px-6 py-8 text-center sp-body-sm text-[#5D6886]">No invoice history is linked to this supplier yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <CreditsSection model={model} />
        </div>
        <aside className="lg:col-span-4 flex flex-col gap-6">
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-5">
            <h2 className="sp-title-md text-[#151A32]">AP Summary</h2>
            <div className="flex flex-col gap-4">
              <div className="p-4 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7] flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">Open Balance</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{moneyIn(openBalance, model.currency)}</span></div>
              <div className="p-4 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7] flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">YTD Spend</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{moneyIn(statement.total_purchases, model.currency)}</span></div>
              <div className="p-4 rounded-lg bg-[#F7F9FF] border border-[#DCE3F7] flex flex-col gap-1"><span className="sp-label-sm text-[#5D6886] uppercase">Overdue Invoices</span><span className="sp-financial-lg text-[#151A32] tabular-nums">{overdue.length} ({moneyIn(overdueAmount, model.currency)}){overdueUnpriced ? ` · ${overdueUnpriced} without a readable amount` : ""}</span></div>
            </div>
          </section>
          {vendor?.notes && (
            <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-3">
              <h2 className="sp-title-md text-[#151A32]">AP Notes</h2>
              <p className="sp-body-md text-[#5D6886] leading-relaxed">{vendor.notes}</p>
            </section>
          )}
          <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col gap-3">
            <h2 className="sp-title-md text-[#151A32]">Supplier actions</h2>
            <button type="button" onClick={model.onOpenDocuments} className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] inline-flex items-center gap-2"><Icon name="folder_open" size={18} /> Document requests</button>
            <button type="button" onClick={model.onRecordCredit} disabled={!model.canCreateCredit} title={!model.canCreateCredit ? model.manageBlockedReason : undefined} className="min-h-[44px] px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md font-medium hover:bg-[#F3F2FF] inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="add" size={18} /> Record supplier credit</button>
          </section>
        </aside>
      </div>
      {invoiceCount > recent.length && <p className="sp-body-sm text-[#5D6886]">Showing {recent.length} of {invoiceCount} related invoices. Open the Related Invoices tab for the complete list.</p>}
    </div>
  );
}

/* ── Credits section (e2e + legacy credit screens) ────────────────────── */
export function CreditsSection({ model }: { model: SupplierProfileModel }) {
  const credits = model.credits;
  // A credits read that failed is not a supplier with no credits. The section stays
  // on screen and says the ledger could not be read.
  if (model.creditsError) {
    return (
      <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(16,21,45,0.06)] overflow-hidden" aria-label="Supplier credits">
        <div className="px-6 py-4 border-b border-[#DCE3F7]"><h2 className="sp-title-md text-[#151A32]">Supplier Credits</h2></div>
        <p role="alert" className="px-6 py-4 sp-body-md text-[#B4232F]">The supplier credits for this workspace could not be read, so no credit balance is shown. This is not a confirmation that the supplier has no credits — {model.creditsError}</p>
      </section>
    );
  }
  if (model.creditsLoading && !credits.length) {
    return (
      <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(16,21,45,0.06)] overflow-hidden" aria-label="Supplier credits">
        <div className="px-6 py-4 border-b border-[#DCE3F7]"><h2 className="sp-title-md text-[#151A32]">Supplier Credits</h2></div>
        <p role="status" className="px-6 py-4 sp-body-md text-[#5D6886]">Loading supplier credits…</p>
      </section>
    );
  }
  if (!credits.length) {
    // An empty ledger is stated, never rendered as a silent blank or as a zero
    // balance: the read returned no credit memos, which is a different fact.
    return (
      <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(16,21,45,0.06)] overflow-hidden" aria-label="Supplier credits">
        <div className="px-6 py-4 border-b border-[#DCE3F7]"><h2 className="sp-title-md text-[#151A32]">Supplier Credits</h2></div>
        <p role="status" className="px-6 py-4 sp-body-md text-[#5D6886]">
          No credit memos have been returned for this supplier. That is the ledger read answering — it is not a
          statement that the balance is zero.
        </p>
      </section>
    );
  }
  const openCredits = credits.filter((c) => ["open", "partially_applied"].includes(c.status));
  const openRemaining = summariseAmounts(openCredits, (c) => c.remaining_amount, (c) => c.currency);
  return (
    <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(16,21,45,0.06)] overflow-hidden" aria-label="Supplier credits">
      <div className="px-6 py-4 flex items-center justify-between border-b border-[#DCE3F7]">
        <div className="flex items-center gap-3">
          <h2 className="sp-title-md text-[#151A32]">Supplier Credits</h2>
          <span className="sp-body-sm text-[#5D6886]">Showing {credits.length} credit memo{credits.length === 1 ? "" : "s"}</span>
        </div>
        <button type="button" onClick={model.onRecordCredit} disabled={!model.canCreateCredit} title={!model.canCreateCredit ? model.manageBlockedReason : undefined} className="min-h-[44px] px-3 rounded-lg border border-[#DCE3F7] sp-label-md text-[#151A32] hover:bg-[#F7F9FF] inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="add" size={18} /> Record Credit</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7] sp-label-sm text-[#5D6886] uppercase">
              <th className="px-6 font-semibold">Credit ID</th>
              <th className="px-6 font-semibold">Issue Date</th>
              <th className="px-6 font-semibold">Reason / Reference</th>
              <th className="px-6 font-semibold">Status</th>
              <th className="px-6 font-semibold text-right">Original Amount</th>
              <th className="px-6 font-semibold text-right">Available Balance</th>
              <th className="px-6 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE3F7] sp-body-md">
            {credits.map((credit) => {
              // Unreadable amounts stay null: never displayed as 0 and never treated as a real
              // zero balance (an apply against an unreadable balance is refused upstream).
              const remaining = readableAmount(credit.remaining_amount);
              const original = readableAmount(credit.amount);
              const creditCurrency = currencyOrNull(credit.currency);
              const active =
                ["open", "partially_applied"].includes(credit.status) &&
                remaining !== null &&
                remaining > 0 &&
                creditCurrency !== null;
              return (
                <tr key={credit.id} className="h-12 hover:bg-[#F7F9FF]">
                  <td className="px-6 font-medium text-[#0040DB] tabular-nums">{credit.credit_number || `CRD-${credit.id.slice(0, 8)}`}</td>
                  <td className="px-6 text-[#5D6886] tabular-nums">{fmtDate(credit.issued_at)}</td>
                  <td className="px-6 text-[#151A32]">{credit.reason || credit.notes || "—"}</td>
                  <td className="px-6"><StatusPill tone={credit.status === "open" || credit.status === "partially_applied" ? "success" : credit.status === "cancelled" ? "danger" : "neutral"}>{titleCase(credit.status)}</StatusPill></td>
                  <td className="px-6 text-right sp-financial-md text-[#151A32] tabular-nums">{moneyIn(original, credit.currency)}</td>
                  <td className="px-6 text-right sp-financial-md text-[#151A32] tabular-nums">{moneyIn(remaining, credit.currency)}</td>
                  <td className="px-6 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      {active && (
                        <>
                          <button type="button" aria-label="Apply to bill" onClick={() => model.onApplyCredit(credit)} disabled={!model.canManage} title={!model.canManage ? "Requires finance manage permission" : undefined} className="min-h-[44px] px-3 rounded-lg text-[#0040DB] font-medium sp-label-md hover:bg-[#DDE1FF]/40 disabled:opacity-50 disabled:cursor-not-allowed">Apply Credit</button>
                          {remaining !== null && original !== null && remaining === original && <button type="button" onClick={() => model.onCancelCredit(credit)} disabled={!model.canManage} title={!model.canManage ? "Requires finance manage permission" : undefined} className="min-h-[44px] px-3 rounded-lg text-[#B4232F] font-medium sp-label-md hover:bg-[#FDF1F2] disabled:opacity-50 disabled:cursor-not-allowed">Cancel</button>}
                        </>
                      )}
                      <button type="button" aria-label={`View credit history ${credit.credit_number || credit.id}`} onClick={() => model.onOpenCreditsEvents(credit)} className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32]"><Icon name="history" size={20} /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {openCredits.length > 0 && (
        <div className="px-6 py-3 bg-[#F7F9FF] border-t border-[#DCE3F7] sp-body-sm text-[#5D6886]">
          {openCredits.length} active credit memo{openCredits.length === 1 ? "" : "s"} · available {formatAmountSummary(openRemaining, (total, currency) => moneyIn(total, currency), { unknownLabel: "amount not returned" })}
          {openRemaining.mixedCurrencies ? " · each currency is shown separately and is never added together" : ""}
          {openRemaining.unpriced ? ` · ${openRemaining.unpriced} credit memo${openRemaining.unpriced === 1 ? "" : "s"} without a returned balance` : ""}
          {openRemaining.unknownCurrency ? ` · ${openRemaining.unknownCurrency} without a currency` : ""}
        </div>
      )}
    </section>
  );
}

/* ── Related Invoice History (4eb9a115) ───────────────────────────────── */
export function SupplierHistoryLayout({ model, invoices, loading, error, onRetry }: { model: SupplierProfileModel; invoices: APInvoiceRow[]; loading?: boolean; error?: string | null; onRetry?: () => void }) {
  const { statement } = model;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const filtered = useMemo(() => invoices.filter((inv) => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || `${inv.invoice_number || ""} ${inv.vendor_name || ""} ${inv.document_id || ""}`.toLowerCase().includes(q);
    const matchesStatus = status === "All" || invoiceCategory(inv) === status;
    return matchesSearch && matchesStatus;
  }), [invoices, search, status]);
  const recent = statement.recent_invoices ?? [];
  const overdue = invoices.filter((i) => invoiceCategory(i) === "Overdue");
  const exceptions = invoices.filter((i) => invoiceCategory(i) === "Match Exception");
  const counts = {
    All: invoices.length,
    Open: invoices.filter((i) => invoiceCategory(i) === "Open").length,
    Overdue: overdue.length,
    "Match Exception": exceptions.length,
    Paid: invoices.filter((i) => invoiceCategory(i) === "Paid").length,
  };
  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
          <Link className="hover:text-[#0040DB]" href="/dashboard/vendors">Suppliers</Link>
          <Icon name="chevron_right" size={16} />
          <span className="text-[#151A32] font-medium">{model.vendorName}</span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#DDE1FF] text-[#0040DB] flex items-center justify-center sp-headline-sm border border-[#DCE3F7]">{model.initials}</div>
            <div className="flex flex-col">
              <div className="flex items-center gap-3">
                <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
                <StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "verified" : "block"}>{model.isActive ? "Active Supplier" : "Inactive Supplier"}</StatusPill>
              </div>
              <p className="sp-body-sm text-[#5D6886] mt-0.5">
                Vendor ID: <span className="tabular-nums font-medium text-[#151A32]">{model.code}</span> • {model.terms} • {model.remittance || "Payment method not provided"}{model.vendor?.tax_id ? ` • Tax ID: ${model.vendor.tax_id}` : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/dashboard/upload" className="h-11 px-4 rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF] inline-flex items-center gap-2"><Icon name="download" size={18} /> Upload Invoice</Link>
            <button type="button" onClick={model.onRecordCredit} disabled={!model.canCreateCredit} title={!model.canCreateCredit ? model.manageBlockedReason : undefined} className="h-11 px-4 rounded-lg bg-[#315CF6] text-white sp-label-md hover:bg-[#0040DB] inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="add" size={18} /> New Invoice</button>
          </div>
        </div>
      </div>

      <section aria-label="Supplier Financial Summary" className="grid grid-cols-4 gap-4">
        <SummaryCard label="Total Spend (YTD)" value={moneyIn(statement.total_purchases, model.currency)} sub={`${invoices.length || recent.length} invoices processed`} />
        <SummaryCard label="Open Balance" value={moneyIn(statement.total_balance, model.currency)} sub={`${statement.open_invoices} open invoices`} />
        <SummaryCard label="Overdue Amount" value={formatAmountSummary(summariseAmounts(overdue, (i) => i.amount, (i) => i.currency), (total, currency) => moneyIn(total, currency), { unknownLabel: "Amount not returned" })} sub={`${overdue.length} invoice${overdue.length === 1 ? "" : "s"} past due`} tone="danger" />
        <SummaryCard label="Match Exceptions" value={String(exceptions.length)} sub="Requires PO/Receipt review" tone="warning" />
      </section>

      <div className="border-b border-[#DCE3F7] flex items-center gap-6">
        <Link className="pb-3 sp-label-md text-[#5D6886] hover:text-[#151A32]" href={model.tabHref("overview")}>Overview</Link>
        <Link aria-current="page" className="pb-3 sp-label-md text-[#0040DB] font-semibold border-b-2 border-[#0040DB] flex items-center gap-2" href={model.tabHref("invoices")}><span>Related Invoices</span><span className="px-2 py-0.5 rounded-full bg-[#DDE1FF] text-[#0040DB] sp-label-sm tabular-nums">{invoices.length}</span></Link>
      </div>

      <div className="bg-white rounded-xl border border-[#DCE3F7] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <label className="relative w-64 block">
            <Icon name="search" size={18} className="text-[#5D6886] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input aria-label="Filter invoices" className="w-full h-11 pl-9 pr-3 bg-white border border-[#BFCBFF] rounded-lg sp-body-md" placeholder="Filter by Invoice #..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <div className="h-6 w-px bg-[#DCE3F7] mx-1" />
          <div aria-label="Status Filter" className="flex items-center gap-1.5" role="group">
            {(["All", "Open", "Overdue", "Match Exception", "Paid"] as const).map((label) => (
              <button key={label} type="button" onClick={() => setStatus(label)} className={`h-11 px-3.5 rounded-lg sp-label-md ${status === label ? "bg-[#DDE1FF] text-[#0040DB] font-semibold" : "text-[#5D6886] hover:bg-[#F3F2FF] hover:text-[#151A32]"}`}>
                {label} ({counts[label]})
              </button>
            ))}
          </div>
        </div>
        <span className="sp-body-sm text-[#5D6886]">Last 12 Months</span>
      </div>
      {model.invoicesNote && (
        <p role="status" className="sp-body-sm text-[#8A5A00] bg-[#FFF8E8] border border-[#8A5A00]/20 rounded-lg px-3 py-2">{model.invoicesNote}</p>
      )}

      <div className="bg-white rounded-xl border border-[#DCE3F7] shadow-[0_1px_2px_rgba(0,0,0,0.05)] overflow-hidden">
        {loading ? (
          <div className="p-8 text-center sp-body-md text-[#5D6886]" role="status">Loading related invoices…</div>
        ) : error ? (
          <div className="p-6" role="alert"><span className="sp-body-md text-[#B4232F]">{error}</span>{onRetry && <button type="button" onClick={onRetry} className="ml-2 underline text-[#0040DB]">Retry</button>}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7]">
                  <th className="w-12 px-2 text-center"><span className="sr-only">Select</span></th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider">Invoice #</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider">Issue Date</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider">Due Date</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider">Status</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider">AP Stage</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider text-right">Amount &amp; Currency</th>
                  <th className="px-4 sp-label-sm text-[#5D6886] uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3F7]">
                {filtered.map((inv) => (
                  <tr key={inv.document_id || inv.id} className="h-12 hover:bg-[#F7F9FF] transition-colors">
                    <td className="px-2 text-center"><input type="checkbox" aria-label={`Select invoice ${inv.invoice_number || inv.document_id}`} className="w-[18px] h-[18px]" /></td>
                    <td className="px-4 sp-body-md font-semibold text-[#151A32] tabular-nums">{inv.invoice_number || inv.document_id?.slice(0, 8)}</td>
                    <td className="px-4 sp-body-md text-[#5D6886] tabular-nums">{inv.issue_date || "—"}</td>
                    <td className={`px-4 sp-body-md tabular-nums ${invoiceCategory(inv) === "Overdue" ? "text-[#B4232F] font-medium" : "text-[#5D6886]"}`}>{inv.due_date || "—"}</td>
                    <td className="px-4"><StatusPill tone={invoiceTone(inv)} icon={invoiceIcon(inv)}>{invoiceCategory(inv)}</StatusPill></td>
                    <td className="px-4 sp-body-md text-[#151A32]">{titleCase(inv.ap_status || inv.status)}</td>
                    <td className="px-4 text-right sp-financial-md text-[#151A32] tabular-nums">{moneyIn(inv.amount, currencyOrNull(inv.currency, model.currency))} {currencyOrNull(inv.currency, model.currency) ?? "currency not returned"}</td>
                    <td className="px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <Link href={`/dashboard/document/${encodeURIComponent(inv.document_id)}/ap-processing?returnTo=${encodeURIComponent(model.vendorPath)}`} className="inline-flex items-center gap-1 h-9 px-3 rounded-lg sp-label-md text-[#0040DB] hover:bg-[#DDE1FF]/50"><span>Open Invoice</span><Icon name="open_in_new" size={16} /></Link>
                      </div>
                    </td>
                  </tr>
                ))}
                {!filtered.length && <tr><td colSpan={8} className="px-6 py-10 text-center sp-body-md text-[#5D6886]">No invoices match the current filters.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-6 py-3 border-t border-[#DCE3F7] bg-[#F7F9FF] flex items-center justify-between sp-body-sm text-[#5D6886]">
          <span>Showing {filtered.length ? 1 : 0}–{filtered.length} of {invoices.length} invoices</span>
          <span>Rows per page: 25 · Page 1</span>
        </div>
      </div>
      <CreditsSection model={model} />
    </div>
  );
}

function SummaryCard({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "danger" | "warning" }) {
  return (
    <div className="bg-white rounded-xl border border-[#DCE3F7] p-4 shadow-[0_1px_2px_rgba(16,21,45,0.06)] flex flex-col gap-1">
      <span className="sp-label-sm text-[#5D6886] uppercase">{label}</span>
      <span className={`sp-financial-lg tabular-nums ${tone === "danger" ? "text-[#B4232F]" : tone === "warning" ? "text-[#8A5A00]" : "text-[#151A32]"}`}>{value}</span>
      <span className={`sp-body-sm ${tone === "danger" ? "text-[#B4232F]" : "text-[#5D6886]"}`}>{sub}</span>
    </div>
  );
}

/* ── No Invoice History (01159baa) ────────────────────────────────────── */
export function SupplierNoInvoicesLayout({ model }: { model: SupplierProfileModel }) {
  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 sp-body-sm text-[#5D6886]">
        <Link className="hover:text-[#0040DB]" href="/dashboard/vendors">Suppliers</Link>
        <Icon name="chevron_right" size={16} />
        <span className="text-[#151A32] font-medium">{model.vendorName}</span>
      </nav>
      <section className="bg-white border border-[#DCE3F7] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#F3F2FF] border border-[#DCE3F7] flex items-center justify-center text-[#0040DB] shrink-0"><Icon name="business" size={24} /></div>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="sp-headline-md text-[#151A32]">{model.vendorName}</h1>
                <StatusPill tone={model.isActive ? "success" : "neutral"} icon={model.isActive ? "check_circle" : "block"}>{model.isActive ? "Active" : "Inactive"}</StatusPill>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sp-body-md text-[#5D6886]">
                <span className="tabular-nums font-medium text-[#151A32]">{model.code}</span><span>•</span>
                <span>{model.terms}</span><span>•</span>
                <span>{model.remittance || "Payment method not provided"}</span>
                {model.vendor?.email && <><span>•</span><span>{model.vendor.email}</span></>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={model.onEdit} className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="edit" size={18} /><span>Edit Supplier</span></button>
            <Link href="/dashboard/upload" className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-lg bg-[#315CF6] text-white sp-label-md hover:bg-[#0040DB]"><Icon name="upload_file" size={18} /><span>Upload Invoice</span></Link>
          </div>
        </div>
        <div aria-label="Supplier Profile Tabs" className="flex items-center gap-6 mt-6 pt-2 border-b border-[#DCE3F7]" role="tablist">
          <Link role="tab" aria-selected={false} href={model.tabHref("overview")} className="pb-3 min-h-[44px] flex items-center sp-label-md text-[#5D6886] hover:text-[#151A32] border-b-2 border-transparent">Overview</Link>
          <Link role="tab" aria-selected href={model.tabHref("invoices")} className="pb-3 min-h-[44px] flex items-center sp-label-md text-[#0040DB] font-semibold border-b-2 border-[#0040DB]">Related Invoices</Link>
        </div>
      </section>
      <section aria-label="Related Invoices" role="tabpanel" className="bg-white border border-[#DCE3F7] rounded-xl p-12 shadow-[0_1px_2px_rgba(0,0,0,0.05)] flex flex-col items-center justify-center text-center min-h-[380px]">
        <div className="w-14 h-14 rounded-xl bg-[#F3F2FF] border border-[#DCE3F7] flex items-center justify-center text-[#0040DB] mb-5"><Icon name="receipt_long" size={28} /></div>
        <h2 className="sp-headline-sm text-[#151A32] mb-2">No invoices recorded for this supplier</h2>
        <p className="sp-body-md text-[#5D6886] max-w-md mb-6">Invoices uploaded or matched to {model.vendorName} will appear here.</p>
        <Link href="/dashboard/upload" className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-lg bg-white border border-[#DCE3F7] text-[#151A32] sp-label-md hover:bg-[#F3F2FF]"><Icon name="upload_file" size={18} /><span>Upload Invoice</span></Link>
      </section>
      <CreditsSection model={model} />
    </div>
  );
}

function RecentInvoicesTable({ model, invoices, invoiceCount, title }: { model: SupplierProfileModel; invoices: APInvoiceRow[]; invoiceCount: number; title: string }) {
  return (
    <section className="bg-white border border-[#DCE3F7] rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.05)] overflow-hidden">
      <div className="flex items-center justify-between px-6 py-4 border-b border-[#DCE3F7]">
        <h2 className="sp-title-md text-[#151A32]">{title}</h2>
        <Link className="sp-label-md text-[#0040DB] hover:underline" href={model.tabHref("invoices")}>View all invoices</Link>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead><tr className="h-10 bg-[#F7F9FF] border-b border-[#DCE3F7]">
            <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Invoice #</th>
            <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Issue Date</th>
            <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Due Date</th>
            <th className="px-6 sp-label-sm text-[#5D6886] uppercase">Status</th>
            <th className="px-6 sp-label-sm text-[#5D6886] uppercase text-right">Amount</th>
          </tr></thead>
          <tbody className="divide-y divide-[#DCE3F7]">
            {invoices.slice(0, 4).map((inv) => (
              <tr key={inv.document_id || inv.id} className="h-12 hover:bg-[#F7F9FF]">
                <td className="px-6 sp-body-md font-medium text-[#0040DB] tabular-nums"><Link href={`/dashboard/document/${encodeURIComponent(inv.document_id)}/ap-processing?returnTo=${encodeURIComponent(model.vendorPath)}`}>{inv.invoice_number || inv.document_id?.slice(0, 8)}</Link></td>
                <td className="px-6 sp-body-md text-[#5D6886] tabular-nums">{fmtDate(inv.issue_date)}</td>
                <td className="px-6 sp-body-md text-[#5D6886] tabular-nums">{fmtDate(inv.due_date)}</td>
                <td className="px-6"><StatusPill tone={statusTone(inv.status) as "success" | "warning" | "danger" | "neutral"}>{titleCase(inv.status)}</StatusPill></td>
                <td className="px-6 text-right sp-financial-md text-[#151A32] tabular-nums">{moneyIn(inv.amount, currencyOrNull(inv.currency, model.currency))}</td>
              </tr>
            ))}
            {!invoices.length && <tr><td colSpan={5} className="px-6 py-8 text-center sp-body-sm text-[#5D6886]">No recent invoices recorded ({invoiceCount} total).</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function currencySymbol(code: string | null) {
  if (!code) return "—";
  try {
    return (0).toLocaleString("en-US", { style: "currency", currency: code }).replace(/[\d.,\s]/g, "") || code;
  } catch {
    return code;
  }
}
