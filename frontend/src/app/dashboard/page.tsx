"use client";

import Link from "next/link";
import { useState } from "react";
import ReconciliationSummaryCard from "@/components/stitch/ReconciliationSummaryCard";
import { MobileActionBar } from "@/components/stitch/MobileChrome";
import { BoardHero } from "@/components/boards/BoardKit";
import { V3Icon, SummaryCard, type SummaryTone } from "@/components/v3";
import { useAppStore } from "@/store/useAppStore";
import PersonalDashboardPage from "./personal/page";
import { useDocuments, useDocumentSummary } from "@/hooks/useDocuments";
import { useAPAging, useAPExceptionQueue, useAPSummary } from "@/hooks/useAP";
import { usePendingApprovals } from "@/hooks/useApprovalsInsightsPO";
// One financial formatter for every AP surface (`src/lib/money.ts`); an
// unreported currency is labelled, never guessed as USD.
import { CURRENCY_NOT_REPORTED, money } from "@/lib/money";
import { finiteNumber, isRecord } from "@/lib/response-validation";
import { pendingApprovalSummary, sumAging, validateAgingPayload } from "@/lib/apDashboardData";
import { buildOverviewCards, type OverviewRead } from "@/lib/v3Overview";
import { resolveReportRange } from "@/lib/reportsView";
import { ApSetupChecklist } from "@/components/stitch/ap/ApSetupChecklist";

/** The four overview reads as the launchpad model expects them. */
function asOverviewRead(query: { status: string; data?: unknown }): OverviewRead<unknown> {
  if (query.status === "pending" || query.status === "loading") return { status: "loading" };
  if (query.status === "error") return { status: "error" };
  return { status: "ready", value: query.data };
}

/**
 * HOME-01 card treatment — registry glyph + semantic tone, one per card in the
 * approved order. Values come from `buildOverviewCards`; this table only picks
 * the drawing and the colour the board assigns to each card.
 */
const OVERVIEW_CARD_VISUAL: Record<string, { icon: string; tone: SummaryTone }> = {
  invoices_to_review: { icon: "document", tone: "info" },
  exceptions: { icon: "warning", tone: "error" },
  approvals_pending: { icon: "clock", tone: "warning" },
  receipts_required: { icon: "cube", tone: "violet" },
  approved_unpaid: { icon: "wallet", tone: "success" },
  processing: { icon: "clock", tone: "info" },
};

/** The two approved illustrative chart series (HOME-01 · labelled as such). */
const STATUS_SERIES = [
  { label: "New", value: 62, colour: "#234ddb" },
  { label: "Review", value: 96, colour: "#107d63" },
  { label: "Hold", value: 34, colour: "#7c5bd0" },
  { label: "Ready", value: 78, colour: "#a56a0a" },
  { label: "Done", value: 22, colour: "#b4233d" },
];
const DUE_SERIES = [
  { label: "Current", value: 60, colour: "#234ddb" },
  { label: "1–30", value: 92, colour: "#107d63" },
  { label: "31–60", value: 38, colour: "#7c5bd0" },
  { label: "61–90", value: 76, colour: "#a56a0a" },
  { label: "90+", value: 22, colour: "#b4233d" },
];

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
  // Overview filters (HOME-01 F1/F2) scope the summary cards only; the live
  // queue lanes keep their own filters. Values flow through the authoritative
  // summary contract (date_from / date_to / currency).
  const [rangeFilter, setRangeFilter] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("");

  // The range preset resolves against today, so the summary request carries the
  // exact bounds the user chose instead of an unfiltered read.
  const rangeBounds = rangeFilter
    ? resolveReportRange(rangeFilter as "this_month" | "last_30", new Date().toISOString().slice(0, 10))
    : { from: null, to: null };
  const summaryQuery = useAPSummary({
    ...(rangeBounds.from ? { date_from: rangeBounds.from } : {}),
    ...(rangeBounds.to ? { date_to: rangeBounds.to } : {}),
    ...(currencyFilter ? { currency: currencyFilter } : {}),
  });
  const exceptionsQuery = useAPExceptionQueue({ limit: 1 });
  const approvalsQuery = usePendingApprovals();
  const agingQuery = useAPAging();
  const documentSummary = useDocumentSummary();
  const { documents } = useDocuments();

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
  // HOME-01 six-card launchpad. The model owns the card order, the states and
  // the per-currency rule; the markup only renders what it returns.
  const overviewCards = buildOverviewCards({
    summary: asOverviewRead(summaryQuery),
    exceptions: asOverviewRead(exceptionsQuery),
    approvals: asOverviewRead(approvalsQuery),
    documentSummary: asOverviewRead(documentSummary),
  });
  const usage = user?.usage;
  const usageLimit = finiteNumber(usage?.limit);
  const usageUsed = finiteNumber(usage?.used);
  const usagePct = usageLimit && usageLimit > 0 && usageUsed !== null ? Math.min(100, Math.max(0, (usageUsed / usageLimit) * 100)) : null;
  const limitReached = Boolean(usage?.limit_reached);

  const cards = overviewCards.map((card) => {
    const visual = OVERVIEW_CARD_VISUAL[card.id] ?? { icon: "document", tone: "neutral" as SummaryTone };
    const figure = card.amount ?? (card.count === null ? "—" : compact(card.count));
    const unavailable = card.state === "error" || card.state === "unavailable";
    return (
      <SummaryCard
        key={card.id}
        label={card.label}
        value={figure}
        tone={visual.tone}
        icon={visual.icon}
        href={card.href ?? undefined}
        unavailable={unavailable}
        note={unavailable ? card.note : undefined}
      />
    );
  });

  return (
    <>
      {/* ── HOME-01 desktop composition (1440 reference) ─────────────── */}
      <div className="sk-canvas sk-canvas--wq">
        <BoardHero
          title="Finance overview"
          subtitle="A clear view of what needs your attention today."
          titleId="overview-title"
          action={{ label: "Open Work Queue", href: "/dashboard/work-queue" }}
        />

        <div className="v3-filter-row" role="group" aria-label="Overview filters">
          <div className="v3-filter">
            <label htmlFor="ov-range" className="v3-filter-label">Date range</label>
            <div className="v3-control">
              <span className="v3-control-tile" aria-hidden="true">
                <V3Icon name="calendar" size="sm" />
              </span>
              <select id="ov-range" className="v3-control-select" value={rangeFilter} onChange={(e) => setRangeFilter(e.target.value)}>
                <option value="">All time</option>
                <option value="this_month">This month</option>
                <option value="last_30">Last 30 days</option>
              </select>
              <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
            </div>
          </div>
          <div className="v3-filter">
            <label htmlFor="ov-currency" className="v3-filter-label">Currency</label>
            <div className="v3-control">
              <span className="v3-control-tile" aria-hidden="true">
                <V3Icon name="wallet" size="sm" />
              </span>
              <select id="ov-currency" className="v3-control-select" value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)}>
                <option value="">All currencies</option>
                {summaryCurrencies.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <span className="v3-control-caret" aria-hidden="true"><V3Icon name="chevron-down" size="sm" /></span>
            </div>
          </div>
        </div>

        <div className="v3-summary-grid">{cards}</div>

        <div className="v3-chart-row">
          <section className="v3-chart-card" aria-label="Invoices by status">
            <div className="v3-chart-head">
              <h2 className="v3-chart-title">Invoices by status</h2>
              <p className="v3-chart-sub">Illustrative series · no live values</p>
            </div>
            <V3BarSeries series={STATUS_SERIES} />
          </section>
          <section className="v3-chart-card" aria-label="Balance by due band">
            <div className="v3-chart-head">
              <h2 className="v3-chart-title">Balance by due band</h2>
              <p className="v3-chart-sub">Illustrative series · no live values</p>
            </div>
            <V3BarSeries series={DUE_SERIES} />
          </section>
        </div>

        {/* Approved footer action bar (desktop) */}
        <div className="v3-page-footerbar">
          <Link href="/dashboard/purchase-orders?view=receipts" className="v3-footer-link">Review receipt gaps</Link>
          <Link href="/dashboard/insights" className="v3-footer-link">View AP insights</Link>
          <Link href="/dashboard/upload" className="v3-btn v3-btn--secondary">Upload invoice</Link>
        </div>

        {/* Below the approved fold: the secondary overview cards keep their
            authoritative reads and their honest unavailable states. */}
        <div className="v3-below-fold">
          <section className="v3-section-card" aria-label="Aging snapshot">
            <h2 className="v3-chart-title">Aging snapshot · {agingCurrency ?? CURRENCY_NOT_REPORTED}</h2>
            {agingQuery.isLoading ? (
              <div className="sk-skeleton" style={{ height: 96 }} />
            ) : agingQuery.isError || agingMalformed ? (
              <div className="v3-chart-empty">Aging could not be loaded.</div>
            ) : (
              <dl className="v3-snapshot-grid">
                {snapshot.map((b) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>{money(b.amount, agingCurrency)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          {/* AP setup checklist — only rendered while the workspace still needs
              approval setup, driven by the authoritative readiness read. */}
          <ApSetupChecklist />

          <section className="v3-section-card" aria-label="Needs attention">
            <h2 className="v3-chart-title">Needs attention</h2>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Work Queue</div>
                <div className="sk-attention-sub">Review incoming documents ({needsReview === undefined ? "—" : compact(needsReview)})</div>
              </div>
              <Link href="/dashboard/work-queue" className="v3-btn v3-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Exceptions</div>
                <div className="sk-attention-sub">Open exception queue ({openExceptions === undefined ? "—" : compact(openExceptions)})</div>
              </div>
              <Link href="/dashboard/ap/exceptions" className="v3-btn v3-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Approvals</div>
                <div className="sk-attention-sub">{approvalAuthorityNote} ({pendingApprovals === undefined ? "—" : compact(pendingApprovals)})</div>
              </div>
              <Link href="/dashboard/approvals" className="v3-btn v3-btn--secondary">Open</Link>
            </div>
            <div className="sk-attention-row">
              <div>
                <div className="sk-attention-title">Document activity</div>
                <div className="sk-attention-sub">
                  Completed {completedDocs === undefined ? "—" : compact(completedDocs)} · Processing{" "}
                  {processingDocs === undefined ? "—" : compact(processingDocs)}
                </div>
              </div>
              <Link href="/dashboard/history" className="v3-btn v3-btn--secondary">Open history</Link>
            </div>
          </section>

          <ReconciliationSummaryCard />

          <section className="v3-section-card" aria-label="Plan usage">
            <h2 className="v3-chart-title">Monthly usage</h2>
            {usageLimit !== null && usageUsed !== null ? (
              <>
                <div className="sk-attention-sub">
                  {compact(usageUsed)} / {compact(usageLimit)} documents · Plan {user?.plan ?? "—"}
                </div>
                <div aria-hidden="true" style={{ height: 6, borderRadius: 999, background: "var(--v3-border-soft)", overflow: "hidden" }}>
                  <div style={{ width: `${usagePct ?? 0}%`, height: "100%", borderRadius: 999, background: limitReached ? "var(--v3-error-fg)" : "var(--v3-primary)" }} />
                </div>
                <div className="sk-attention-row">
                  <div>
                    <div className="sk-attention-title">{limitReached ? "Monthly limit reached" : "Plan limits"}</div>
                    <div className="sk-attention-sub">
                      {limitReached ? "New AI processing is paused until the plan changes." : "View entitlement limits and plan options."}
                    </div>
                  </div>
                  <Link href="/dashboard/billing" className="v3-btn v3-btn--secondary">
                    {limitReached ? "Upgrade plan" : "View plan"}
                  </Link>
                </div>
              </>
            ) : (
              <div className="sk-attention-sub">Usage is not reported for this workspace.</div>
            )}
          </section>

          {documents.length > 0 ? (
            <section className="v3-section-card" aria-label="Recent documents">
              <h2 className="v3-chart-title">Recent documents</h2>
              {documents.slice(0, 5).map((doc) => (
                <div className="sk-attention-row" key={doc.id}>
                  <div>
                    <div className="sk-attention-title">{doc.vendor_name ?? doc.document_number ?? doc.id}</div>
                    <div className="sk-attention-sub">{doc.document_number ?? doc.status}</div>
                  </div>
                  <Link href={`/dashboard/document/${doc.id}`} className="v3-btn v3-btn--secondary">Open</Link>
                </div>
              ))}
            </section>
          ) : null}
        </div>

      </div>

      {/* Approved mobile contextual action bar (fixed above the bottom nav) */}
      <MobileActionBar primary={{ label: "Open Work Queue", href: "/dashboard/work-queue" }} />
    </>
  );
}

/** Illustrative bar series — the approved board marks it "no live values". */
function V3BarSeries({ series }: { series: { label: string; value: number; colour: string }[] }) {
  const max = Math.max(...series.map((s) => s.value), 1);
  return (
    <div className="v3-bars" role="img" aria-label="Illustrative bar series, no live values">
      {series.map((s) => (
        <div className="v3-bar" key={s.label}>
          <span className="v3-bar-fill" style={{ height: `${Math.round((s.value / max) * 72)}px`, background: s.colour }} />
          <span className="v3-bar-label">{s.label}</span>
        </div>
      ))}
    </div>
  );
}
