/**
 * Canonical CSV encoding for workspace exports.
 *
 * Two rules, both phrased for the file a spreadsheet will open:
 *
 *   1. RFC 4180 quoting — a cell containing a quote, comma, newline or edge whitespace is
 *      wrapped in quotes and its quotes doubled, so a supplier called `Smith, "Bob" & Co`
 *      cannot split the row.
 *
 *   2. A text cell that begins with `=`, `+`, `-`, `@`, a tab or a carriage return is a
 *      spreadsheet formula, not a name. It is prefixed with an apostrophe so the cell is
 *      read as text. Numbers are never prefixed: a negative amount is a number, not a
 *      formula, and a decimal amount keeps its exact value.
 *
 * Nothing here invents or rounds a figure: a number is written as JavaScript writes it,
 * an unknown value is left empty rather than 0.
 */

const FORMULA_LEAD = /^[=+\-@\t\r]/;

export type CsvValue = string | number | null | undefined | boolean;

function cellText(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  const text = String(value);
  return FORMULA_LEAD.test(text) ? `'${text}` : text;
}

/** One CSV cell: formula-neutralised text, then RFC 4180 quoting. */
export function csvCell(value: CsvValue): string {
  const text = cellText(value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/** Rows of cells to a CSV document, CRLF-terminated as RFC 4180 asks. */
export function toCsv(rows: readonly (readonly CsvValue[])[]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
