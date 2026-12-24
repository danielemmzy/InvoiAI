/**
 * Reports and Insights — the boundaries a reporting screen must not cross.
 *
 * Three reporting rules are enforced here rather than per screen:
 *
 * 1. **No invented figures.** A KPI or trend is rendered only when the contract
 *    returned it; a missing series is reported as unavailable, not drawn from a
 *    single point or from a point-in-time count.
 * 2. **Currency boundaries.** Amounts are totalled per currency. A mixed set is
 *    never converted or combined, and a currency the service did not report is
 *    labelled rather than assumed to be USD.
 * 3. **Overlapping categories are never summed.** Reconciliation exposure
 *    categories (GRNI, INR, open commitments, unapplied advances, expected
 *    credits) describe different things and may overlap; adding them would be a
 *    false total. This module refuses such a sum instead of computing one.
 *
 * Pure module: no requests, no React.
 */

export interface ReportPoint {
  month: string;
  billed: number;
}

export interface ReportSeries {
  ok: boolean;
  points: ReportPoint[];
  reason?: string;
}

export interface ReportBoundary {
  /** True only when the series carries enough points to support a trend line. */
  trendSupported: boolean;
  /** True when the series could not be read at all. */
  unavailable: boolean;
  note: string;
}

/**
 * A trend needs at least two real points. One point, or none, is a level, not a
 * trend, and a screen must not draw a rising line from it.
 */
export function trendBoundary(series: ReportSeries | null | undefined): ReportBoundary {
  if (!series || !series.ok) {
    return { trendSupported: false, unavailable: true, note: series?.reason ?? "the series could not be read" };
  }
  if (series.points.length < 2) {
    return {
      trendSupported: false,
      unavailable: false,
      note: "A single point does not support a trend; the month is shown as a level instead.",
    };
  }
  return { trendSupported: true, unavailable: false, note: "" };
}

/** Rows a chart or table may total. */
export interface ReportRow {
  currency?: string | null;
  amount?: string | number | null;
  /** Category the figure belongs to, e.g. a reconciliation bucket. */
  category?: string | null;
}

export interface ReportTotal {
  currency: string;
  amount: number;
  rows: number;
  /** Rows whose amount was missing and are therefore excluded from the total. */
  missing: number;
}

const notReported = (currency: string | null | undefined) => (currency ?? "").trim().toUpperCase();

/**
 * Total rows per currency. A row with no currency lands in the empty group,
 * which the screen labels "currency not reported" — never USD.
 */
export function totalsPerCurrency(rows: readonly ReportRow[]): ReportTotal[] {
  const groups = new Map<string, ReportTotal>();
  for (const row of rows) {
    const currency = notReported(row.currency);
    const group = groups.get(currency) ?? { currency, amount: 0, rows: 0, missing: 0 };
    const amount = row.amount === null || row.amount === undefined || row.amount === "" ? NaN : Number(row.amount);
    if (!Number.isFinite(amount)) group.missing += 1;
    else group.amount += amount;
    group.rows += 1;
    groups.set(currency, group);
  }
  return [...groups.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Categories in this report family that describe different things and may
 * overlap. Summing any two of them is a financial error, so the sum is refused.
 */
export const OVERLAPPING_EXPOSURE_CATEGORIES = [
  "received_not_invoiced",
  "invoiced_not_received",
  "open_commitments",
  "unapplied_advances",
  "requested_not_paid_advances",
  "expected_credits_refunds",
  "statement_discrepancies",
] as const;

export type ExposureCategory = (typeof OVERLAPPING_EXPOSURE_CATEGORIES)[number];

export type ExposureSumResult =
  | { ok: true; currency: string; amount: number }
  | { ok: false; reason: string };

/**
 * Sum exposure rows only when that sum is actually meaningful.
 *
 * Refused when: more than one category is present (they may overlap), more than
 * one currency is present, or a row carries no currency. A single category in a
 * single reported currency is summed.
 */
export function sumExposure(rows: readonly ReportRow[]): ExposureSumResult {
  if (rows.length === 0) return { ok: false, reason: "no exposure rows to total" };

  const categories = new Set(rows.map((r) => (r.category ?? "").trim()).filter(Boolean));
  if (categories.size > 1) {
    return {
      ok: false,
      reason: `exposure categories may overlap (${[...categories].sort().join(", ")}); no combined total is produced`,
    };
  }

  const currencies = new Set(rows.map((r) => notReported(r.currency)));
  if (currencies.size > 1) {
    return { ok: false, reason: "exposure rows span more than one currency and are not combined" };
  }
  const [currency] = [...currencies];
  if (!currency) return { ok: false, reason: "exposure rows carry no reported currency" };

  let amount = 0;
  let missing = 0;
  for (const row of rows) {
    const value = row.amount === null || row.amount === undefined || row.amount === "" ? NaN : Number(row.amount);
    if (!Number.isFinite(value)) missing += 1;
    else amount += value;
  }
  if (missing === rows.length) return { ok: false, reason: "no exposure row carries a readable amount" };
  return { ok: true, currency, amount };
}

/** A date range a report may request. `null` bounds mean "open". */
export interface ReportRange {
  from: string | null;
  to: string | null;
}

export const REPORT_RANGES = ["this_month", "last_30", "quarter", "year", "all"] as const;
export type ReportRangeId = (typeof REPORT_RANGES)[number];

export const REPORT_RANGE_LABEL: Record<ReportRangeId, string> = {
  this_month: "This month",
  last_30: "Last 30 days",
  quarter: "This quarter",
  year: "This year",
  all: "All time",
};

/**
 * Resolve a range preset to concrete bounds against a supplied "today".
 *
 * The clock is passed in so the result is deterministic and testable. An
 * unknown preset resolves to open bounds rather than to an invented window.
 */
export function resolveReportRange(range: ReportRangeId, today: string): ReportRange {
  const date = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return { from: null, to: null };
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const to = iso(date);

  switch (range) {
    case "this_month": {
      const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
      return { from: iso(start), to };
    }
    case "last_30": {
      const start = new Date(date.getTime() - 29 * 86_400_000);
      return { from: iso(start), to };
    }
    case "quarter": {
      const quarterStartMonth = Math.floor(date.getUTCMonth() / 3) * 3;
      return { from: iso(new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth, 1))), to };
    }
    case "year":
      return { from: iso(new Date(Date.UTC(date.getUTCFullYear(), 0, 1))), to };
    case "all":
    default:
      return { from: null, to: null };
  }
}

/** Export is offered only for formats the contract actually returns. */
export const REPORT_EXPORT_FORMATS = ["csv", "json"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export function isSupportedExportFormat(value: string): value is ReportExportFormat {
  return (REPORT_EXPORT_FORMATS as readonly string[]).includes(value);
}
