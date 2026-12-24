import { test } from "node:test";
import assert from "node:assert/strict";

import {
  REPORT_EXPORT_FORMATS,
  REPORT_RANGES,
  REPORT_RANGE_LABEL,
  isSupportedExportFormat,
  resolveReportRange,
  sumExposure,
  totalsPerCurrency,
  trendBoundary,
} from "./reportsView.ts";

test("a trend is drawn only from at least two real points", () => {
  assert.equal(trendBoundary({ ok: true, points: [{ month: "2026-11", billed: 10 }, { month: "2026-12", billed: 12 }] }).trendSupported, true);
  const single = trendBoundary({ ok: true, points: [{ month: "2026-12", billed: 12 }] });
  assert.equal(single.trendSupported, false);
  assert.match(single.note, /single point does not support a trend/i);
  const empty = trendBoundary({ ok: true, points: [] });
  assert.equal(empty.trendSupported, false);
});

test("an unreadable series is unavailable, never an empty chart", () => {
  const missing = trendBoundary(null);
  assert.equal(missing.unavailable, true);
  assert.equal(missing.trendSupported, false);
  const failed = trendBoundary({ ok: false, points: [], reason: "summary is not a list" });
  assert.equal(failed.unavailable, true);
  assert.match(failed.note, /summary is not a list/);
});

test("totals are grouped per currency and an unreported currency is its own group", () => {
  const totals = totalsPerCurrency([
    { currency: "GBP", amount: "100.50" },
    { currency: "gbp", amount: 20 },
    { currency: "USD", amount: 5 },
    { currency: null, amount: 7 },
    { currency: "EUR", amount: null },
  ]);
  assert.deepEqual(
    totals.map((t) => [t.currency, t.amount, t.rows, t.missing]),
    [
      ["", 7, 1, 0],
      ["EUR", 0, 1, 1],
      ["GBP", 120.5, 2, 0],
      ["USD", 5, 1, 0],
    ],
  );
});

test("overlapping exposure categories are never summed together", () => {
  const result = sumExposure([
    { currency: "GBP", amount: 100, category: "open_commitments" },
    { currency: "GBP", amount: 50, category: "received_not_invoiced" },
  ]);
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /may overlap/);
  assert.match(result.ok ? "" : result.reason, /no combined total/);
});

test("a single exposure category in one currency totals, a mixed currency set does not", () => {
  const ok = sumExposure([
    { currency: "GBP", amount: 100, category: "open_commitments" },
    { currency: "GBP", amount: 50, category: "open_commitments" },
  ]);
  assert.deepEqual(ok, { ok: true, currency: "GBP", amount: 150 });

  const mixed = sumExposure([
    { currency: "GBP", amount: 100, category: "open_commitments" },
    { currency: "USD", amount: 50, category: "open_commitments" },
  ]);
  assert.equal(mixed.ok, false);
  assert.match(mixed.ok ? "" : mixed.reason, /more than one currency/);

  const noCurrency = sumExposure([{ currency: null, amount: 10, category: "open_commitments" }]);
  assert.equal(noCurrency.ok, false);
  assert.match(noCurrency.ok ? "" : noCurrency.reason, /no reported currency/);
});

test("unreadable amounts make a total unavailable rather than zero", () => {
  const none = sumExposure([{ currency: "GBP", amount: null, category: "open_commitments" }]);
  assert.equal(none.ok, false);
  assert.match(none.ok ? "" : none.reason, /no exposure row carries a readable amount/);
  assert.equal(sumExposure([]).ok, false);
});

test("range presets resolve against the supplied day, deterministically", () => {
  assert.deepEqual(resolveReportRange("this_month", "2026-12-24"), { from: "2026-12-01", to: "2026-12-24" });
  assert.deepEqual(resolveReportRange("last_30", "2026-12-24"), { from: "2026-11-25", to: "2026-12-24" });
  assert.deepEqual(resolveReportRange("quarter", "2026-12-24"), { from: "2026-10-01", to: "2026-12-24" });
  assert.deepEqual(resolveReportRange("year", "2026-12-24"), { from: "2026-01-01", to: "2026-12-24" });
  assert.deepEqual(resolveReportRange("all", "2026-12-24"), { from: null, to: null });
  assert.deepEqual(resolveReportRange("quarter", "2026-02-03"), { from: "2026-01-01", to: "2026-02-03" });
});

test("an unparseable day yields open bounds instead of an invented window", () => {
  assert.deepEqual(resolveReportRange("this_month", "not-a-date"), { from: null, to: null });
});

test("every range preset has a label and only contract formats are exportable", () => {
  for (const range of REPORT_RANGES) assert.ok(REPORT_RANGE_LABEL[range], `${range} has a label`);
  assert.deepEqual([...REPORT_EXPORT_FORMATS], ["csv", "json"]);
  assert.equal(isSupportedExportFormat("csv"), true);
  assert.equal(isSupportedExportFormat("json"), true);
  assert.equal(isSupportedExportFormat("xlsx"), false);
  assert.equal(isSupportedExportFormat("pdf"), false);
});
