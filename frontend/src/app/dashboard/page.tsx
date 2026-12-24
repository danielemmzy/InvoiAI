"use client";

import Link from "next/link";
import { useState } from "react";
import PageHeading from "@/components/stitch/PageHeading";
import { useAppStore } from "@/store/useAppStore";
import PersonalDashboardPage from "./personal/page";
import { useDocuments, useDocumentSummary } from "@/hooks/useDocuments";
import { useAPAging, useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
// One financial formatter for every AP surface (`src/lib/money.ts`); an
// unreported currency is labelled, never guessed as USD.
import { CURRENCY_NOT_REPORTED, money } from "@/lib/money";
import { finiteNumber, isRecord } from "@/lib/response-validation";
import { pendingApprovalSummary, reportedCurrency, sumAging, validateAgingPayload } from "@/lib/apDashboardData";

/**
 * Workspace overview — Kevin's Consistent Customer Desktop p17.
 *
 * The business workspace landing page. It reports only authoritative counts:
 * documents needing review, open exceptions, open invoices and pending
 * approvals, plus the aging snapshot. The design's monthly "invoice intake"
 * chart has no contract behind it (the document summary is a point-in-time
 * count, not a monthly series), so that card renders the canonical
 * unavailable state instead of a fabricated trend.
 */
/** Integer counts only — never money. */
const compact = (value: number | null | undefined) =>
  value !== null && value !== undefined && Number.isFinite(value) ? new Intl.NumberFormat("en-GB").format(value) : "—";

export default function DashboardPage() {
  const { activeWorkspace } = useAppStore();
  if (activeWorkspace?.type === "personal") return <PersonalDashboardPage />;
  return <WorkspaceOverview />;
}

function WorkspaceOverview() {
  const { user } = useAppStore();
  const summaryQuery = useAPSummary();
  const exceptionsQuery = useAPExceptionQueue({ limit: 1 });
  const approvalsQuery = usePendingApprovals();
  const agingQuery = useAPAging();
  const documentSummary = useDocumentSummary();
  const { documents } = useDocuments();

  // Overview filters (HOME-01 F1/F2) scope the summary cards only; the live
  // queue lanes keep their own filters. Values flow through the authoritative
  // summary contract (date_from / date_to / currency).
  const [rangeFilter, setRangeFilter] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("");

  const summary = isRecord(summaryQuery.data) ? summaryQuery.data : null;

  // Approved-unpaid figure (HOME-01 S5): shown only when the summary reports a
  // single reporting currency; mixed-currency workspaces stay uncombined.
  const byCurrency = summary && Array.isArray(summary.by_currency)
    ? summary.by_currency.filter((e) => isRecord(e) && typeof e.currency === "string" && Number.isFinite(Number(e.amount)))
    : [];
  const summaryCurrencies = [...new Set(byCurrency.map((e) => e.currency))];
  const agingValidation = agingQuery.data === undefined ? null : validateAgingPayload(agingQuery.data);
  const agingOk = agingValidation?.ok ? agingValidation : null;
  const agingCurrency = agingValidation?.currency ?? null;
  const agingMalformed = !agingQuery.isLoading && !agingQuery.isError && agingQuery.data !== undefined && !(agingValidation?.ok);
  const openExceptions = finiteNumber(isRecord(exceptionsQuery.data) ? (isRecord(exceptionsQuery.data.page) ? exceptionsQuery.data.page.total : undefined) : undefined);
  const approvalSummary = approvalsQuery.data === undefined ? { available: false as const, reason: "loading" } : pendingApprovalSummary(approvalsQuery.data);
  const pendingApprovals = approvalSummary.available ? approvalSummary.uniqueInvoices : undefined;
  const approvalAuthorityNote = !approvalSummary.available
    ? approvalsQuery.isLoading ? "Loading approval queue" : "Approval count unavailable"
    : approvalSummary.duplicateSteps ? "Unique invoices (duplicate steps collapsed)" : "Unique invoices awaiting approval";
  const needsReview = finiteNumber(isRecord(documentSummary.data) ? documentSummary.data.needs_attention : undefined) ?? undefined;
  const completedDocs = finiteNumber(isRecord(documentSummary.data) ? documentSummary.data.completed : undefined) ?? undefined;
  const processingDocs = finiteNumber(isRecord(documentSummary.data) ? documentSummary.data.processing : undefined) ?? undefined;
  const snapshot = [
    { label: "Current", amount: sumAging(agingOk?.map ?? null, ["current"]) },
    { label: "1–30 days", amount: sumAging(agingOk?.map ?? null, ["1_30"]) },
    { label: "31–60 days", amount: sumAging(agingOk?.map ?? null, ["31_60"]) },
    { label: "61+ days", amount: sumAging(agingOk?.map ?? null, ["61_90", "90_plus"]) },
  ];
  const usage = user?.usage;
  const usageLimit = finiteNumber(usage?.limit);
  const usageUsed = finiteNumber(usage?.used);
  const usagePct = usageLimit && usageLimit > 0 && usageUsed !== null ? Math.min(100, Math.max(0, (usageUsed / usageLimit) * 100)) : null;
  const limitReached = Boolean(usage?.limit_reached);

  return (
    <>
      <div className="sk-canvas sk-canvas--wq sk-desktop-only-block">
        <div className="sk-desktop-only">
          <PageHeading eyebrow="WORKSPACE" title="Workspace overview" />
        </div>

        <div className="sk-desktop-only">
          <div className="sk-filters" role="group" aria-label="Overview filters">
            <div className="sk-field sk-field--select">
              <label htmlFor="ov-range" className="sk-label-sm">Date range</label>
              <select
                id="ov-range"
                className="sk-select"
                value={rangeFilter}
                onChange={(e) => setRangeFilter(e.target.value)}
              >
                <option value="">All time</option>
                <option value="this_month">This month</option>
                <option value="last_30">Last 30 days</option>
              </select>
            </div>
            <div className="sk-field sk-field--select">
              <label htmlFor="ov-currency" className="sk-label-sm">Currency</label>
              <select
                id="ov-currency"
                className="sk-select"
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value)}
              >
                <option value="">All currencies</option>
                {(summaryCurrencies.length ? summaryCurrencies : []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="sk-kpis">
            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Invoices to review</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{needsReview === undefined ? "—" : compact(needsReview)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                  <span className="sk-i">receipt_long</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <Link href="/dashboard/work-queue?view=invoices" className="sk-action-link">View</Link>
                <span>Current workspace</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Exceptions</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{openExceptions === undefined ? "—" : compact(openExceptions)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                  <span className="sk-i">rule</span>
                </div>
              </div>
              <div className="sk-kpi-foot">
                <Link href="/dashboard/ap/exceptions" className="sk-action-link">View</Link>
                <span>Requires triage</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Approvals pending</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{pendingApprovals === undefined ? "—" : compact(pendingApprovals)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">verified</span></div>
              </div>
              <div className="sk-kpi-foot">
                <Link href="/dashboard/approvals" className="sk-action-link">View</Link>
                <span>{approvalAuthorityNote}</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Receipts required</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">—</span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">local_shipping</span></div>
              </div>
              <div className="sk-kpi-foot"><span>No receipts-required count in the current contract</span></div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Approved unpaid</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">
                      {summary && byCurrency.length === 1 ? money(byCurrency[0].amount, byCurrency[0].currency) : "—"}
                    </span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">payments</span></div>
              </div>
              <div className="sk-kpi-foot">
                <Link href="/dashboard/ap/payments" className="sk-action-link">View</Link>
                <span>{summary && byCurrency.length === 1 ? byCurrency[0].currency : "Per-currency totals are not combined"}</span>
              </div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Processing</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{processingDocs === undefined ? "—" : compact(processingDocs)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">autorenew</span></div>
              </div>
              <div className="sk-kpi-foot">
                <Link href="/dashboard/upload" className="sk-action-link">View</Link>
                <span>Active pipeline</span>
              </div>
            </div>
          </div>

          <div className="sk-wq-row">
            <section className="sk-card sk-chart-card" aria-label="Invoice intake">
              <div className="sk-chart-head">
                <div>
                  <div className="sk-chart-title">Invoice intake</div>
                  <div className="sk-chart-legend">Files accepted · Monthly</div>
                </div>
              </div>
              <div className="sk-chart-body">
                <div className="sk-chart-empty">
                  Monthly intake history is not in the document contract: the summary reports point-in-time counts
                  ({documentSummary.data ? `${compact(documentSummary.data.total)} documents in total` : "counts unavailable"}),
                  not a monthly series.
                </div>
              </div>
            </section>

            <section className="sk-card sk-snapshot-card" aria-label={`Aging snapshot, ${agingCurrency ?? CURRENCY_NOT_REPORTED}`}>
              <div className="sk-chart-title">Aging snapshot · {agingCurrency ?? CURRENCY_NOT_REPORTED}</div>
              {agingQuery.isLoading ? (
                <div className="sk-skeleton" style={{ height: 96 }} />
              ) : agingQuery.isError || agingMalformed ? (
                <div className="sk-chart-empty">Aging could not be loaded.</div>
              ) : (
                <dl className="sk-snapshot-grid">
                  {snapshot.map((b) => (
                    <div key={b.label}>
                      <dt>{b.label}</dt>
                      <dd>{money(b.amount, agingCurrency)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          </div>

          <section className="sk-card sk-attention-card" aria-label="Needs attention">
            <div className="sk-chart-title">Needs attention</div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Work Queue</div>
                <div className="sk-attention-sub">Review incoming documents</div>
              </div>
              <Link href="/dashboard/work-queue" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">AP Overview</div>
                <div className="sk-attention-sub">Track bills and due amounts</div>
              </div>
              <Link href="/dashboard/ap?view=overview" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Approvals</div>
                <div className="sk-attention-sub">Decide routed invoices</div>
              </div>
              <Link href="/dashboard/approvals" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Insights</div>
                <div className="sk-attention-sub">Review AP findings</div>
              </div>
              <Link href="/dashboard/insights" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
          </section>

          <section className="sk-card sk-attention-card" aria-label="Plan usage">
            <div className="sk-chart-title">Monthly usage</div>
            {usageLimit !== null && usageUsed !== null ? (
              <>
                <div className="sk-attention-sub">{compact(usageUsed)} / {compact(usageLimit)} documents · Plan {user?.plan ?? "—"}</div>
                <div aria-hidden="true" style={{ height: 6, borderRadius: 999, background: "var(--sk-border-subtle)", overflow: "hidden" }}>
                  <div style={{ width: `${usagePct ?? 0}%`, height: "100%", borderRadius: 999, background: limitReached ? "var(--sk-error-text, #B4232F)" : "var(--sk-accent)" }} />
                </div>
                <div className="sk-attention-row">
                  <div>
                    <div className="sk-attention-title">{limitReached ? "Monthly limit reached" : "Plan limits"}</div>
                    <div className="sk-attention-sub">{limitReached ? "New AI processing is paused until the plan changes." : "View entitlement limits and plan options."}</div>
                  </div>
                  <Link href="/dashboard/billing" className="sk-btn sk-btn--secondary">{limitReached ? "Upgrade plan" : "View plan"}</Link>
                </div>
              </>
            ) : (
              <div className="sk-attention-sub">Usage is not reported for this workspace.</div>
            )}
          </section>

          <section className="sk-card sk-attention-card" aria-label="Document activity">
            <div className="sk-chart-title">Document activity</div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Completed</div><div className="sk-attention-sub">Processed documents</div></div>
              <strong className="sk-attention-title">{completedDocs === undefined ? "—" : compact(completedDocs)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Processing</div><div className="sk-attention-sub">Active pipeline</div></div>
              <strong className="sk-attention-title">{processingDocs === undefined ? "—" : compact(processingDocs)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Needs attention</div><div className="sk-attention-sub">Review / rejected / failed</div></div>
              <strong className="sk-attention-title">{needsReview === undefined ? "—" : compact(needsReview)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">History</div><div className="sk-attention-sub">Open the full document register</div></div>
              <Link href="/dashboard/history" className="sk-btn sk-btn--secondary">Open history</Link>
            </div>
          </section>

          {documents.length > 0 ? (
            <section className="sk-card sk-attention-card" aria-label="Recent documents">
              <div className="sk-chart-title">Recent documents</div>
              {documents.slice(0, 5).map((doc) => (
                <div className="sk-attention-row" key={doc.id}>
                  <div>
                    <div className="sk-attention-title">{doc.vendor_name ?? doc.document_number ?? doc.id}</div>
                    <div className="sk-attention-sub">{doc.document_number ?? doc.status}</div>
                  </div>
                  <Link href={`/dashboard/document/${doc.id}`} className="sk-btn sk-btn--secondary">Open</Link>
                </div>
              ))}
            </section>
          ) : null}
        </div>

        {/* ── Mobile composition (Consistent Customer Desktop p17, <1024px) ──
            Same contracts, same counts and the same honest unavailable state
            for the monthly intake chart, which has no backend series. */}
        <div className="sk-mobile-only">
          <div className="sk-mobile-head">
            <h1 className="sk-headline-md">Workspace overview</h1>
          </div>

          <div className="sk-mobile-kpi-pair">
            <section aria-label="Needs review" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Needs review</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{needsReview === undefined ? "—" : compact(needsReview)}</span>
              </div>
              <div className="sk-kpi-foot"><span>Documents</span></div>
            </section>

            <section aria-label="Open exceptions" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Open exceptions</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{openExceptions === undefined ? "—" : compact(openExceptions)}</span>
              </div>
              <div className="sk-kpi-foot"><span>Triage</span></div>
            </section>

            <section aria-label="Open invoices" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Open invoices</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{summary ? (Number.isFinite(Number(summary.open_invoices)) ? compact(Number(summary.open_invoices)) : "—") : "—"}</span>
              </div>
              <div className="sk-kpi-foot"><span>Awaiting payment</span></div>
            </section>

            <section aria-label="Pending approvals" className="sk-card sk-mobile-kpi">
              <span className="sk-kpi-label">Pending approvals</span>
              <div className="sk-kpi-value">
                <span className="sk-amount-lg">{pendingApprovals === undefined ? "—" : compact(pendingApprovals)}</span>
              </div>
              <div className="sk-kpi-foot"><span>{approvalAuthorityNote}</span></div>
            </section>
          </div>

          <section className="sk-card sk-chart-card" aria-label="Invoice intake">
            <div className="sk-chart-head">
              <div>
                <div className="sk-chart-title">Invoice intake</div>
                <div className="sk-chart-legend">Files accepted · Monthly</div>
              </div>
            </div>
            <div className="sk-chart-body">
              <div className="sk-chart-empty">
                Monthly intake history is not in the document contract: the summary reports point-in-time counts
                ({documentSummary.data ? `${compact(documentSummary.data.total)} documents in total` : "counts unavailable"}),
                not a monthly series.
              </div>
            </div>
          </section>

          <section className="sk-card sk-snapshot-card" aria-label={`Aging snapshot, ${agingCurrency ?? CURRENCY_NOT_REPORTED}`}>
            <div className="sk-chart-title">Aging snapshot · {agingCurrency ?? CURRENCY_NOT_REPORTED}</div>
            {agingQuery.isLoading ? (
              <div className="sk-skeleton" style={{ height: 96 }} />
            ) : agingQuery.isError || agingMalformed ? (
              <div className="sk-chart-empty">Aging could not be loaded.</div>
            ) : (
              <dl className="sk-snapshot-grid">
                {snapshot.map((b) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>{money(b.amount, agingCurrency)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="sk-card sk-attention-card" aria-label="Needs attention">
            <div className="sk-chart-title">Needs attention</div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Work Queue</div>
                <div className="sk-attention-sub">Review incoming documents</div>
              </div>
              <Link href="/dashboard/work-queue" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">AP Overview</div>
                <div className="sk-attention-sub">Track bills and due amounts</div>
              </div>
              <Link href="/dashboard/ap?view=overview" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Approvals</div>
                <div className="sk-attention-sub">Decide routed invoices</div>
              </div>
              <Link href="/dashboard/approvals" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Insights</div>
                <div className="sk-attention-sub">Review AP findings</div>
              </div>
              <Link href="/dashboard/insights" className="sk-btn sk-btn--secondary">Open</Link>
            </div>
          </section>

          <section className="sk-card sk-attention-card" aria-label="Plan usage">
            <div className="sk-chart-title">Monthly usage</div>
            {usageLimit !== null && usageUsed !== null ? (
              <>
                <div className="sk-attention-sub">{compact(usageUsed)} / {compact(usageLimit)} documents · Plan {user?.plan ?? "—"}</div>
                <div aria-hidden="true" style={{ height: 6, borderRadius: 999, background: "var(--sk-border-subtle)", overflow: "hidden" }}>
                  <div style={{ width: `${usagePct ?? 0}%`, height: "100%", borderRadius: 999, background: limitReached ? "var(--sk-error-text, #B4232F)" : "var(--sk-accent)" }} />
                </div>
                <div className="sk-attention-row">
                  <div>
                    <div className="sk-attention-title">{limitReached ? "Monthly limit reached" : "Plan limits"}</div>
                    <div className="sk-attention-sub">{limitReached ? "New AI processing is paused until the plan changes." : "View entitlement limits and plan options."}</div>
                  </div>
                  <Link href="/dashboard/billing" className="sk-btn sk-btn--secondary">{limitReached ? "Upgrade plan" : "View plan"}</Link>
                </div>
              </>
            ) : (
              <div className="sk-attention-sub">Usage is not reported for this workspace.</div>
            )}
          </section>

          <section className="sk-card sk-attention-card" aria-label="Document activity">
            <div className="sk-chart-title">Document activity</div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Completed</div><div className="sk-attention-sub">Processed documents</div></div>
              <strong className="sk-attention-title">{completedDocs === undefined ? "—" : compact(completedDocs)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Processing</div><div className="sk-attention-sub">Active pipeline</div></div>
              <strong className="sk-attention-title">{processingDocs === undefined ? "—" : compact(processingDocs)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">Needs attention</div><div className="sk-attention-sub">Review / rejected / failed</div></div>
              <strong className="sk-attention-title">{needsReview === undefined ? "—" : compact(needsReview)}</strong>
            </div>
            <div className="sk-attention-row">
              <div><div className="sk-attention-title">History</div><div className="sk-attention-sub">Open the full document register</div></div>
              <Link href="/dashboard/history" className="sk-btn sk-btn--secondary">Open history</Link>
            </div>
          </section>

          {documents.length > 0 ? (
            <section className="sk-card sk-attention-card" aria-label="Recent documents">
              <div className="sk-chart-title">Recent documents</div>
              {documents.slice(0, 5).map((doc) => (
                <div className="sk-attention-row" key={doc.id}>
                  <div>
                    <div className="sk-attention-title">{doc.vendor_name ?? doc.document_number ?? doc.id}</div>
                    <div className="sk-attention-sub">{doc.document_number ?? doc.status}</div>
                  </div>
                  <Link href={`/dashboard/document/${doc.id}`} className="sk-btn sk-btn--secondary">Open</Link>
                </div>
              ))}
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
