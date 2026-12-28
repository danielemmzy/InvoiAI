/**
 * Supplier statement line comparison (SRI-08 / SRI-09).
 *
 * A statement comparison is a claim about two documents: what the supplier says
 * and what this workspace's ledger says. The screen may only state a difference
 * that exact arithmetic produces from the two returned values, and it may only
 * call a line "matched" when both sides returned the same reference and the same
 * amount in the same currency.
 *
 * A line with no counterpart is never read as zero: an absent internal row is
 * `missing_in_ledger`, an absent statement row is `missing_on_statement`, and a
 * line whose currency is missing is refused rather than compared.
 */

import { compareExact, isExactAmountString, subtractExact } from "./sriDecimal.ts";

export type ComparisonCategory =
  | "matched"
  | "amount_mismatch"
  | "currency_mismatch"
  | "missing_in_ledger"
  | "missing_on_statement"
  | "duplicate_reference"
  | "unavailable";

export interface StatementLine {
  line_id: string;
  reference: string | null;
  amount: string | null;
  currency: string | null;
  dated?: string | null;
}

export interface LedgerLine {
  line_id: string;
  reference: string | null;
  amount: string | null;
  currency: string | null;
}

export interface ComparisonRow {
  reference: string;
  statement_line: StatementLine | null;
  ledger_line: LedgerLine | null;
  category: ComparisonCategory;
  /** Statement amount minus ledger amount. Only when both amounts are exact. */
  difference: string | null;
  currency: string | null;
  /** Why this row cannot be compared, when it cannot. */
  reason: string | null;
  /** True when the row needs a human decision — a match is not a decision. */
  needs_review: boolean;
}

function normalise(reference: string | null | undefined): string {
  return (reference ?? "").trim().toUpperCase();
}

/** References that appear more than once on the same side. */
function duplicateReferences(lines: { reference: string | null }[]): Set<string> {
  const seen = new Map<string, number>();
  for (const line of lines) {
    const key = normalise(line.reference);
    if (key === "") continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set([...seen.entries()].filter(([, count]) => count > 1).map(([key]) => key));
}

/**
 * Compares statement lines with internal ledger rows on their reference.
 *
 * Both sides are matched on the exact reference. A repeated reference on either
 * side is reported as `duplicate_reference` and its amount withheld from the
 * difference, so one document cannot be counted twice.
 */
export function compareStatementLines(
  statement: StatementLine[],
  ledger: LedgerLine[],
): ComparisonRow[] {
  const statementDuplicates = duplicateReferences(statement);
  const ledgerDuplicates = duplicateReferences(ledger);
  const ledgerByReference = new Map<string, LedgerLine>();
  for (const line of ledger) {
    const key = normalise(line.reference);
    if (key !== "" && !ledgerByReference.has(key)) ledgerByReference.set(key, line);
  }
  const rows: ComparisonRow[] = [];
  const consumed = new Set<string>();

  for (const line of statement) {
    const key = normalise(line.reference);
    const ledgerLine = key === "" ? null : ledgerByReference.get(key) ?? null;
    if (ledgerLine) consumed.add(key);

    if (key === "" || statementDuplicates.has(key) || ledgerDuplicates.has(key)) {
      rows.push({
        reference: line.reference ?? "(no reference)",
        statement_line: line,
        ledger_line: ledgerLine,
        category: "duplicate_reference",
        difference: null,
        currency: line.currency ?? ledgerLine?.currency ?? null,
        reason: key === "" ? "This line has no reference to compare on." : "The reference appears more than once.",
        needs_review: true,
      });
      continue;
    }

    if (!ledgerLine) {
      rows.push({
        reference: line.reference ?? "(no reference)",
        statement_line: line,
        ledger_line: null,
        category: "missing_in_ledger",
        difference: null,
        currency: line.currency ?? null,
        reason: "No internal ledger row carries this reference.",
        needs_review: true,
      });
      continue;
    }

    const statementCurrency = (line.currency ?? "").trim().toUpperCase();
    const ledgerCurrency = (ledgerLine.currency ?? "").trim().toUpperCase();
    if (statementCurrency === "" || ledgerCurrency === "") {
      rows.push({
        reference: line.reference ?? "(no reference)",
        statement_line: line,
        ledger_line: ledgerLine,
        category: "unavailable",
        difference: null,
        currency: statementCurrency || ledgerCurrency || null,
        reason: "A currency was not returned for this line, so it cannot be compared.",
        needs_review: true,
      });
      continue;
    }
    if (statementCurrency !== ledgerCurrency) {
      rows.push({
        reference: line.reference ?? "(no reference)",
        statement_line: line,
        ledger_line: ledgerLine,
        category: "currency_mismatch",
        difference: null,
        currency: statementCurrency,
        reason: `Statement is ${statementCurrency} and the ledger row is ${ledgerCurrency}.`,
        needs_review: true,
      });
      continue;
    }
    if (!isExactAmountString(line.amount) || !isExactAmountString(ledgerLine.amount)) {
      rows.push({
        reference: line.reference ?? "(no reference)",
        statement_line: line,
        ledger_line: ledgerLine,
        category: "unavailable",
        difference: null,
        currency: statementCurrency,
        reason: "An amount was not returned for this line, so no difference is stated.",
        needs_review: true,
      });
      continue;
    }

    const difference = subtractExact(line.amount as string, ledgerLine.amount as string);
    const equal = compareExact(line.amount as string, ledgerLine.amount as string) === 0;
    rows.push({
      reference: line.reference ?? "(no reference)",
      statement_line: line,
      ledger_line: ledgerLine,
      category: equal ? "matched" : "amount_mismatch",
      difference,
      currency: statementCurrency,
      reason: null,
      needs_review: !equal,
    });
  }

  for (const line of ledger) {
    const key = normalise(line.reference);
    if (key === "" || consumed.has(key)) continue;
    rows.push({
      reference: line.reference ?? "(no reference)",
      statement_line: null,
      ledger_line: line,
      category: "missing_on_statement",
      difference: null,
      currency: line.currency ?? null,
      reason: "This ledger row does not appear on the supplier statement.",
      needs_review: true,
    });
  }

  return rows;
}

export const COMPARISON_LABELS: Record<ComparisonCategory, string> = {
  matched: "Matched",
  amount_mismatch: "Amount mismatch",
  currency_mismatch: "Currency mismatch",
  missing_in_ledger: "Missing in ledger",
  missing_on_statement: "Missing on statement",
  duplicate_reference: "Duplicate reference",
  unavailable: "Not comparable",
};

export function comparisonLabel(category: ComparisonCategory): string {
  return COMPARISON_LABELS[category] ?? String(category).replaceAll("_", " ");
}

export interface ComparisonTally {
  total: number;
  matched: number;
  needing_review: number;
  unmatched: number;
  /** True when at least one row could not be compared at all. */
  partial: boolean;
}

export function tallyComparisons(rows: ComparisonRow[]): ComparisonTally {
  const matched = rows.filter((row) => row.category === "matched").length;
  return {
    total: rows.length,
    matched,
    needing_review: rows.filter((row) => row.needs_review).length,
    unmatched: rows.length - matched,
    partial: rows.some((row) => row.category === "unavailable" || row.category === "duplicate_reference"),
  };
}
