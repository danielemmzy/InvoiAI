import assert from "node:assert/strict";
import test from "node:test";

import { csvCell, toCsv } from "./csv.ts";

test("a text cell that looks like a formula is neutralised", () => {
  assert.equal(csvCell("=SUM(A1:A9)"), "'=SUM(A1:A9)");
  assert.equal(csvCell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0");
  assert.equal(csvCell("+1 555 0100"), "'+1 555 0100");
  assert.equal(csvCell("@evil"), "'@evil");
  assert.equal(csvCell("-Supplier"), "'-Supplier");
  assert.equal(csvCell("\tindented"), "'\tindented");
});

test("a numeric value is never neutralised and keeps its exact decimals", () => {
  assert.equal(csvCell(-1234.57), "-1234.57");
  assert.equal(csvCell(11520), "11520");
  assert.equal(csvCell(0), "0");
  assert.equal(csvCell("1234.57"), "1234.57");
});

test("quotes, commas and newlines are escaped per RFC 4180", () => {
  assert.equal(csvCell('Smith, "Bob" & Co'), '"Smith, ""Bob"" & Co"');
  assert.equal(csvCell("line one\nline two"), '"line one\nline two"');
  assert.equal(csvCell(" padded "), '" padded "');
});

test("an unknown value is empty, never zero", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(csvCell(Number.NaN), "");
  assert.equal(csvCell(Number.POSITIVE_INFINITY), "");
});

test("a whole document uses one separator and CRLF rows", () => {
  const doc = toCsv([
    ["Supplier", "Amount", "Currency"],
    ["=HYPERLINK(\"http://x\")", 1260.5, "GBP"],
  ]);
  assert.equal(doc, 'Supplier,Amount,Currency\r\n"\'=HYPERLINK(""http://x"")",1260.5,GBP');
});

test("currency codes and status text are preserved verbatim", () => {
  const doc = toCsv([["GBP", "Partially received", "Blocked"]]);
  assert.equal(doc, "GBP,Partially received,Blocked");
});
