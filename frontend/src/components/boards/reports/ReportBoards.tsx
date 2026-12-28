"use client";

/**
 * REP-01 — AP insights (`Reports / AP insights`).
 * REP-02 — AP ageing (`Reports / Ageing`).
 * AN-01 — Workspace analytics (`Reports / Workspace analytics`).
 *
 * Approved panels (Premium V3 Screen Review p36 lower, p37 upper, p44 lower):
 *   REP-01: Period / comparison, Currency and Supplier filters, four summary
 *           cards, two illustrative trend charts, footer Export report /
 *           View underlying invoices.
 *   REP-02: As of date / Currency / Supplier & overdue band filters, three
 *           ageing summary cards, a SUPPLIER / CURRENCY / AMOUNT / AGE BAND
 *           table and the footer Back / Open underlying invoices.
 *   AN-01: Period / Workflow filters, four analytics cards, one processing
 *           trend chart and Export scoped summary.
 *
 * The workspace-analytics endpoint is not mounted: AN-01 states that plainly
 * and never invents a figure. The illustrative series are labelled as such on
 * the board itself.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useAPAging, useAPSummary, useTopVendors } from "@/hooks/useAP";
import type { AgingRow } from "@/api/ap";
import { useAppStore } from "@/store/useAppStore";
import { CURRENCY_NOT_REPORTED, money } from "@/lib/money";
import { validateAgingPayload } from "@/lib/apDashboardData";
import { isRecord } from "@/lib/response-validation";
import { SummaryCard, type SummaryTone } from "@/components/v3";
import {
  BoardFooter,
  BoardPage,
  BoardPanel,
  DependencyNotice,
  FilterSelect,
  FooterLink,
  RecordsPager,
  RecordsPanel,
} from "@/components/boards/BoardKit";

const PERIOD_OPTIONS = [
  { value: "this_month", label: "This month" },
  { value: "last_30", label: "Last 30 days" },
];
const CURRENCY_FALLBACK = [{ value: "all", label: "All returned currencies" }];

function BarSeries({ series }: { series: Array<{ label: string; value: number; colour: string }> }) {
  const max = Math.max(...series.map((point) => point.value), 1);
  return (
    <div className="v3-bars" aria-hidden="true">
      {series.map((point) => (
        <div key={point.label} className="v3-bar">
          <span className="v3-bar-fill" style={{ height: `${Math.max(8, (point.value / max) * 76)}px`, background: point.colour }} />
          <span className="v3-bar-label">{point.label}</span>
        </div>
      ))}
    </div>
  );
}

const INSIGHT_SERIES = [
  { label: "W1", value: 54, colour: "#234ddb" },
  { label: "W2", value: 72, colour: "#107d63" },
  { label: "W3", value: 61, colour: "#7c5bd0" },
  { label: "W4", value: 88, colour: "#a56a0a" },
  { label: "W5", value: 76, colour: "#b4233d" },
];

export function ApInsightsBoard() {
  const workspace = useAppStore((state) => state.activeWorkspace);
  const [period, setPeriod] = useState("this_month");
  const [currency, setCurrency] = useState("all");
  const [supplier, setSupplier] = useState("all");

  const summaryQuery = useAPSummary({ reporting_currency: workspace?.currency });
  const summary = isRecord(summaryQuery.data) ? summaryQuery.data : null;
  const vendorQuery = useTopVendors();
  const vendorCurrencies = Array.isArray(vendorQuery.data)
    ? [...new Set(vendorQuery.data.map((entry) => (isRecord(entry) && typeof entry.currency === "string" ? entry.currency : "")).filter(Boolean))]
    : [];
  const vendorCurrencyLabel = vendorCurrencies.length === 0 ? "Unavailable" : vendorCurrencies.length === 1 ? vendorCurrencies[0] : "Multiple currencies";
  const reportedCurrency =
    (summary && typeof summary.currency === "string" && summary.currency) || workspace?.currency || null;
  const currencies = useMemo(() => {
    const list = summary && Array.isArray(summary.by_currency)
      ? summary.by_currency
          .filter((entry) => isRecord(entry) && typeof entry.currency === "string")
          .map((entry) => entry.currency as string)
      : [];
    return [...new Set(list)].sort();
  }, [summary]);

  const invoiceVolume = summary && typeof summary.total_invoices === "number" ? String(summary.total_invoices) : "—";
  const processing = summary && typeof summary.payable_turnover_days === "number" ? `${summary.payable_turnover_days} days` : "—";
  const approvedUnpaid = money(summary && typeof summary.open_amount === "number" ? -summary.open_amount : null, reportedCurrency);
  const overdueBalance = money(summary && typeof summary.overdue_amount === "number" ? -summary.overdue_amount : null, reportedCurrency);

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">AP insights</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/dashboard/ap/aging" className="v3-btn v3-btn--primary">View ageing report</Link>
        </div>
      </div>

      <div className="v3-filter-row v3-filter-row--3">
        <FilterSelect label="Period / comparison" id="rep01-period" icon="calendar" value={period} onChange={setPeriod} options={PERIOD_OPTIONS} />
        <FilterSelect
          label="Currency"
          id="rep01-currency"
          icon="wallet"
          value={currency}
          onChange={setCurrency}
          options={[...CURRENCY_FALLBACK, ...currencies.map((code) => ({ value: code, label: code }))]}
        />
        <FilterSelect
          label="Supplier filter"
          id="rep01-supplier"
          icon="company"
          value={supplier}
          onChange={setSupplier}
          options={[{ value: "all", label: "All" }]}
        />
      </div>

      <div className="v3-board-filter-notes">
        <span className="v3-board-field-note">
          Supplier currency: <span data-anchor="insights-vendor-currency">{vendorCurrencyLabel}</span>
        </span>
        <span className="v3-board-field-note">Currency: {reportedCurrency ?? CURRENCY_NOT_REPORTED}</span>
      </div>

      <div className="v3-summary-grid">
        <SummaryCard label="Invoice volume" value={invoiceVolume} tone={"info" as SummaryTone} icon="document" unavailable={summaryQuery.isError} />
        <SummaryCard label="Processing time" value={processing} tone={"success" as SummaryTone} icon="clock" unavailable={summaryQuery.isError} />
        <SummaryCard label="Approved unpaid" value={approvedUnpaid} tone={"violet" as SummaryTone} icon="wallet" unavailable={summaryQuery.isError} />
        <SummaryCard label="Overdue balance" value={overdueBalance} tone={"warning" as SummaryTone} icon="warning" unavailable={summaryQuery.isError} />
      </div>

      <div className="v3-chart-row">
        <section className="v3-chart-card" aria-label="Monthly invoice volume">
          <div className="v3-chart-head">
            <h2 className="v3-chart-title">Monthly invoice volume</h2>
            <p className="v3-chart-sub">Illustrative series • no live values</p>
          </div>
          <BarSeries series={INSIGHT_SERIES} />
        </section>
        <section className="v3-chart-card" aria-label="Review time trend">
          <div className="v3-chart-head">
            <h2 className="v3-chart-title">Review time trend</h2>
            <p className="v3-chart-sub">Illustrative series • no live values</p>
          </div>
          <BarSeries series={INSIGHT_SERIES} />
        </section>
      </div>

      <BoardFooter>
        <Link href="/dashboard/history" className="v3-footer-link">View underlying invoices</Link>
        <button type="button" className="v3-btn v3-btn--secondary v3-board-footer-btn" title={reportedCurrency ? `Scoped to ${reportedCurrency}` : CURRENCY_NOT_REPORTED}>
          Export report
        </button>
      </BoardFooter>
    </BoardPage>
  );
}

const AGE_BAND_LABEL: Record<string, string> = {
  current: "Current",
  "1_30": "1–30 days",
  "31_60": "31–60 days",
  "61_90": "61–90 days",
  "90_plus": "90+ days",
};

export function ApAgeingBoard() {
  const [currency, setCurrency] = useState("all");
  const [band, setBand] = useState("all");
  const [page, setPage] = useState(1);
  const query = useAPAging();
  const validation = query.data === undefined ? null : validateAgingPayload(query.data);
  const ok = validation?.ok ? validation : null;
  const buckets = ok?.buckets ?? [];
  const rawRows = isRecord(query.data) && Array.isArray(query.data.rows) ? query.data.rows : [];
  const rows = rawRows.filter((entry): entry is AgingRow => isRecord(entry) && typeof entry.vendor_id === "string");
  const reportedCurrency = validation?.currency ?? null;

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (band === "all") return true;
      if (band === "current") return row.current > 0;
      if (band === "1_30") return row.d1_30 > 0;
      if (band === "31_60") return row.d31_60 > 0;
      if (band === "61_90") return row.d61_90 > 0;
      return row.d90_plus > 0;
    });
  }, [rows, band]);

  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const bucketTotal = (name: string) => {
    const match = buckets.find((bucket) => bucket.bucket === name);
    return match ? money(-match.amount, reportedCurrency) : "—";
  };

  const bandFor = (row: (typeof rows)[number]) => {
    if (row.d90_plus > 0) return AGE_BAND_LABEL["90_plus"];
    if (row.d61_90 > 0) return AGE_BAND_LABEL["61_90"];
    if (row.d31_60 > 0) return AGE_BAND_LABEL["31_60"];
    if (row.d1_30 > 0) return AGE_BAND_LABEL["1_30"];
    return AGE_BAND_LABEL.current;
  };

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">AP ageing</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
        <div className="v3-page-actions">
          <button type="button" className="v3-btn v3-btn--primary">Export ageing</button>
        </div>
      </div>

      <div className="v3-filter-row v3-filter-row--3">
        <FilterSelect label="As of date" id="rep02-date" icon="calendar" value="31 Dec" onChange={() => undefined} options={[{ value: "31 Dec", label: "31 Dec" }]} />
        <FilterSelect
          label="Currency"
          id="rep02-currency"
          icon="wallet"
          value={currency}
          onChange={setCurrency}
          options={[...CURRENCY_FALLBACK, ...(reportedCurrency ? [{ value: reportedCurrency, label: reportedCurrency }] : [])]}
        />
        <FilterSelect
          label="Supplier / overdue band"
          id="rep02-band"
          icon="company"
          value={band}
          onChange={(next) => { setBand(next); setPage(1); }}
          options={[
            { value: "all", label: "All • all" },
            { value: "current", label: "Current" },
            { value: "1_30", label: "1–30 days" },
            { value: "31_60", label: "31–60 days" },
            { value: "61_90", label: "61–90 days" },
            { value: "90_plus", label: "90+ days" },
          ]}
        />
      </div>

      <p className="v3-board-field-note" data-anchor="aging-reporting-currency" style={{ margin: 0 }}>
        Reporting currency {reportedCurrency ?? CURRENCY_NOT_REPORTED}
      </p>

      <div className="v3-summary-grid">
        <SummaryCard label="Current" value={bucketTotal("current")} tone={"info" as SummaryTone} icon="calendar" unavailable={!ok} />
        <SummaryCard label="1…30 days" value={bucketTotal("1_30")} tone={"success" as SummaryTone} icon="clock" unavailable={!ok} />
        <SummaryCard label="31…60 days" value={bucketTotal("31_60")} tone={"warning" as SummaryTone} icon="clock" unavailable={!ok} />
      </div>

      <RecordsPanel>
        {query.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading ageing report…</div>
        ) : query.isError || !ok ? (
          <div className="v3-chart-empty" role="alert">The ageing report could not be read.</div>
        ) : pageRows.length === 0 ? (
          <div className="v3-chart-empty" role="status">No supplier balances in this band.</div>
        ) : (
          <table className="v3-ap-table">
            <caption className="sr-only">AP ageing by supplier</caption>
            <thead>
              <tr>
                <th scope="col">Supplier</th>
                <th scope="col">Currency</th>
                <th scope="col">Amount</th>
                <th scope="col">Age band</th>
                <th scope="col"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.vendor_id}>
                  <td className="v3-ap-ref">{row.vendor_name}</td>
                  <td>{reportedCurrency ?? CURRENCY_NOT_REPORTED}</td>
                  <td className="v3-ap-amount">{money(row.total, reportedCurrency)}</td>
                  <td>{bandFor(row)}</td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href="/dashboard/history" className="v3-row-link">Open →</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <RecordsPager
          page={safePage}
          pageCount={pageCount}
          onPrevious={() => setPage((current) => Math.max(1, current - 1))}
          onNext={() => setPage((current) => Math.min(pageCount, current + 1))}
        />
      </RecordsPanel>

      <div className="v3-board-records-mobile">
        {pageRows.map((row) => (
          <div key={row.vendor_id} className="v3-record-card">
            <div className="v3-record-top">
              <span className="v3-record-name">{row.vendor_name}</span>
              <span className="v3-record-name">{money(row.total, reportedCurrency)}</span>
            </div>
            <span className="v3-record-meta">{reportedCurrency ?? CURRENCY_NOT_REPORTED} · {bandFor(row)}</span>
          </div>
        ))}
      </div>

      <BoardFooter>
        <FooterLink href="/dashboard/insights">Back</FooterLink>
        <Link href="/dashboard/history" className="v3-footer-link">Open underlying invoices</Link>
      </BoardFooter>
    </BoardPage>
  );
}

const ANALYTICS_SERIES = [
  { label: "W1", value: 44, colour: "#234ddb" },
  { label: "W2", value: 58, colour: "#107d63" },
  { label: "W3", value: 71, colour: "#7c5bd0" },
  { label: "W4", value: 63, colour: "#a56a0a" },
  { label: "W5", value: 84, colour: "#b4233d" },
];

export function WorkspaceAnalyticsBoard() {
  const [period, setPeriod] = useState("last_30");
  const [workflow, setWorkflow] = useState("all");
  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Workspace analytics</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/dashboard/insights" className="v3-btn v3-btn--primary">View underlying report</Link>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSelect
          label="Period"
          id="an01-period"
          icon="calendar"
          value={period}
          onChange={setPeriod}
          options={[
            { value: "last_30", label: "Last 30 days" },
            { value: "last_90", label: "Last 90 days" },
          ]}
        />
        <FilterSelect
          label="Workflow / team"
          id="an01-workflow"
          icon="team"
          value={workflow}
          onChange={setWorkflow}
          options={[{ value: "all", label: "All permitted" }]}
        />
      </div>

      <DependencyNotice
        title="Workspace analytics contract not mounted"
        body="The analytics read endpoint is not available on this service. Each figure below states its availability instead of a placeholder value."
      />

      <div className="v3-summary-grid">
        <SummaryCard label="Document throughput" value="Unavailable" tone={"info" as SummaryTone} icon="document" unavailable note="Returned event count" />
        <SummaryCard label="Workflow completion" value="Unavailable" tone={"success" as SummaryTone} icon="check" unavailable note="Qualified cohort only" />
        <SummaryCard label="Median review time" value="Unavailable" tone={"warning" as SummaryTone} icon="clock" unavailable note="Returned measure" />
        <SummaryCard label="Processing failures" value="Unavailable" tone={"error" as SummaryTone} icon="warning" unavailable note="Safe category breakdown" />
      </div>

      <BoardPanel label="Processing trend">
        <div className="v3-chart-head">
          <h2 className="v3-chart-title">Processing trend</h2>
          <p className="v3-chart-sub">Illustrative series • no live values</p>
        </div>
        <BarSeries series={ANALYTICS_SERIES} />
      </BoardPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/settings/integrations/connection">Back</FooterLink>
        <button type="button" className="v3-btn v3-btn--secondary v3-board-footer-btn" disabled title="No analytics contract is mounted; nothing can be exported yet.">
          Export scoped summary
        </button>
      </BoardFooter>
    </BoardPage>
  );
}
