"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { APInvoiceRow, VendorCredit, VendorDetail, VendorStatement } from "@/api/ap";
import { useAPActionAccess, useAPInvoices, useVendorCredits, useVendorDetail, useVendorStatement } from "@/hooks/useAP";
import VendorCreditActionDialog from "@/components/vendors/VendorCreditActionDialog";
import { CreditCreateModal, EditSupplierModal } from "./SupplierModals";
import { CreditEventsDrawer, VendorDocumentRequestsDrawer } from "./VendorDrawers";
import { SupplierProfileDenied, SupplierProfileLoadFailure, SupplierProfileLoading, SupplierProfileNotFound } from "./SupplierProfileStates";
import {
  CreditsSection,
  SupplierHistoryLayout,
  SupplierIncompleteLayout,
  SupplierNoInvoicesLayout,
  SupplierOptionalLayout,
  SupplierOverviewLayout,
  SupplierPopulatedLayout,
  type SupplierProfileModel,
} from "./SupplierProfileSections";
import { SupplierProfileBoard } from "./SupplierProfileBoard";
import { SupplierProfileMobile } from "./SupplierProfileMobile";
import { currencyOrNull } from "./ui";
import { invoiceListCoverage } from "@/lib/supplierLedger";
import { Icon, errorDetail, errorStatus, metaString } from "./ui";

function isVendorDetail(value: unknown): value is VendorDetail {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && "name" in (value as Record<string, unknown>));
}

function shortCode(vendorId: string, metadata?: Record<string, unknown> | null) {
  const fromMeta = metaString(metadata, "supplier_code", "vendor_code", "code");
  if (fromMeta) return fromMeta;
  if (/^SUP-/i.test(vendorId) || /^VND-/i.test(vendorId)) return vendorId;
  return vendorId.length > 12 ? `SUP-${vendorId.slice(0, 6).toUpperCase()}` : vendorId;
}

function initialsFor(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  if (!parts.length) return "SU";
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "SU";
}

export function SupplierProfilePage({ vendorId }: { vendorId: string }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const stateParam = searchParams.get("state") || "";
  const clearStateParam = () => {
    if (!stateParam) return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("state");
    const qs = next.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`);
  };
  const statement = useVendorStatement(vendorId);
  const vendorDetail = useVendorDetail(vendorId);
  const vendor = isVendorDetail(vendorDetail.data) ? vendorDetail.data : undefined;
  const creditsQuery = useVendorCredits(vendorId);
  const invoicesQuery = useAPInvoices({ vendor_id: vendorId, limit: 100, offset: 0 });
  const access = useAPActionAccess();
  // Unknown/loading access fails closed for URL-driven financial dialogs; click handlers remain server-enforced.
  const canManage = access.isLoading || access.isError ? false : access.canManage;

  const [editOpen, setEditOpen] = useState(false);
  const [creditCreateOpen, setCreditCreateOpen] = useState(false);
  const [creditAction, setCreditAction] = useState<{ kind: "apply" | "cancel"; credit: VendorCredit } | null>(null);
  const [eventsCredit, setEventsCredit] = useState<VendorCredit | null>(null);
  const [documentsOpen, setDocumentsOpen] = useState(stateParam === "documents");
  const [menuOpen, setMenuOpen] = useState(false);

  const requestedReturn = searchParams.get("returnTo") ?? "";
  const returnTo = requestedReturn.startsWith("/dashboard/") && !requestedReturn.startsWith("//") ? requestedReturn : "/dashboard/vendors";
  const vendorPath = `${pathname}${searchParams.size ? `?${searchParams.toString()}` : ""}`;
  const rawTab = searchParams.get("tab");
  const tab: "invoices" | "credits" | "overview" = rawTab === "invoices" ? "invoices" : rawTab === "credits" ? "credits" : "overview";
  const tabHref = (nextTab: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextTab === "invoices") params.set("tab", "invoices");
    else params.delete("tab");
    const qs = params.toString();
    return `${pathname}${qs ? `?${qs}` : ""}`;
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuOpen]);

  // The invoice read is the ledger. The statement carries only the most recent
  // invoices, so it is used as a labelled fallback — never as the complete list.
  const invoiceSource: "api" | "statement" = useMemo(() => {
    const fromApi = invoicesQuery.data?.items ?? [];
    if (fromApi.length) return "api";
    if (!invoicesQuery.isLoading && !invoicesQuery.isError) return "statement";
    return "api";
  }, [invoicesQuery.data, invoicesQuery.isLoading, invoicesQuery.isError]);
  const invoices = useMemo<APInvoiceRow[]>(() => {
    const fromApi = invoicesQuery.data?.items ?? [];
    if (fromApi.length) return fromApi;
    if (!invoicesQuery.isLoading && !invoicesQuery.isError) return statement.data?.recent_invoices ?? [];
    return fromApi;
  }, [invoicesQuery.data, invoicesQuery.isLoading, invoicesQuery.isError, statement.data]);
  const invoicesCoverage = invoiceListCoverage({
    source: invoiceSource,
    count: invoices.length,
    apiFailed: invoiceSource === "statement" && Boolean(invoicesQuery.isError),
    apiTotal: invoicesQuery.data?.total ?? null,
  });

  const credits = creditsQuery.data ?? [];
  const firstCredit = credits[0] ?? null;
  const firstOpenCredit = credits.find((c) => ["open", "partially_applied"].includes(c.status)) ?? firstCredit;
  const derivedAction = canManage && stateParam === "apply-credit" && firstOpenCredit ? { kind: "apply" as const, credit: firstOpenCredit } : canManage && stateParam === "cancel-credit" && firstOpenCredit ? { kind: "cancel" as const, credit: firstOpenCredit } : null;
  const effectiveCreditAction = creditAction ?? derivedAction;
  const derivedEvents = stateParam === "credit-events" ? firstCredit : null;
  const effectiveEventsCredit = eventsCredit ?? derivedEvents;
  const effectiveDocumentsOpen = documentsOpen || (stateParam === "documents" && Boolean(tab));

  if (statement.isLoading) {
    return <div className="sp-root"><div className="hidden md:block"><SupplierProfileLoading /></div><div className="md:hidden"><MobileLoading /></div></div>;
  }
  if (statement.isError) {
    const status = errorStatus(statement.error);
    const detail = errorDetail(statement.error, "An unexpected error occurred while retrieving supplier details. Please try again.");
    if (status === 403) return <div className="sp-root"><SupplierProfileDenied /></div>;
    if (status === 404 || /not found/i.test(detail)) return <div className="sp-root"><SupplierProfileNotFound /></div>;
    return <div className="sp-root"><SupplierProfileLoadFailure onRetry={() => statement.refetch()} message={status ? detail : "An unexpected error occurred while retrieving supplier details. Please try again."} /></div>;
  }
  if (!statement.data) return <div className="sp-root"><SupplierProfileNotFound /></div>;

  const data: VendorStatement = statement.data;
  const recent = data.recent_invoices ?? [];
  const metadata = vendor?.metadata ?? {};
  const vendorName = vendor?.name || data.vendor_name || "Supplier";
  // Financial correctness gate: an unknown currency is never USD. A credit cannot be created
  // without it either, because the outgoing record carries the currency.
  const currency = currencyOrNull(data.currency, vendor?.typical_currency);
  const canCreateCredit = canManage && Boolean(currency);
  const creditBlockedReason = !canManage
    ? "Requires finance manage permission"
    : !currency
      ? "The supplier's currency was not returned, so a credit cannot be recorded"
      : undefined;
  const code = shortCode(vendorId, metadata);
  const addressLines = [
    vendor?.address_line1,
    vendor?.address_line2,
    [vendor?.city, vendor?.state, vendor?.postal_code].filter(Boolean).join(", "),
    vendor?.country,
  ].filter((line): line is string => Boolean(line && line.trim()));
  const address = addressLines.join(", ");
  const terms = metaString(metadata, "payment_terms", "terms") || "Not provided";
  const category = vendor?.category || vendor?.industry || metaString(metadata, "category") || "Not provided";
  const primaryContact = metaString(metadata, "primary_contact", "contact_name") || "";
  const contactTitle = metaString(metadata, "primary_contact_title") || "";
  const remittance = metaString(metadata, "remittance_method", "payment_method") || (vendor?.bank_name ? `Bank transfer · ${vendor.bank_name}` : "");
  const erp = metaString(metadata, "erp_provider", "erp") || (vendor?.provider ? vendor.provider : "");
  const secondaryContact = metaString(metadata, "secondary_contact") || "";

  const missingRequired: string[] = [];
  if (vendor) {
    if (!vendor.tax_id) missingRequired.push("tax ID");
    if (!vendor.email) missingRequired.push("billing email");
  }
  const isIncomplete = Boolean(vendor) && missingRequired.length > 0;
  const isOptional = !isIncomplete && Boolean(vendor) && recent.length > 0 && !vendor?.notes && !secondaryContact && !erp;
  const isPopulated = !isIncomplete && !isOptional && Boolean(vendor?.notes || recent.length > 0);
  const hasPreferred = Boolean(vendor?.is_preferred) || metaString(metadata, "tier")?.toLowerCase() === "preferred";
  const isBlocked = Boolean(vendor?.is_blocked || vendor?.payment_hold);

  const model: SupplierProfileModel = {
    vendorId,
    vendor,
    statement: data,
    vendorName,
    currency,
    code,
    initials: initialsFor(vendorName),
    address,
    addressLines,
    terms,
    category,
    primaryContact,
    contactTitle,
    remittance,
    erp,
    secondaryContact,
    missingRequired,
    hasPreferred,
    isActive: vendor?.is_active !== false,
    isBlocked,
    invoices,
    credits,
    creditsLoading: creditsQuery.isLoading,
    creditsError: creditsQuery.isError ? errorDetail(creditsQuery.error, "the credits read did not answer.") : null,
    invoicesNote: invoicesCoverage.note,
    canManage,
    canCreateCredit,
    manageBlockedReason: creditBlockedReason,
    onEdit: () => { if (canManage) setEditOpen(true); },
    onRecordCredit: () => { if (canCreateCredit) setCreditCreateOpen(true); },
    onOpenCreditsEvents: (credit) => setEventsCredit(credit),
    onApplyCredit: (credit) => { if (canManage) setCreditAction({ kind: "apply", credit }); },
    onCancelCredit: (credit) => { if (canManage) setCreditAction({ kind: "cancel", credit }); },
    onOpenDocuments: () => setDocumentsOpen(true),
    onOpenMenu: () => setMenuOpen((v) => !v),
    tabHref,
    vendorPath,
  };

  // PR-03: the approved board composition. Deeper views keep their deep links
  // (`?tab=invoices`, `?tab=credits`) and the footer actions open the statement
  // and the purchase-order register for this supplier.
  const board = (
    <SupplierProfileBoard
      model={model}
      statusLabel={isBlocked ? "Blocked" : vendor?.is_active === false ? "Inactive" : "Active"}
      onOpenPurchaseOrders={() => router.push(`/dashboard/purchase-orders?supplier=${encodeURIComponent(vendorId)}`)}
      onOpenStatement={() => router.push(`/dashboard/vendors?state=statement&vendor=${encodeURIComponent(vendorId)}`)}
      onOpenCredits={() => {
        const params = new URLSearchParams(searchParams.toString());
        params.set("tab", "credits");
        router.replace(`${pathname}?${params.toString()}`);
      }}
      detail={tab === "credits" ? <div className="mt-6"><CreditsSection model={model} /></div> : null}
    />
  );

  let content: React.ReactNode;
  if (tab === "invoices") {
    if (!invoicesQuery.isLoading && !invoicesQuery.isError && invoices.length === 0) {
      content = <SupplierNoInvoicesLayout model={model} />;
    } else {
      content = (
        <SupplierHistoryLayout
          model={model}
          invoices={invoices}
          loading={invoicesQuery.isLoading}
          error={invoicesQuery.isError ? errorDetail(invoicesQuery.error, "Could not load related invoices.") : null}
          onRetry={() => invoicesQuery.refetch()}
        />
      );
    }
  } else if (isIncomplete) {
    content = <SupplierIncompleteLayout model={model} invoiceCount={invoices.length} />;
  } else if (isOptional) {
    content = <SupplierOptionalLayout model={model} invoiceCount={invoices.length} />;
  } else if (isPopulated) {
    content = <SupplierPopulatedLayout model={model} invoiceCount={invoices.length} />;
  } else {
    content = <SupplierOverviewLayout model={model} invoiceCount={invoices.length} />;
  }

  const desktop = tab === "invoices" ? (
    <main className="flex-1 overflow-y-auto bg-[#F7F9FF] p-6">
      {content}
    </main>
  ) : board;

  return (
    <div className="sp-root">
      <div className={tab === "invoices" ? "hidden md:block" : undefined}>{desktop}</div>
      {tab === "invoices" ? (
        <div className="md:hidden">
          <SupplierProfileMobile model={model} data={data} tab="invoices" tabHref={tabHref} invoices={invoices} returnTo={returnTo} />
        </div>
      ) : null}

      {menuOpen && (
        <div
          role="menu"
          aria-label="Supplier actions"
          className="fixed right-6 top-20 z-[75] w-64 bg-white border border-[#DCE3F7] rounded-xl shadow-[0_12px_32px_rgba(16,21,45,0.16)] p-2"
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" role="menuitem" disabled={!canManage} onClick={() => { setMenuOpen(false); setEditOpen(true); }} className="w-full px-3 min-h-[44px] rounded-lg sp-body-md text-[#151A32] hover:bg-[#F3F2FF] flex items-center gap-2.5 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="edit" size={18} /> Edit supplier</button>
          <button type="button" role="menuitem" disabled={!canCreateCredit} title={creditBlockedReason} onClick={() => { setMenuOpen(false); setCreditCreateOpen(true); }} className="w-full px-3 min-h-[44px] rounded-lg sp-body-md text-[#151A32] hover:bg-[#F3F2FF] flex items-center gap-2.5 disabled:opacity-50 disabled:cursor-not-allowed"><Icon name="add_card" size={18} /> Record supplier credit</button>
          <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setDocumentsOpen(true); }} className="w-full px-3 min-h-[44px] rounded-lg sp-body-md text-[#151A32] hover:bg-[#F3F2FF] flex items-center gap-2.5"><Icon name="folder_open" size={18} /> Document requests</button>
          <Link role="menuitem" href={returnTo} onClick={() => setMenuOpen(false)} className="w-full px-3 min-h-[44px] rounded-lg sp-body-md text-[#5D6886] hover:bg-[#F3F2FF] flex items-center gap-2.5"><Icon name="arrow_back" size={18} /> Back to suppliers</Link>
          {isBlocked && <div className="px-3 py-2 sp-body-sm text-[#B4232F]">Blocked: {vendor?.blocked_reason || vendor?.payment_hold_reason || "payment hold active"}</div>}
        </div>
      )}

      {editOpen && canManage && <EditSupplierModal vendorId={vendorId} vendor={vendor} onClose={() => setEditOpen(false)} />}
      {creditCreateOpen && canCreateCredit && currency && <CreditCreateModal vendorId={vendorId} currency={currency} onClose={() => setCreditCreateOpen(false)} />}
      {effectiveCreditAction && <VendorCreditActionDialog vendorId={vendorId} action={effectiveCreditAction} onClose={() => { setCreditAction(null); if (stateParam === "apply-credit" || stateParam === "cancel-credit") clearStateParam(); }} />}
      {effectiveEventsCredit && <CreditEventsDrawer credit={effectiveEventsCredit} onClose={() => { setEventsCredit(null); if (stateParam === "credit-events") clearStateParam(); }} />}
      {effectiveDocumentsOpen && <VendorDocumentRequestsDrawer vendorId={vendorId} vendorName={vendorName} onClose={() => { setDocumentsOpen(false); if (stateParam === "documents") clearStateParam(); }} />}
    </div>
  );
}

function MobileLoading() {
  return (
    <div className="min-h-screen bg-[#F7F9FF] px-4 py-4 space-y-4" aria-busy="true" aria-label="Loading supplier profile">
      <div className="h-6 w-32 rounded bg-[#E5E6FF] sp-pulse" />
      <div className="h-24 rounded-xl bg-white border border-[#DCE3F7] sp-pulse" />
      <div className="h-48 rounded-xl bg-white border border-[#DCE3F7] sp-pulse" />
    </div>
  );
}
