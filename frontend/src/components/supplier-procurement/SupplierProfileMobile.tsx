"use client";

import Link from "next/link";
import type { APInvoiceRow, VendorStatement } from "@/api/ap";
import type { SupplierProfileModel } from "./SupplierProfileSections";
import { formatAmountSummary, summariseAmounts } from "@/lib/supplierLedger";
import { Icon, currencyOrNull, fmtDate, moneyIn, readableAmount, titleCase } from "./ui";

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
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F3F2FF] text-[#5D6886] sp-label-sm border border-[#DCE3F7]">{model.currency ?? "Currency not returned"}</span>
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
              <MobileRow label="Currency" value={model.currency ?? "Currency not returned"} />
              <MobileRow label="Total purchases" value={moneyIn(data.total_purchases, model.currency)} />
              <MobileRow label="Total payments" value={moneyIn(data.total_payments, model.currency)} />
              <MobileRow label="Open balance" value={moneyIn(data.total_balance, model.currency)} />
              <MobileRow label="Open invoices" value={String(data.open_invoices)} />
              <MobileRow label="Average overdue days" value={String(data.avg_overdue_days)} />
            </dl>
          </section>
          <MobileCreditsSection model={model} />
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
                    <span className="sp-title-sm text-[#151A32] tabular-nums">{moneyIn(inv.amount, currencyOrNull(inv.currency, model.currency))}</span>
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

/**
 * Supplier credits on the narrow composition — Package C.
 *
 * The desktop profile has had credits since Batch 2; the mobile profile had none, so a
 * reviewer on a phone could not see a supplier's credit balance, apply a credit or record
 * one. This is the same model and the same dialogs, laid out for 390 px:
 *
 *   - the credits read's own state is shown (loading, unreadable) — a failed read is never
 *     "no credits";
 *   - each credit keeps its own currency, and open balances are totalled per currency only
 *     (never one combined figure);
 *   - apply / cancel are the existing dialogs, permission-gated exactly as on desktop;
 *   - no client-side arithmetic decides what may be applied: the dialog shows the server's
 *     remaining amount and the server validates the allocation.
 */
function MobileCreditsSection({ model }: { model: SupplierProfileModel }) {
  const credits = model.credits;
  if (model.creditsError) {
    return (
      <section className="px-4 py-4 border-t border-[#DCE3F7]" aria-label="Supplier credits">
        <h3 className="sp-label-sm text-[#5D6886] uppercase mb-3">Supplier credits</h3>
        <p role="alert" className="sp-body-sm text-[#B4232F] bg-[#FDF1F2] border border-[#B4232F]/25 rounded-lg px-3 py-2">
          The supplier credits for this workspace could not be read, so no credit balance is shown. This is not a confirmation that the supplier has no credits.
        </p>
      </section>
    );
  }
  if (model.creditsLoading && !credits.length) {
    return (
      <section className="px-4 py-4 border-t border-[#DCE3F7]" aria-label="Supplier credits">
        <h3 className="sp-label-sm text-[#5D6886] uppercase mb-3">Supplier credits</h3>
        <p role="status" className="sp-body-sm text-[#5D6886]">Loading supplier credits…</p>
      </section>
    );
  }
  const open = credits.filter((c) => ["open", "partially_applied"].includes(c.status));
  const openRemaining = summariseAmounts(open, (c) => c.remaining_amount, (c) => c.currency);
  return (
    <section className="px-4 py-4 border-t border-[#DCE3F7]" aria-label="Supplier credits">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="sp-label-sm text-[#5D6886] uppercase">Supplier credits</h3>
        <span className="sp-body-sm text-[#5D6886] tabular-nums">{credits.length} memo{credits.length === 1 ? "" : "s"}</span>
      </div>

      {credits.length === 0 ? (
        <p className="sp-body-sm text-[#5D6886]">No credit memos have been returned for this supplier.</p>
      ) : (
        <ul className="space-y-3">
          {credits.map((credit) => {
            // Unreadable balances stay null (never zero): a credit whose balance or currency
            // cannot be read offers no apply/cancel action rather than a confident zero-balance
            // action. A genuine 0 balance is readable and simply inactive.
            const remaining = readableAmount(credit.remaining_amount);
            const original = readableAmount(credit.amount);
            const creditCurrency = currencyOrNull(credit.currency);
            const active =
              ["open", "partially_applied"].includes(credit.status) &&
              remaining !== null &&
              remaining > 0 &&
              creditCurrency !== null;
            const cancellable = active && original !== null && remaining === original;
            return (
              <li key={credit.id} className="rounded-xl border border-[#DCE3F7] bg-white p-3" data-credit-id={credit.id}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="sp-title-sm text-[#151A32] tabular-nums truncate">{credit.credit_number || `CRD-${credit.id.slice(0, 8)}`}</p>
                    <p className="sp-body-sm text-[#5D6886] truncate">{credit.reason || credit.notes || "No reference returned"}</p>
                  </div>
                  <span className={`shrink-0 inline-flex items-center h-6 px-2 rounded-full sp-label-sm ${
                    credit.status === "open" || credit.status === "partially_applied"
                      ? "bg-[#EFFAF4] text-[#0F6B4A]"
                      : credit.status === "cancelled" ? "bg-[#FDF1F2] text-[#B4232F]" : "bg-[#F3F2FF] text-[#5D6886]"
                  }`}>{titleCase(credit.status)}</span>
                </div>
                <dl className="mt-3 space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <dt className="sp-body-sm text-[#5D6886]">Issued</dt>
                    <dd className="sp-body-sm text-[#151A32] tabular-nums">{fmtDate(credit.issued_at)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="sp-body-sm text-[#5D6886]">Original</dt>
                    <dd className="sp-title-sm text-[#151A32] tabular-nums">{moneyIn(credit.amount, credit.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="sp-body-sm text-[#5D6886]">Available balance</dt>
                    <dd className="sp-title-sm text-[#151A32] tabular-nums">{moneyIn(credit.remaining_amount, credit.currency)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {active && (
                    <button
                      type="button"
                      onClick={() => model.onApplyCredit(credit)}
                      disabled={!model.canManage}
                      title={!model.canManage ? "Requires finance manage permission" : undefined}
                      aria-label={`Apply credit ${credit.credit_number || credit.id} to a bill`}
                      className="min-h-[44px] px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#0040DB] sp-label-md font-medium hover:bg-[#F3F2FF] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Apply credit
                    </button>
                  )}
                  {cancellable && (
                    <button
                      type="button"
                      onClick={() => model.onCancelCredit(credit)}
                      disabled={!model.canManage}
                      title={!model.canManage ? "Requires finance manage permission" : undefined}
                      aria-label={`Cancel credit ${credit.credit_number || credit.id}`}
                      className="min-h-[44px] px-3 rounded-lg border border-[#DCE3F7] bg-white text-[#B4232F] sp-label-md font-medium hover:bg-[#FDF1F2] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => model.onOpenCreditsEvents(credit)}
                    aria-label={`View credit history ${credit.credit_number || credit.id}`}
                    className="min-h-[44px] px-3 rounded-lg text-[#5D6886] sp-label-md font-medium hover:bg-[#F3F2FF] inline-flex items-center gap-1.5"
                  >
                    <Icon name="history" size={18} /> History
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open.length > 0 && (
        <p className="mt-3 sp-body-sm text-[#5D6886]">
          {open.length} active credit memo{open.length === 1 ? "" : "s"} · available{" "}
          {formatAmountSummary(openRemaining, (total, currency) => moneyIn(total, currency), { unknownLabel: "amount not returned" })}
          {openRemaining.mixedCurrencies ? " · each currency is shown separately and is never added together" : ""}
          {openRemaining.unpriced ? ` · ${openRemaining.unpriced} credit memo${openRemaining.unpriced === 1 ? "" : "s"} without a returned balance` : ""}
          {openRemaining.unknownCurrency ? ` · ${openRemaining.unknownCurrency} without a currency` : ""}
        </p>
      )}

      <button
        type="button"
        onClick={model.onRecordCredit}
        disabled={!model.canCreateCredit}
        title={!model.canCreateCredit ? model.manageBlockedReason : undefined}
        className="mt-3 w-full min-h-[44px] rounded-lg bg-[#315CF6] text-white sp-title-sm shadow-sm hover:bg-[#294BDC] inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Icon name="add" size={18} /> Record supplier credit
      </button>
    </section>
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
