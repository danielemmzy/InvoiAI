"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, CalendarDays, FileStack, Loader2 } from "lucide-react";
// PILOT (isolated branch): the canonical shared shell replaces the legacy
// layout so this page renders the same chrome as Work Queue. Business logic,
// hooks, links and states are untouched.
import StitchShell from "@/components/stitch/StitchShell";
import { useAPSummary, useAPExceptionQueue } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
import { useIntegrations } from "@/hooks/useAP";
import { useAppStore } from "@/store/useAppStore";
import { EmptyState, PageError, PageLoading } from "@/components/ui/PageState";
import { usePurchaseOrder, usePurchaseOrderReceipts } from "@/hooks/useApprovalsInsightsPO";
import { useVendorStatement } from "@/hooks/useAP";
import { isSafePurchaseOrderReturnTo } from "@/lib/purchaseOrderNavigation";
import type { PurchaseOrderStatus } from "@/api/purchase-orders";
import styles from "./PurchaseOrderDetailPage.module.css";

const STATUS_TONE: Record<PurchaseOrderStatus, string> = { open: "neutral", partially_matched: "warn", matched: "good" };
const STATUS_LABEL: Record<PurchaseOrderStatus, string> = { open: "Open", partially_matched: "Partially matched", matched: "Matched" };

function matchStatus(matchedAmount: number, amount: number): PurchaseOrderStatus {
  if (matchedAmount <= 0) return "open";
  if (matchedAmount >= amount) return "matched";
  return "partially_matched";
}

function money(n: number, currency = "USD") {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n); }
  catch { return `${currency} ${n.toLocaleString()}`; }
}

function date(value: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function PilotShell({ children }: { children: React.ReactNode }) {
  const user = useAppStore((s) => s.user);
  const workspace = useAppStore((s) => s.activeWorkspace);
  const summary = useAPSummary();
  const exceptions = useAPExceptionQueue({ limit: 1 });
  const approvals = usePendingApprovals();
  const integrations = useIntegrations();
  const erp = Array.isArray(integrations.data) ? integrations.data.find((i) => i.is_active) : undefined;
  const displayName = user?.email ? user.email.split("@")[0].replace(/[._-]+/g, " ") : "AP Specialist";

  return (
    <StitchShell
      counts={{
        invoices: (exceptions.data?.page.total ?? 0) + (approvals.data?.length ?? 0) || undefined,
        exceptions: exceptions.data?.page.total,
      }}
      reportingCurrency={summary.data?.currency ?? workspace?.currency}
      erpLabel={erp ? `${erp.provider ?? "ERP"} synced` : undefined}
      workspace={{ name: workspace?.name ?? "Workspace", entity: workspace?.type === "personal" ? "Personal workspace" : "AP entity" }}
      user={{ name: displayName, role: workspace?.role ? workspace.role.replace(/_/g, " ") : "AP Specialist" }}
    >
      {children}
    </StitchShell>
  );
}

export default function PurchaseOrderDetailPage() {
  return <Suspense fallback={<PilotShell><PageLoading /></PilotShell>}><PurchaseOrderDetailContent /></Suspense>;
}

function PurchaseOrderDetailContent() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const order = usePurchaseOrder(String(id || ""));
  const receipts = usePurchaseOrderReceipts(order.data?.id ?? null, !!order.data);
  const vendor = useVendorStatement(order.data?.vendor_id ?? null);
  const requestedReturn = searchParams.get("returnTo") ?? "";
  const returnTo = isSafePurchaseOrderReturnTo(requestedReturn)
    ? requestedReturn
    : "/dashboard/purchase-orders";
  const currentDetail = `/dashboard/purchase-orders/${encodeURIComponent(String(id || ""))}${searchParams.size ? `?${searchParams.toString()}` : ""}`;

  return <PilotShell>
    <main className={`sk-canvas ${styles.page}`}>
      <Link className={styles.backLink} href={returnTo}><ArrowLeft size={16} aria-hidden="true" />{searchParams.get("returnLabel") || "Purchase orders"}</Link>
      {order.isLoading ? <PageLoading /> : order.isError ? <PageError title="Purchase order details are unavailable" onRetry={order.refetch} /> : !order.data ? <EmptyState icon={FileStack} title="Purchase order not found" /> : <>
        {(() => {
          const status = matchStatus(Number(order.data.matched_amount), Number(order.data.amount));
          const vendorName = vendor.data?.vendor_name || (order.data.vendor_id ? "View supplier" : "Unassigned supplier");
          return <header className={styles.header}>
            <div className={styles.titleGroup}><div className="eyebrow">Purchase order</div><h1>{order.data.po_number}</h1>{order.data.vendor_id ? <Link href={`/dashboard/vendors/${encodeURIComponent(order.data.vendor_id)}?${new URLSearchParams({ returnTo: currentDetail, returnLabel: "Purchase order" }).toString()}`} className={styles.supplierLink}>{vendorName}<ArrowUpRight size={14} aria-hidden="true" /></Link> : <span className={styles.supplierLink}>{vendorName}</span>}</div>
            <span className={`status-pill ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>
          </header>;
        })()}

        <section className={styles.summary} aria-label="Purchase order summary">
          <div><span>PO amount</span><strong>{money(order.data.amount, order.data.currency)}</strong></div>
          <div><span>Matched amount</span><strong>{money(order.data.matched_amount, order.data.currency)}</strong></div>
          <div><span>PO status</span><strong>{order.data.is_open ? "Open" : "Closed"}</strong></div>
          <div><span>Issued</span><strong>{date(order.data.issued_date)}</strong></div>
          <div><span>Expires</span><strong>{date(order.data.expiry_date)}</strong></div>
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeader}><div><h2>Receipt evidence</h2><p>Receipt records returned for this purchase order.</p></div><span>{receipts.isLoading ? <Loader2 className={styles.spin} size={15} aria-label="Loading receipts" /> : `${receipts.data?.length ?? 0} receipts`}</span></div>
          {receipts.isLoading ? <PageLoading variant="table" rows={2} /> : receipts.isError ? <PageError title="Receipt evidence is unavailable" onRetry={receipts.refetch} /> : !receipts.data?.length ? <EmptyState icon={CalendarDays} title="No receipt records" message="No goods receipt is linked to this order in the available records." /> : <div className={styles.receipts}>
            {receipts.data.map((receipt) => <article className={styles.receipt} key={receipt.id}>
              <header><div><h3>{receipt.receipt_number || `Receipt ${receipt.id.slice(0, 8)}`}</h3><p>{receipt.status || "Status not returned"} · {receipt.received_at ? date(receipt.received_at) : "Date not returned"}</p></div></header>
              {receipt.lines?.length ? <div className={styles.lineList} role="table" aria-label={`Receipt lines for ${receipt.receipt_number || receipt.id}`}>
                <div className={styles.lineHead} role="row"><span role="columnheader">Receipt line</span><span role="columnheader">Qty received</span><span role="columnheader">Qty accepted</span><span role="columnheader">Qty rejected</span></div>
                {receipt.lines.map((line) => <div className={styles.line} role="row" key={line.id}><span role="cell">{line.description || line.sku || "Unlabeled receipt line"}</span><span role="cell">{line.quantity_received}</span><span role="cell">{line.quantity_accepted ?? "—"}</span><span role="cell">{line.quantity_rejected ?? "—"}</span></div>)}
              </div> : <p className={styles.noLines}>No receipt line details were returned.</p>}
            </article>)}
          </div>}
          <p className={styles.apiNote}>The purchase-order API returns header fields only. Receipt quantities above are shown as recorded; direct purchase-order line comparisons and line variances are not available here.</p>
        </section>
      </>}
    </main>
  </PilotShell>;
}
