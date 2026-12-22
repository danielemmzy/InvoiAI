"use client";

import Link from "next/link";
import PageHeading from "@/components/stitch/PageHeading";
import { useAppStore } from "@/store/useAppStore";
import PersonalDashboardPage from "./personal/page";
import { useDocuments, useDocumentSummary } from "@/hooks/useDocuments";
import { useAPAging, useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";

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
const compact = (value: number) =>
  Number.isFinite(value) ? new Intl.NumberFormat("en-GB").format(value) : "—";

const money = (value: number, currency: string) => {
  if (!Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
};

export default function DashboardPage() {
  const { activeWorkspace } = useAppStore();
  if (activeWorkspace?.type === "personal") return <PersonalDashboardPage />;
  return <WorkspaceOverview />;
}

function WorkspaceOverview() {
  const summaryQuery = useAPSummary();
  const exceptionsQuery = useAPExceptionQueue({ limit: 1 });
  const approvalsQuery = usePendingApprovals();
  const agingQuery = useAPAging();
  const documentSummary = useDocumentSummary();
  const { documents } = useDocuments();

  const summary = summaryQuery.data;
  const currency = summary?.currency ?? agingQuery.data?.currency ?? "";
  const openExceptions = exceptionsQuery.data?.page?.total;
  const pendingApprovals = Array.isArray(approvalsQuery.data) ? approvalsQuery.data.length : undefined;
  const needsReview = documentSummary.data?.needs_attention;

  const bucketOf = (names: string[]) =>
    (agingQuery.data?.buckets ?? [])
      .filter((b) => names.includes(b.bucket))
      .reduce((sum, b) => sum + (b.amount ?? 0), 0);
  const snapshot = [
    { label: "Current", amount: bucketOf(["current"]) },
    { label: "1–30 days", amount: bucketOf(["1_30"]) },
    { label: "31–60 days", amount: bucketOf(["31_60"]) },
    { label: "61+ days", amount: bucketOf(["61_90", "90_plus"]) },
  ];

  return (
    <>
      <div className="sk-canvas sk-canvas--wq sk-desktop-only-block">
        <div className="sk-desktop-only">
          <PageHeading eyebrow="WORKSPACE" title="Workspace overview" />
        </div>

        <div className="sk-desktop-only">
          <div className="sk-kpis">
            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Needs review</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{needsReview === undefined ? "—" : compact(needsReview)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                  <span className="sk-i">rule</span>
                </div>
              </div>
              <div className="sk-kpi-foot"><span>Current workspace</span></div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Open exceptions</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{openExceptions === undefined ? "—" : compact(openExceptions)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                  <span className="sk-i">priority_high</span>
                </div>
              </div>
              <div className="sk-kpi-foot"><span>Requires triage</span></div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Open invoices</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{summary ? compact(summary.open_invoices) : "—"}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">receipt_long</span></div>
              </div>
              <div className="sk-kpi-foot"><span>Awaiting payment</span></div>
            </div>

            <div className="sk-card">
              <div className="sk-kpi-top">
                <div>
                  <span className="sk-kpi-label">Pending approvals</span>
                  <div className="sk-kpi-value">
                    <span className="sk-amount-lg">{pendingApprovals === undefined ? "—" : compact(pendingApprovals)}</span>
                  </div>
                </div>
                <div className="sk-kpi-icon"><span className="sk-i">verified</span></div>
              </div>
              <div className="sk-kpi-foot"><span>In review</span></div>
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

            <section className="sk-card sk-snapshot-card" aria-label={`Aging snapshot${currency ? `, ${currency}` : ""}`}>
              <div className="sk-chart-title">Aging snapshot{currency ? ` · ${currency}` : ""}</div>
              {agingQuery.isLoading ? (
                <div className="sk-skeleton" style={{ height: 96 }} />
              ) : agingQuery.isError ? (
                <div className="sk-chart-empty">Aging could not be loaded.</div>
              ) : (
                <dl className="sk-snapshot-grid">
                  {snapshot.map((b) => (
                    <div key={b.label}>
                      <dt>{b.label}</dt>
                      <dd>{currency ? money(b.amount, currency) : "—"}</dd>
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
