"use client";

import Link from "next/link";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";
import PageHeading from "@/components/stitch/PageHeading";
import { useAPAging, useAPSummary } from "@/hooks/useAP";
// One financial formatter for every AP surface (`src/lib/money.ts`). An
// unreported currency is labelled, never guessed as USD.
import type { AgingBucket } from "@/api/ap";
import { compactMoney, CURRENCY_NOT_REPORTED, money } from "@/lib/money";
import { finiteNumber, isRecord, recordArray } from "@/lib/response-validation";

/**
 * AP Overview — Kevin's Consistent Customer Desktop p5.
 *
 * Every figure comes from the authoritative AP contracts: the summary for the
 * KPI strip and the monthly billed/paid movement, the aging endpoint for the
 * snapshot. No illustrative value from the design is reproduced, no
 * outstanding-balance history is invented, and nothing is summed across
 * currencies (the summary is already in the workspace reporting currency and
 * says so).
 */
/** Integer counts only — never money. */
const count = (value: number) =>
  Number.isFinite(value) ? new Intl.NumberFormat("en-GB").format(value) : "—";

const TABS = [
  { label: "Overview", href: "/dashboard/ap?view=overview", key: "overview" },
  { label: "Aging", href: "/dashboard/ap/aging", key: "aging" },
  { label: "Exceptions", href: "/dashboard/ap/exceptions", key: "exceptions" },
  { label: "Payments", href: "/dashboard/ap/payments", key: "payments" },
] as const;

export default function APOverviewStitch() {
  const summaryQuery = useAPSummary();
  const agingQuery = useAPAging();
  const summaryValue = isRecord(summaryQuery.data) ? summaryQuery.data : null;
  const agingValue = isRecord(agingQuery.data) ? agingQuery.data : null;
  const currency = (typeof summaryValue?.currency === "string" ? summaryValue.currency : null)
    ?? (typeof agingValue?.currency === "string" ? agingValue.currency : null)
    ?? null;

  // `payables_by_month` is the monthly billed and paid movement of invoices
  // dated in that month (APDashboardService), not a historical balance. A
  // malformed or partial point is a read failure, never a zero bar.
  const monthRows = recordArray<{ month?: string; billed?: number; paid?: number }>(summaryValue?.payables_by_month);
  const monthsMalformed =
    !summaryQuery.isLoading && !summaryQuery.isError && summaryQuery.data !== undefined &&
    (summaryValue === null || (summaryValue.payables_by_month !== undefined && monthRows === null));
  const series = (monthRows ?? []).flatMap((m) => {
    const billed = finiteNumber(m.billed);
    const paid = finiteNumber(m.paid);
    if (typeof m.month !== "string" || billed === null || paid === null) return [];
    return [{ month: m.month, billed, paid }];
  });
  const bucketRows = recordArray<AgingBucket>(agingValue?.buckets);
  const agingMalformed =
    !agingQuery.isLoading && !agingQuery.isError && agingQuery.data !== undefined &&
    (agingValue === null || bucketRows === null);
  const bucketSum = (names: AgingBucket["bucket"][]) => {
    let total = 0;
    for (const name of names) {
      const matches = (bucketRows ?? []).filter((b) => b.bucket === name);
      if (!matches.length) return null;
      for (const b of matches) {
        const amount = finiteNumber(b.amount);
        if (amount === null) return null;
        total += amount;
      }
    }
    return total;
  };
  const snapshot = [
    { label: "Current", amount: bucketSum(["current"]) },
    { label: "1–30 days", amount: bucketSum(["1_30"]) },
    { label: "31–60 days", amount: bucketSum(["31_60"]) },
    { label: "61+ days", amount: bucketSum(["61_90", "90_plus"]) },
  ];

  return (
    <div className="sk-canvas sk-canvas--wq">
      <div className="sk-desktop-only">
        <PageHeading eyebrow="FINANCE WORKSPACE" title="AP Overview" />
      </div>

      <div className="sk-desktop-only">
        <div className="sk-tabs" role="tablist" aria-label="Accounts payable">
          <div className="sk-tab-group sk-tab-group--4">
            {TABS.map((t) => (
              <Link
                key={t.key}
                href={t.href}
                role="tab"
                aria-selected={t.key === "overview"}
                className={`sk-tab${t.key === "overview" ? " sk-tab--active" : ""}`}
              >
                {t.label}
              </Link>
            ))}
          </div>
        </div>

        <div className="sk-kpis">
          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open payables</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{summaryValue ? money(summaryValue.open_amount, currency) : "—"}</span>
                </div>
              </div>
              <div className="sk-kpi-icon"><span className="sk-i">account_balance_wallet</span></div>
            </div>
            <div className="sk-kpi-foot"><span>{`${currency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span></div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Overdue balance</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{summaryValue ? money(summaryValue.overdue_amount, currency) : "—"}</span>
                </div>
              </div>
              <div className="sk-kpi-icon" style={{ background: "var(--sk-warning-bg)", color: "var(--sk-warning-text)" }}>
                <span className="sk-i">timeline</span>
              </div>
            </div>
            <div className="sk-kpi-foot"><span>{`${currency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span></div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open invoices</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{summaryValue ? count(Number(summaryValue.open_invoices)) : "—"}</span>
                </div>
              </div>
              <div className="sk-kpi-icon"><span className="sk-i">receipt_long</span></div>
            </div>
            <div className="sk-kpi-foot"><span>Current workspace</span></div>
          </div>

          <div className="sk-card">
            <div className="sk-kpi-top">
              <div>
                <span className="sk-kpi-label">Open vendors</span>
                <div className="sk-kpi-value">
                  <span className="sk-amount-lg">{summaryValue ? count(Number(summaryValue.open_vendors)) : "—"}</span>
                </div>
              </div>
              <div className="sk-kpi-icon"><span className="sk-i">domain</span></div>
            </div>
            <div className="sk-kpi-foot"><span>With a balance</span></div>
          </div>
        </div>

        <div className="sk-wq-row">
          <section className="sk-card sk-chart-card" aria-label={`Payables by month — billed and paid${currency ? `, ${currency}` : ""}`}>
            <div className="sk-chart-head">
              <div>
                <div className="sk-chart-title">Payables by month</div>
                <div className="sk-chart-legend">
                  <span className="sk-chart-dot sk-chart-dot--billed" aria-hidden="true" />
                  Billed
                  <span className="sk-chart-dot sk-chart-dot--paid" aria-hidden="true" />
                  Paid{currency ? ` · ${currency}` : ""}
                </div>
              </div>
              <span className="sk-chart-period">Monthly</span>
            </div>
            <div className="sk-chart-body">
              {summaryQuery.isLoading ? (
                <div className="sk-skeleton" style={{ height: "100%" }} />
              ) : summaryQuery.isError || monthsMalformed ? (
                <div className="sk-chart-empty">Payables history could not be loaded.</div>
              ) : series.length === 0 ? (
                <div className="sk-chart-empty">
                  No payables history yet. Monthly billed and paid totals appear once invoices are dated in a period.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e6ecf7" />
                    <XAxis dataKey="month" tick={{ fontSize: 8, fill: "#546484" }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fontSize: 8, fill: "#546484" }}
                      axisLine={false}
                      tickLine={false}
                      width={52}
                      tickFormatter={(v: number) => compactMoney(v, currency)}
                    />
                    <Area type="monotone" dataKey="billed" name="Billed" stroke="var(--sk-accent)" strokeWidth={2} fill="none" dot={{ r: 2.5, fill: "var(--sk-accent)" }} />
                    <Area type="monotone" dataKey="paid" name="Paid" stroke="var(--sk-success-text)" strokeWidth={2} fill="none" dot={{ r: 2.5, fill: "var(--sk-success-text)" }} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          <section className="sk-card sk-snapshot-card" aria-label={`Aging snapshot${currency ? `, ${currency}` : ""}`}>
            <div className="sk-chart-title">Aging snapshot{currency ? ` · ${currency}` : ""}</div>
            {agingQuery.isLoading ? (
              <div className="sk-skeleton" style={{ height: 96 }} />
            ) : agingQuery.isError || agingMalformed ? (
              <div className="sk-chart-empty">Aging could not be loaded.</div>
            ) : (
              <dl className="sk-snapshot-grid">
                {snapshot.map((b) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>{money(b.amount, currency)}</dd>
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
              <div className="sk-attention-title">Overdue invoices</div>
              <div className="sk-attention-sub">Review invoices past their due date</div>
            </div>
            <Link href="/dashboard/ap?view=invoices&status=overdue" className="sk-btn sk-btn--secondary">
              Review overdue
            </Link>
          </div>
          <div className="sk-attention-row">
            <div>
              <div className="sk-attention-title">Exceptions</div>
              <div className="sk-attention-sub">Resolve issues blocking invoices</div>
            </div>
            <Link href="/dashboard/ap/exceptions" className="sk-btn sk-btn--secondary">
              Triage
            </Link>
          </div>
        </section>
      </div>

      {/* ── Mobile composition (Consistent Customer Desktop p5, <1024px) ──
          The desktop stack above is the desktop-only column, so the phone
          composition is a sibling and owns its own markup — the same pattern
          Work Queue and Aging use. Figures and copy mirror the desktop one:
          same contracts, same currency rules, no separate state. */}
      <div className="sk-mobile-only">
        <div className="sk-mobile-head">
          <h1 className="sk-headline-md">AP Overview</h1>
        </div>

        <div className="sk-mobile-tabs" role="tablist" aria-label="Accounts payable">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              role="tab"
              aria-selected={t.key === "overview"}
              className={`sk-tab${t.key === "overview" ? " sk-tab--active" : ""}`}
            >
              {t.label}
            </Link>
          ))}
        </div>

        <section aria-label="Open payables" className="sk-card sk-mobile-kpi">
          <span className="sk-kpi-label">Open payables</span>
          <div className="sk-kpi-value">
            <span className="sk-amount-lg">{summaryValue ? money(summaryValue.open_amount, currency) : "—"}</span>
          </div>
          <div className="sk-kpi-foot"><span>{`${currency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span></div>
        </section>

        <section aria-label="Overdue balance" className="sk-card sk-mobile-kpi">
          <span className="sk-kpi-label">Overdue balance</span>
          <div className="sk-kpi-value">
            <span className="sk-amount-lg">{summaryValue ? money(summaryValue.overdue_amount, currency) : "—"}</span>
          </div>
          <div className="sk-kpi-foot"><span>{`${currency ?? CURRENCY_NOT_REPORTED} · reporting currency`}</span></div>
        </section>

        <div className="sk-mobile-kpi-pair">
          <section aria-label="Open invoices" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Open invoices</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{summaryValue ? count(Number(summaryValue.open_invoices)) : "—"}</span>
            </div>
            <div className="sk-kpi-foot"><span>Current workspace</span></div>
          </section>

          <section aria-label="Open vendors" className="sk-card sk-mobile-kpi">
            <span className="sk-kpi-label">Open vendors</span>
            <div className="sk-kpi-value">
              <span className="sk-amount-lg">{summaryValue ? count(Number(summaryValue.open_vendors)) : "—"}</span>
            </div>
            <div className="sk-kpi-foot"><span>With a balance</span></div>
          </section>
        </div>

        <section className="sk-card sk-chart-card" aria-label={`Payables by month — billed and paid${currency ? `, ${currency}` : ""}`}>
          <div className="sk-chart-head">
            <div>
              <div className="sk-chart-title">Payables by month</div>
              <div className="sk-chart-legend">
                <span className="sk-chart-dot sk-chart-dot--billed" aria-hidden="true" />
                Billed
                <span className="sk-chart-dot sk-chart-dot--paid" aria-hidden="true" />
                Paid{currency ? ` · ${currency}` : ""}
              </div>
            </div>
            <span className="sk-chart-period">Monthly</span>
          </div>
          <div className="sk-chart-body">
            {summaryQuery.isLoading ? (
              <div className="sk-skeleton" style={{ height: "100%" }} />
            ) : summaryQuery.isError || monthsMalformed ? (
              <div className="sk-chart-empty">Payables history could not be loaded.</div>
            ) : series.length === 0 ? (
              <div className="sk-chart-empty">
                No payables history yet. Monthly billed and paid totals appear once invoices are dated in a period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e6ecf7" />
                  <XAxis dataKey="month" tick={{ fontSize: 8, fill: "#546484" }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 8, fill: "#546484" }}
                    axisLine={false}
                    tickLine={false}
                    width={52}
                    tickFormatter={(v: number) => compactMoney(v, currency)}
                  />
                  <Area type="monotone" dataKey="billed" name="Billed" stroke="var(--sk-accent)" strokeWidth={2} fill="none" dot={{ r: 2.5, fill: "var(--sk-accent)" }} />
                  <Area type="monotone" dataKey="paid" name="Paid" stroke="var(--sk-success-text)" strokeWidth={2} fill="none" dot={{ r: 2.5, fill: "var(--sk-success-text)" }} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="sk-card sk-snapshot-card" aria-label={`Aging snapshot${currency ? `, ${currency}` : ""}`}>
          <div className="sk-chart-title">Aging snapshot{currency ? ` · ${currency}` : ""}</div>
          {agingQuery.isLoading ? (
            <div className="sk-skeleton" style={{ height: 96 }} />
          ) : agingQuery.isError || agingMalformed ? (
            <div className="sk-chart-empty">Aging could not be loaded.</div>
          ) : (
            <dl className="sk-snapshot-grid">
              {snapshot.map((b) => (
                <div key={b.label}>
                  <dt>{b.label}</dt>
                  <dd>{money(b.amount, currency)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="sk-card sk-attention-card" aria-label="Needs attention">
          <div className="sk-chart-title">Needs attention</div>
          <div className="sk-attention-row">
            <div>
              <div className="sk-attention-title">Overdue invoices</div>
              <div className="sk-attention-sub">Review invoices past their due date</div>
            </div>
            <Link href="/dashboard/ap?view=invoices&status=overdue" className="sk-btn sk-btn--secondary">
              Review overdue
            </Link>
          </div>
          <div className="sk-attention-row">
            <div>
              <div className="sk-attention-title">Exceptions</div>
              <div className="sk-attention-sub">Resolve issues blocking invoices</div>
            </div>
            <Link href="/dashboard/ap/exceptions" className="sk-btn sk-btn--secondary">
              Triage
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
