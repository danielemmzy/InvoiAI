import assert from "node:assert/strict";
import test from "node:test";

import { collectPurchaseOrderPages, type PurchaseOrderPage } from "./purchaseOrderPages.ts";
import { summarizePurchaseOrderTotals } from "./purchaseOrderTotals.ts";

const po = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  po_number: `PO-${id}`,
  vendor_id: null,
  vendor_name: null,
  amount: 100,
  matched_amount: 0,
  currency: "USD",
  is_open: true,
  issued_date: "2026-01-01",
  expiry_date: null,
  status: "open" as const,
  ...overrides,
});

/** Serves a fixed dataset through offset paging, the way the backend does. */
function paged(dataset: ReturnType<typeof po>[], pageSize: number) {
  const calls: Array<{ offset: number; limit: number }> = [];
  const fetchPage = async (offset: number, limit: number): Promise<PurchaseOrderPage> => {
    calls.push({ offset, limit });
    return { items: dataset.slice(offset, offset + limit), total: dataset.length };
  };
  return { fetchPage, calls, pageSize };
}

test("loads every page and returns unique records with the authoritative total", async () => {
  const dataset = Array.from({ length: 7 }, (_, i) => po(`po-${i}`));
  const { fetchPage, calls } = paged(dataset, 3);

  const result = await collectPurchaseOrderPages(fetchPage, { pageSize: 3, maxPages: 10 });

  assert.equal(result.items.length, 7);
  assert.equal(result.total, 7);
  assert.equal(result.rawRows, 7);
  assert.equal(result.pages, 3);
  assert.equal(result.complete, true);
  assert.equal(result.incompleteReason, null);
  assert.deepEqual(calls.map((c) => c.offset), [0, 3, 6]);
});

test("de-duplicates repeated rows and never lets them inflate a financial total", async () => {
  // Page 2 overlaps page 1 because rows sharing an issue date came back in a different order.
  const pages: PurchaseOrderPage[] = [
    { items: [po("a", { amount: 100 }), po("b", { amount: 200 })], total: 4 },
    { items: [po("b", { amount: 200 }), po("c", { amount: 300 })], total: 4 },
    { items: [po("d", { amount: 400 })], total: 4 },
  ];
  let index = 0;
  const result = await collectPurchaseOrderPages(async () => pages[Math.min(index++, pages.length - 1)], {
    pageSize: 2,
    maxPages: 10,
  });

  assert.deepEqual(result.items.map((row) => row.id), ["a", "b", "c", "d"]);
  assert.equal(result.rawRows, 5);
  assert.equal(result.total, 4);
  assert.equal(result.complete, true);
  assert.equal(summarizePurchaseOrderTotals(result.items).totals.amount, 1000);
});

test("reports partial coverage instead of claiming the workspace when pages keep repeating", async () => {
  // Duplicates are all the backend ever returns: 3 unique rows but a reported total of 4.
  const fetchPage = async (): Promise<PurchaseOrderPage> => ({
    items: [po("a", { amount: 100 }), po("b", { amount: 200 }), po("c", { amount: 300 })],
    total: 4,
  });

  const result = await collectPurchaseOrderPages(fetchPage, { pageSize: 3, maxPages: 4 });

  assert.equal(result.items.length, 3);
  assert.equal(result.total, 4);
  assert.equal(result.complete, false);
  // Bounded: the loop stopped at the page budget instead of looping on repeated rows.
  assert.equal(result.pages, 4);
  assert.equal(result.incompleteReason, "page-cap");
  // Aggregates only ever cover the rows we actually hold.
  assert.equal(summarizePurchaseOrderTotals(result.items).totals.amount, 600);
});

test("detects a total that changes between pages and refuses whole-workspace coverage", async () => {
  const pages: PurchaseOrderPage[] = [
    { items: [po("a"), po("b")], total: 4 },
    { items: [po("c"), po("d")], total: 6 },
  ];
  let index = 0;
  const result = await collectPurchaseOrderPages(async () => pages[index++], { pageSize: 2, maxPages: 5 });

  assert.equal(result.complete, false);
  assert.equal(result.incompleteReason, "total-changed");
  assert.equal(result.total, 6);
  assert.equal(result.items.length, 4);
  // No third request: offsets after the drift cannot be trusted.
  assert.equal(result.pages, 2);
});

test("treats a short or empty page as the end of the dataset, not as full coverage", async () => {
  const shortPages: PurchaseOrderPage[] = [
    { items: [po("a"), po("b")], total: 4 },
    { items: [po("c")], total: 4 },
  ];
  let i = 0;
  const short = await collectPurchaseOrderPages(async () => shortPages[i++], { pageSize: 2, maxPages: 5 });
  assert.equal(short.items.length, 3);
  assert.equal(short.complete, false);
  assert.equal(short.incompleteReason, "short-page");
  assert.equal(short.total, 4);

  const emptyPages: PurchaseOrderPage[] = [
    { items: [po("a"), po("b")], total: 4 },
    { items: [], total: 4 },
  ];
  let j = 0;
  const empty = await collectPurchaseOrderPages(async () => emptyPages[j++], { pageSize: 2, maxPages: 5 });
  assert.equal(empty.items.length, 2);
  assert.equal(empty.complete, false);
  assert.equal(empty.incompleteReason, "empty-page");
});

test("respects the page budget so a huge workspace stays a bounded number of requests", async () => {
  const dataset = Array.from({ length: 50 }, (_, i) => po(`po-${i}`, { issued_date: `2026-01-${(i % 28) + 1}` }));
  const { fetchPage } = paged(dataset, 5);

  const result = await collectPurchaseOrderPages(fetchPage, { pageSize: 5, maxPages: 3 });

  assert.equal(result.pages, 3);
  assert.equal(result.items.length, 15);
  assert.equal(result.total, 50);
  assert.equal(result.complete, false);
  assert.equal(result.incompleteReason, "page-cap");
});

test("keeps currencies separate after de-duplication", async () => {
  const pages: PurchaseOrderPage[] = [
    { items: [po("a", { amount: 1000, currency: "EUR" }), po("b", { amount: 900, currency: "JPY" })], total: 3 },
    { items: [po("b", { amount: 900, currency: "JPY" }), po("c", { amount: 500, currency: "EUR" })], total: 3 },
  ];
  let index = 0;
  const result = await collectPurchaseOrderPages(async () => pages[index++], { pageSize: 2, maxPages: 5 });

  assert.equal(result.items.length, 3);
  assert.equal(result.complete, true);

  const totals = summarizePurchaseOrderTotals(result.items);
  assert.equal(totals.currency, "EUR");
  assert.equal(totals.totals.amount, 1500);
  assert.deepEqual(totals.otherCurrencies, ["JPY"]);
});

test("reports an empty workspace as complete with zero rows", async () => {
  const result = await collectPurchaseOrderPages(async () => ({ items: [], total: 0 }), { pageSize: 200, maxPages: 10 });

  assert.equal(result.items.length, 0);
  assert.equal(result.total, 0);
  assert.equal(result.pages, 1);
  assert.equal(result.complete, true);
});
