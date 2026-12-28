import { test } from "node:test";
import assert from "node:assert/strict";

import { compareStatementLines, comparisonLabel, tallyComparisons } from "./sriStatementCompare.ts";

/**
 * Journey D — statement period 2026-12, currency GBP.
 * INV-1001 matches exactly, INV-1003 is GBP 12,400 on the statement and 12,000
 * in the ledger, INV-1004 exists only on the statement, and no ledger row is
 * left without a statement line.
 */
const statement = [
  { line_id: "SL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
  { line_id: "SL-2", reference: "INV-1003", amount: "12400.00", currency: "GBP" },
  { line_id: "SL-3", reference: "INV-1004", amount: "3100.00", currency: "GBP" },
];
const ledger = [
  { line_id: "LL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
  { line_id: "LL-2", reference: "INV-1003", amount: "12000.00", currency: "GBP" },
];

test("statement: an exact line match is matched with a zero difference", () => {
  const rows = compareStatementLines(statement, ledger);
  const matched = rows.find((row) => row.reference === "INV-1001");
  assert.ok(matched);
  assert.equal(matched.category, "matched");
  assert.equal(matched.difference, "0");
  assert.equal(matched.needs_review, false);
});

test("statement: a line difference is computed exactly from the two returned values", () => {
  const rows = compareStatementLines(statement, ledger);
  const mismatch = rows.find((row) => row.reference === "INV-1003");
  assert.ok(mismatch);
  assert.equal(mismatch.category, "amount_mismatch");
  assert.equal(mismatch.difference, "400");
  assert.equal(mismatch.needs_review, true);
  assert.equal(mismatch.currency, "GBP");
});

test("statement: a statement line with no ledger row is never valued as zero", () => {
  const rows = compareStatementLines(statement, ledger);
  const missing = rows.find((row) => row.reference === "INV-1004");
  assert.ok(missing);
  assert.equal(missing.category, "missing_in_ledger");
  assert.equal(missing.difference, null);
  assert.equal(missing.ledger_line, null);
  assert.equal(missing.needs_review, true);
});

test("statement: a ledger row with no statement line is reported, not dropped", () => {
  const rows = compareStatementLines(statement, [
    ...ledger,
    { line_id: "LL-3", reference: "INV-1009", amount: "700.00", currency: "GBP" },
  ]);
  const missing = rows.find((row) => row.reference === "INV-1009");
  assert.ok(missing);
  assert.equal(missing.category, "missing_on_statement");
  assert.equal(missing.statement_line, null);
});

test("statement: a missing currency is not comparable rather than assumed", () => {
  const rows = compareStatementLines(
    [{ line_id: "SL-9", reference: "INV-2000", amount: "100.00", currency: null }],
    [{ line_id: "LL-9", reference: "INV-2000", amount: "100.00", currency: "GBP" }],
  );
  assert.equal(rows[0].category, "unavailable");
  assert.equal(rows[0].difference, null);
  assert.match(rows[0].reason ?? "", /currency/i);
});

test("statement: cross-currency lines are refused, never converted", () => {
  const rows = compareStatementLines(
    [{ line_id: "SL-8", reference: "INV-3000", amount: "100.00", currency: "USD" }],
    [{ line_id: "LL-8", reference: "INV-3000", amount: "78.00", currency: "GBP" }],
  );
  assert.equal(rows[0].category, "currency_mismatch");
  assert.equal(rows[0].difference, null);
});

test("statement: a repeated reference withholds its amount and needs review", () => {
  const rows = compareStatementLines(
    [
      { line_id: "SL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
      { line_id: "SL-2", reference: "INV-1001", amount: "12000.00", currency: "GBP" },
    ],
    [{ line_id: "LL-1", reference: "INV-1001", amount: "12000.00", currency: "GBP" }],
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.category === "duplicate_reference"));
  assert.ok(rows.every((row) => row.difference === null));
});

test("statement: an exact match is not a reviewed decision", () => {
  const rows = compareStatementLines(statement, ledger);
  const tally = tallyComparisons(rows);
  assert.equal(tally.total, 3);
  assert.equal(tally.matched, 1);
  assert.equal(tally.needing_review, 2);
  assert.equal(tally.partial, false);
  assert.equal(comparisonLabel("amount_mismatch"), "Amount mismatch");
});
