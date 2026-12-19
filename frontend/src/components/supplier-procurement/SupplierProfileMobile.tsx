"use client";

import Link from "next/link";
import type { APInvoiceRow, VendorStatement } from "@/api/ap";
import type { SupplierProfileModel } from "./SupplierProfileSections";
import { Icon, fmtDate, money, titleCase } from "./ui";

export function SupplierProfileMobile({ model, data, tab, tabHref, invoices, returnTo }: {
  model: SupplierProfileModel;
  data: VendorStatement;
  tab: "overview" | "invoices";
  tabHref: (tab: string) => string;
  invoices: APInvoiceRow[];
  returnTo: string;
}) {
  const recent = invoices.length ? invoices : data.recent_invoices ?? [];
  return (
    <div className="w-full max-w-[390px] mx-auto min-h-[844px] bg-[#F7F9FF] flex flex-col shadow-sm">
      <header className="bg-white shadow-sm flex justify-between items-center w-full px-2 h-14 sticky top-0 z-30">
        <div className="flex items-center gap-1">
          <Link aria-label="Back to Suppliers" href={returnTo} className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#151A32] hover:bg-[#F3F2FF]">
            <Icon name="arrow_back" size={22} />
          </Link>
          <h1 className="sp-title-md font-bold tracking-tight text-[#151A32]">Supplier</h1>
        </div>
        <div className="pr-2">
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm border border-[#DCE3F7]">{model.currency}</span>
        </div>
      </header>

      <section className="bg-white border-b border-[#DCE3F7] px-4 py-4">
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="sp-headline-sm text-[#151A32] truncate">{model.vendorName}</h2>
              <p className="sp-body-sm text-[#5D6886] mt-0.5">Vendor AP summary · {model.code}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#F3F2FF] text-[#315CF6] sp-label-sm">
              <Icon name="star" size={14} fill />
              {model.hasPreferred ? "Preferred" : model.isActive ? "Active" : "Inactive"}
            </span>
            {model.isBlocked && <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#FDF1F2] text-[#B4232F] sp-label-sm"><Icon name="lock" size={14} />Hold</span>}
          </div>
        </div>
      </section>

      <nav aria-label="Supplier profile sections" className="bg-white border-b border-[#DCE3F7] flex sticky top-14 z-20">
        <Link aria-selected={tab === "overview"} href={tabHref("overview")} className={`flex-1 min-h-[44px] flex items-center justify-center sp-title-sm border-b-2 ${tab === "overview" ? "text-[#315CF6] border-[#315CF6]" : "text-[#5D6886] border-transparent"}`}>Overview</Link>
        <Link aria-selected={tab === "invoices"} href={tabHref("invoices")} className={`flex-1 min-h-[44px] flex items-center justify-center sp-title-sm border-b-2 ${tab === "invoices" ? "text-[#315CF6] border-[#315CF6]" : "text-[#5D6886] border-transparent"}`}>Related invoices</Link>
      </nav>

      {tab === "overview" ? (
        <main className="flex-1 bg-white">
          <section className="px-4 py-4">
            <h3 className="sp-label-sm text-[#5D6886] uppercase mb-3">AP summary</h3>
            <dl className="space-y-3">
              <MobileRow label="Currency" value={model.currency} />
              <MobileRow label="Total purchases" value={money(data.total_purchases, model.currency)} />
              <MobileRow label="Total payments" value={money(data.total_payments, model.currency)} />
              <MobileRow label="Open balance" value={money(data.total_balance, model.currency)} />
              <MobileRow label="Open invoices" value={String(data.open_invoices)} />
              <MobileRow label="Average overdue days" value={String(data.avg_overdue_days)} />
            </dl>
          </section>
          <section className="px-4 py-4 border-t border-[#DCE3F7]">
            <h3 className="sp-label-sm text-[#5D6886] uppercase mb-3">Supplier details</h3>
            <dl className="space-y-3">
              <MobileRow label="Payment terms" value={model.terms} />
              <MobileRow label="Category" value={model.category} />
              <MobileRow label="Billing email" value={model.vendor?.email || "Not provided"} />
              <MobileRow label="Tax ID" value={model.vendor?.tax_id || "Not provided"} />
            </dl>
          </section>
          <section className="px-4 py-4 border-t border-[#DCE3F7] flex flex-col gap-2">
            <button type="button" onClick={model.onEdit} disabled={!model.canManage} title={!model.canManage ? "Requires finance manage permission" : undefined} className="min-h-[44px] rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-title-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="edit" size={18} /> Edit supplier</button>
            <button type="button" onClick={model.onOpenDocuments} className="min-h-[44px] rounded-lg border border-[#DCE3F7] bg-white text-[#151A32] sp-title-sm inline-flex items-center justify-center gap-2"><Icon name="folder_open" size={18} /> Document requests</button>
          </section>
        </main>
      ) : (
        <main className="flex-1 bg-white">
          {recent.length ? (
            <div className="divide-y divide-[#DCE3F7]">
              {recent.map((inv) => (
                <Link key={inv.document_id || inv.id} href={`/dashboard/document/${encodeURIComponent(inv.document_id)}/ap-processing?returnTo=${encodeURIComponent(model.vendorPath)}`} className="block px-4 py-3 hover:bg-[#F7F9FF]">
                  <div className="flex items-center justify-between gap-3">
                    <span className="sp-title-sm text-[#151A32] tabular-nums">{inv.invoice_number || inv.document_id?.slice(0, 8)}</span>
                    <span className="sp-title-sm text-[#151A32] tabular-nums">{money(inv.amount, inv.currency || model.currency)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 mt-1">
                    <span className="sp-body-sm text-[#5D6886]">Due {fmtDate(inv.due_date)}</span>
                    <span className="sp-body-sm text-[#5D6886]">{titleCase(inv.status)}</span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="px-4 py-8 text-center">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#F3F2FF] text-[#5D6886] mb-3"><Icon name="receipt_long" size={22} /></div>
              <p className="sp-title-sm text-[#151A32]">Related invoices</p>
              <p className="sp-body-sm text-[#5D6886] mt-1">Recent invoice rows are supplied by the vendor AP statement.</p>
            </div>
          )}
        </main>
      )}
    </div>
  );
}

function MobileRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between items-baseline gap-4">
      <dt className="sp-body-md text-[#5D6886] shrink-0">{label}</dt>
      <dd className="sp-title-sm text-[#151A32] text-right tabular-nums">{value}</dd>
    </div>
  );
}
