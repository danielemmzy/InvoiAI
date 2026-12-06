"use client";
// Vendor statement — /dashboard/vendors/[vendorId]

import { Suspense, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ShieldAlert, ShieldCheck, Clock3, Wallet, CreditCard, FileStack } from "lucide-react";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell,
} from "recharts";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { PageLoading, PageError, EmptyState } from "@/components/ui/PageState";
import { useVendorStatement, useVendorDocumentRequests, useRequestVendorDocument, useVerifyBankChange, useVendorCredits, useCreateVendorCredit } from "@/hooks/useAP";
import { usePurchaseOrders } from "@/hooks/useApprovalsInsightsPO";
import { buildPurchaseOrderDetailHref } from "@/lib/purchaseOrderNavigation";
import type { VendorCredit, VendorDocumentRequest } from "@/api/ap";
import VendorCreditActionDialog from "@/components/vendors/VendorCreditActionDialog";
import styles from "./VendorDetailPage.module.css";

const STATUS_COLORS = ["#1A1916", "#C8922A", "#8B6420", "#D8CFBB"];

function money(n: number | null | undefined, currency = "USD") {
  if (n === null || n === undefined) return "—";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
}

function fmtDate(d: string | null | undefined) {
  if (!d) return "—";
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function VendorStatementPage() {
  return <Suspense fallback={<DashboardLayout><PageLoading /></DashboardLayout>}><VendorDetailContent /></Suspense>;
}

function VendorDetailContent() {
  const params = useParams<{ vendorId: string }>();
  const searchParams = useSearchParams();
  const statement = useVendorStatement(params.vendorId);
  const purchaseOrders = usePurchaseOrders({ vendor_id: params.vendorId, limit: 5, offset: 0 });
  const credits = useVendorCredits(params.vendorId);
  const createCredit = useCreateVendorCredit(params.vendorId);
  const [creditAction, setCreditAction] = useState<{ kind: "apply" | "cancel"; credit: VendorCredit } | null>(null);
  const [creditForm, setCreditForm] = useState(false);
  const [creditAmount, setCreditAmount] = useState("");
  const [creditNumber, setCreditNumber] = useState("");
  const [creditReason, setCreditReason] = useState("");
  const [creditExpiry, setCreditExpiry] = useState("");
  const [creditNotes, setCreditNotes] = useState("");
  const requestedReturn = searchParams.get("returnTo") ?? "";
  const returnTo = requestedReturn.startsWith("/dashboard/") && !requestedReturn.startsWith("//") ? requestedReturn : "/dashboard/vendors";
  const vendorPath = `/dashboard/vendors/${encodeURIComponent(params.vendorId)}${searchParams.size ? `?${searchParams.toString()}` : ""}`;

  return (
    <DashboardLayout>
      <Link href={returnTo} className="text-link" style={{ marginBottom: 16 }}>
        <ArrowLeft size={14} /> {searchParams.get("returnLabel") || "All suppliers"}
      </Link>

      {statement.isLoading ? (
        <PageLoading />
      ) : statement.isError ? (
        <PageError title="Couldn't load this vendor&apos;s statement" onRetry={statement.refetch} />
      ) : !statement.data ? (
        <EmptyState title="Vendor not found" />
      ) : (
        <>
          <div className="page-head">
            <div>
              <div className="eyebrow">Vendor statement</div>
              <h1 className="page-title">{statement.data.vendor_name}</h1>
              <p className="page-subtitle">
                Everything owed, everything paid, and how this vendor&apos;s risk profile has trended.
              </p>
            </div>
            <div className={`drawer-risk-note ${statement.data.risk_level}`} style={{ marginBottom: 0 }}>
              {statement.data.risk_level === "low" ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
              Risk score {statement.data.risk_score}/100
              {statement.data.fraud_flags > 0 && ` · ${statement.data.fraud_flags} fraud flag${statement.data.fraud_flags > 1 ? "s" : ""}`}
            </div>
          </div>

          <div className={`ap-metric-grid ${styles.metrics}`}>
            <ApMetric icon={<CreditCard />} label="Credit limit" value={statement.data.credit_limit ? money(statement.data.credit_limit, statement.data.currency) : "No limit set"} />
            <ApMetric icon={<Wallet />} label="Total purchases" value={money(statement.data.total_purchases, statement.data.currency)} />
            <ApMetric icon={<Wallet />} label="Total payments" value={money(statement.data.total_payments, statement.data.currency)} />
            <ApMetric icon={<Wallet />} label="Total balance" value={money(statement.data.total_balance, statement.data.currency)} tone={statement.data.total_balance > 0 ? "warn" : undefined} />
            <ApMetric icon={<FileStack />} label="Open invoices" value={statement.data.open_invoices} />
            <ApMetric icon={<Clock3 />} label="Avg overdue days" value={statement.data.avg_overdue_days} tone={statement.data.avg_overdue_days > 0 ? "danger" : undefined} />
          </div>

          <section className="panel">
            <div className="panel-head">
              <div><div className="panel-kicker">Supplier records</div><h2>Purchase orders</h2></div>
              {purchaseOrders.data && purchaseOrders.data.total > purchaseOrders.data.items.length && <Link className="text-link" href={`/dashboard/purchase-orders?${new URLSearchParams({ vendor_id: params.vendorId }).toString()}`}>View all {purchaseOrders.data.total}</Link>}
            </div>
            {purchaseOrders.isLoading ? <PageLoading variant="table" rows={2} /> : purchaseOrders.isError ? <PageError title="Could not load this supplier's purchase orders" onRetry={purchaseOrders.refetch} /> : !purchaseOrders.data?.items.length ? <EmptyState title="No purchase orders" message="No purchase order records are linked to this supplier." /> : <div className={styles.poTable} role="table" aria-label="Supplier purchase orders">
              <div className={styles.poTableHead} role="row"><span role="columnheader">PO number</span><span role="columnheader">Amount</span><span role="columnheader">Match status</span><span role="columnheader">Issued</span></div>
              {purchaseOrders.data.items.map((po) => <Link key={po.id} href={buildPurchaseOrderDetailHref(po.id, { returnTo: vendorPath })} className={styles.poRow} role="row">
                <span role="cell" className="ap-table-vendor" data-label="PO number">{po.po_number}</span><span role="cell" className="ap-table-amount" data-label="Amount">{money(po.amount, po.currency)}</span><span role="cell" data-label="Match status">{po.status.replaceAll("_", " ")}{po.is_open ? " · Open" : " · Closed"}</span><span role="cell" className="muted" data-label="Issued">{fmtDate(po.issued_date)}</span>
              </Link>)}
            </div>}
          </section>

          <section className="ap-chart-panel" style={{ marginTop: 20 }}>
            <div className="ap-chart-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div><div className="panel-kicker">Vendor credits</div><h2>Credit notes & applications</h2><p className="page-subtitle">Track issued credits, remaining value, expiry and bill applications.</p></div>
              <button className="btn-primary" onClick={() => setCreditForm((v) => !v)}>{creditForm ? "Close" : "Add vendor credit"}</button>
            </div>
            {creditForm && <form onSubmit={(e) => { e.preventDefault(); const amount = Number(creditAmount); if (!Number.isFinite(amount) || amount <= 0) return; createCredit.mutate({ amount, currency: statement.data?.currency || "USD", credit_number: creditNumber || undefined, reason: creditReason || undefined, expires_at: creditExpiry || undefined, notes: creditNotes || undefined }, { onSuccess: () => { setCreditForm(false); setCreditAmount(""); setCreditNumber(""); setCreditReason(""); setCreditExpiry(""); setCreditNotes(""); } }); }} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10, marginBottom: 18 }}>
              <label>Credit amount<input required type="number" min="0.01" step="0.01" value={creditAmount} onChange={(e) => setCreditAmount(e.target.value)} /></label>
              <label>Credit note number<input value={creditNumber} onChange={(e) => setCreditNumber(e.target.value)} maxLength={100} /></label>
              <label>Reason<input value={creditReason} onChange={(e) => setCreditReason(e.target.value)} placeholder="Return, pricing adjustment…" /></label>
              <label>Expires on<input type="date" min={new Date().toISOString().slice(0,10)} value={creditExpiry} onChange={(e) => setCreditExpiry(e.target.value)} /></label>
              <label style={{ gridColumn: "1 / -1" }}>Notes<textarea value={creditNotes} onChange={(e) => setCreditNotes(e.target.value)} rows={2} maxLength={4000} /></label>
              <div><button className="btn-primary" type="submit" disabled={createCredit.isPending || !creditAmount}>{createCredit.isPending ? "Saving…" : "Save credit"}</button></div>
            </form>}
            {credits.isLoading ? (
              <p>Loading credits…</p>
            ) : credits.isError ? (
              <p role="alert">Could not load vendor credits. Refresh to retry.</p>
            ) : !credits.data?.length ? (
              <EmptyState title="No vendor credits yet" message="Create a credit note to track its available balance and apply it to an open bill." />
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr><th align="left">Credit note</th><th align="left">Issued</th><th align="left">Expires</th><th align="right">Original</th><th align="right">Available</th><th align="left">Status</th><th align="left">Actions</th></tr></thead>
                  <tbody>
                    {credits.data.map((credit) => (
                      <tr key={credit.id} style={{ borderTop: "1px solid var(--border, #e5e1d8)" }}>
                        <td style={{ padding: "12px 6px" }}><strong>{credit.credit_number || "Credit note"}</strong><div>{credit.reason || credit.notes || "—"}</div></td>
                        <td>{fmtDate(credit.issued_at)}</td><td>{fmtDate(credit.expires_at)}</td>
                        <td align="right">{money(Number(credit.amount), credit.currency)}</td>
                        <td align="right">{money(Number(credit.remaining_amount), credit.currency)}</td>
                        <td>{credit.status.replaceAll("_", " ")}</td>
                        <td>
                          {(credit.status === "open" || credit.status === "partially_applied") && Number(credit.remaining_amount) > 0 ? (
                            <>
                              <button type="button" className="btn-secondary" onClick={() => setCreditAction({ kind: "apply", credit })}>Apply to bill</button>
                              {Number(credit.remaining_amount) === Number(credit.amount) ? (
                                <button type="button" className="btn-secondary" onClick={() => setCreditAction({ kind: "cancel", credit })}>Cancel</button>
                              ) : null}
                            </>
                          ) : null}
                          {credit.applications?.length ? (
                            <details>
                              <summary>{credit.applications.length} application(s)</summary>
                              {credit.applications.map((application) => <div key={application.id}>Bill {application.document_id.slice(0, 8)} · {money(Number(application.amount), application.currency)} · {fmtDate(application.created_at)}</div>)}
                              {credit.events?.map((event) => <div key={event.id}>{event.event_type.replaceAll("_", " ")} · {fmtDate(event.created_at)}</div>)}
                            </details>
                          ) : credit.events?.length ? (
                            <details><summary>Activity ({credit.events.length})</summary>{credit.events.map((event) => <div key={event.id}>{event.event_type.replaceAll("_", " ")} · {fmtDate(event.created_at)}</div>)}</details>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <VendorCreditActionDialog vendorId={params.vendorId} action={creditAction} onClose={() => setCreditAction(null)} />
          </section>

          <div className={`ap-chart-grid ${styles.charts}`}>
            <div className="ap-chart-panel wide">
              <div className="ap-chart-head">
                <div><div className="panel-kicker">Trend</div><h2>Billed vs. paid</h2></div>
              </div>
              {!statement.data.trend.length ? (
                <EmptyState title="No history yet" />
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={statement.data.trend} margin={{ left: -12, right: 8, top: 8 }}>
                    <CartesianGrid stroke="#E2DDD4" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#AAA8A0" }} axisLine={{ stroke: "#E2DDD4" }} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "#AAA8A0" }} axisLine={false} tickLine={false} width={68} tickFormatter={(v) => compactMoney(v, statement.data?.currency)} />
                    <Tooltip contentStyle={{ borderRadius: 10, border: "0.5px solid #E2DDD4", fontSize: 12 }} formatter={(v: number) => money(v, statement.data?.currency)} />
                    <Bar dataKey="billed" fill="#EFE4CC" radius={[4, 4, 0, 0]} barSize={16} />
                    <Line type="monotone" dataKey="paid" stroke="#1E7E4B" strokeWidth={2} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
            <div className="ap-chart-panel">
              <div className="ap-chart-head">
                <div><div className="panel-kicker">Mix</div><h2>Balance by status</h2></div>
              </div>
              {!statement.data.balance_by_status.length ? (
                <EmptyState title="Nothing open" />
              ) : (
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie data={statement.data.balance_by_status} dataKey="amount" nameKey="status" innerRadius={50} outerRadius={76} paddingAngle={2}>
                      {statement.data.balance_by_status.map((s, i) => <Cell key={s.status} fill={STATUS_COLORS[i % STATUS_COLORS.length]} />)}
                    </Pie>
                    <Tooltip contentStyle={{ borderRadius: 10, border: "0.5px solid #E2DDD4", fontSize: 12 }} formatter={(v: number, n) => [money(v, statement.data?.currency), n]} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <VendorControlsPanel vendorId={params.vendorId} />

          <section className="panel">
            <div className="panel-head">
              <div><div className="panel-kicker">History</div><h2>Recent invoices</h2></div>
            </div>
            {!statement.data.recent_invoices.length ? (
              <EmptyState title="No invoices from this vendor yet" />
            ) : (
              <div className="ap-table">
                <div className="ap-table-head" style={{ gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr" }}>
                  <span>Invoice #</span><span>Amount</span><span>Status</span><span>Issued</span><span>Due</span>
                </div>
                {statement.data.recent_invoices.map((inv) => (
                  <Link key={inv.id} href={`/dashboard/document/${encodeURIComponent(inv.document_id)}?${new URLSearchParams({ returnTo: vendorPath, returnLabel: "Supplier" }).toString()}`} className="ap-table-row" style={{ gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr" }}>
                    <span className="ap-table-vendor">{inv.invoice_number || inv.id.slice(0, 8)}</span>
                    <span className="ap-table-amount">{money(inv.amount, inv.currency)}</span>
                    <span style={{ textTransform: "capitalize" }}>{inv.status.replaceAll("_", " ")}</span>
                    <span className="muted">{fmtDate(inv.issue_date)}</span>
                    <span className="muted">{fmtDate(inv.due_date)}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </DashboardLayout>
  );
}

function ApMetric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: React.ReactNode; tone?: "warn" | "danger" }) {
  return (
    <div className={`ap-metric-card${tone ? ` ${tone}` : ""}`}>
      <div className="ap-metric-icon">{icon}</div>
      <div>
        <div className="ap-metric-label">{label}</div>
        <div className="ap-metric-value">{value}</div>
      </div>
    </div>
  );
}

function compactMoney(value: number, currency?: string) {
  if (!currency) return String(value);
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 0 }).format(value); }
  catch { return `${currency} ${Math.round(value / 1000)}k`; }
}

const REQUEST_STATUS_TONE: Record<VendorDocumentRequest["status"], string> = {
  pending: "warn",
  submitted: "warn",
  verified: "good",
  rejected: "danger",
  expired: "neutral",
};

function VendorControlsPanel({ vendorId }: { vendorId: string }) {
  const requests = useVendorDocumentRequests(vendorId);
  const requestDoc = useRequestVendorDocument();
  const verify = useVerifyBankChange();
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [portalLink, setPortalLink] = useState<string | null>(null);

  const w9Requests = requests.data?.filter((r) => r.request_type === "w9") ?? [];
  const bankRequests = requests.data?.filter((r) => r.request_type === "bank_verification") ?? [];

  const latestW9 = w9Requests[0];
  const latestBank = bankRequests[0];

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-kicker">Vendor controls</div>
          <h2>W-9 &amp; bank-change verification</h2>
          <p>
            A pending bank change or a missing W-9 blocks payment automatically — see the payment queue for any
            invoice this affects.
          </p>
        </div>
      </div>

      {portalLink && (
        <div className="soft-notice" style={{ marginBottom: 12 }}>
          Vendor portal link: <a href={portalLink} target="_blank" rel="noreferrer">{portalLink}</a>
        </div>
      )}
      {requests.isLoading ? (
        <PageLoading variant="cards" />
      ) : (
        <div className="vendor-controls-grid">
          <div className="vendor-control-card">
            <div className="vendor-control-card-head">
              <strong>W-9</strong>
              {latestW9 && <span className={`status-pill ${REQUEST_STATUS_TONE[latestW9.status]}`}>{latestW9.status}</span>}
            </div>
            {latestW9?.status === "submitted" ? (
              <p className="muted">Submitted — on file, no action needed.</p>
            ) : latestW9?.status === "pending" ? (
              <p className="muted">Waiting on the vendor to submit via their link.</p>
            ) : (
              <p className="muted">No W-9 on file for this vendor.</p>
            )}
            <button
              className="btn-secondary"
              disabled={requestDoc.isPending || latestW9?.status === "pending" || latestW9?.status === "submitted"}
              onClick={() => requestDoc.mutate(
                { vendorId, requestType: "w9" },
                { onSuccess: (created) => setPortalLink(`${window.location.origin}/vendor-portal/${created.token}`) },
              )}
            >
              {latestW9?.status === "submitted" ? "Request new W-9" : "Request W-9"}
            </button>
          </div>

          <div className="vendor-control-card">
            <div className="vendor-control-card-head">
              <strong>Bank verification</strong>
              {latestBank && <span className={`status-pill ${REQUEST_STATUS_TONE[latestBank.status]}`}>{latestBank.status}</span>}
            </div>
            {latestBank?.status === "submitted" ? (
              <p className="muted">Vendor submitted new banking details — payment stays blocked until you verify.</p>
            ) : latestBank?.status === "pending" ? (
              <p className="muted">Waiting on the vendor to submit via their link.</p>
            ) : (
              <p className="muted">No bank change pending.</p>
            )}

            {latestBank?.status === "submitted" && rejectingId !== latestBank.id && (
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-secondary" disabled={verify.isPending} onClick={() => verify.mutate({ requestId: latestBank.id, approve: true })}>
                  Approve change
                </button>
                <button className="btn-danger-outline" onClick={() => setRejectingId(latestBank.id)}>
                  Reject
                </button>
              </div>
            )}

            {latestBank?.status === "submitted" && rejectingId === latestBank.id && (
              <div>
                <textarea
                  className="modal-textarea"
                  placeholder="Why is this bank change being rejected?"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  rows={2}
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn-secondary" onClick={() => { setRejectingId(null); setRejectReason(""); }}>Cancel</button>
                  <button
                    className="btn-danger-outline"
                    disabled={!rejectReason.trim() || verify.isPending}
                    onClick={() =>
                      verify.mutate(
                        { requestId: latestBank.id, approve: false, reason: rejectReason.trim() },
                        { onSuccess: () => { setRejectingId(null); setRejectReason(""); } },
                      )
                    }
                  >
                    Confirm reject
                  </button>
                </div>
              </div>
            )}

            {(!latestBank || latestBank.status === "verified" || latestBank.status === "rejected" || latestBank.status === "expired") && (
              <button className="btn-secondary" disabled={requestDoc.isPending} onClick={() => requestDoc.mutate(
                { vendorId, requestType: "bank_verification" },
                { onSuccess: (created) => setPortalLink(`${window.location.origin}/vendor-portal/${created.token}`) },
              )}>
                Request bank verification
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
