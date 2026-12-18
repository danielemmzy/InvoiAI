/**
 * Fixture-backed functional browser verification for FreePi 2 supplier and procurement screens.
 * This is NOT authenticated E2E against a live backend; network responses are intercepted at /api/bff.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { makeHandler, WORKSPACE_ID } from "./fixtures.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");
const BASE = "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2/verification";

const results = [];

async function openPage(browser, route, opts = {}) {
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1280, height: 1024 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: { user: { id: "local-user", email: "owner@northwind.example" }, isAuthenticated: true, activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" } },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });

  const calls = [];
  const baseHandler = makeHandler(opts.handler || {});
  await page.route("**/api/bff/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^\/api\/bff/, "");
    let post = null;
    try { post = req.postData() ? JSON.parse(req.postData()) : null; } catch { post = req.postData(); }
    calls.push({ method: req.method(), path: p, query: u.search, body: post });
    if (opts.override) {
      const handled = await opts.override({ route, req, u, p, method: req.method(), post, calls });
      if (handled) return;
    }
    return baseHandler(route);
  });
  await page.goto(`${BASE}${route}`, { waitUntil: opts.waitUntil || "networkidle", timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(opts.settle ?? 700);
  return { context, page, calls, consoleErrors, pageErrors };
}

function record(name, fn) {
  return (async () => {
    const start = Date.now();
    try {
      const detail = await fn();
      results.push({ name, status: "passed", duration_ms: Date.now() - start, detail: detail || null });
      console.log(`PASS ${name}`);
    } catch (err) {
      results.push({ name, status: "failed", duration_ms: Date.now() - start, error: err?.message || String(err) });
      console.log(`FAIL ${name}: ${err?.message || err}`);
    }
  })();
}

const browser = await chromium.launch();

// 1. Supplier directory search, empty, create supplier master validation + submit
await record("supplier-directory-search-add-master", async () => {
  const { context, page, calls, pageErrors } = await openPage(browser, "/dashboard/vendors");
  await page.getByRole("heading", { name: "Suppliers Directory" }).waitFor({ timeout: 15000 });
  assert.equal(await page.locator("tbody tr").count(), 8, "expected 8 fixture suppliers");
  await page.getByLabel("Search suppliers").fill("Nordic");
  await page.waitForTimeout(400);
  assert.equal(await page.locator("tbody tr").count(), 1, "search should filter to Nordic");
  await page.getByRole("button", { name: "Add Supplier Master" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Supplier Master Record" });
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Create Supplier Master" }).click();
  assert.ok(await dialog.getByRole("alert").textContent().then((t) => t?.includes("Company legal name is required.")), "blank name validation");
  await dialog.getByPlaceholder("e.g. Datadog Cloud Analytics SAS").fill("Contoso Industrial Ltd");
  await dialog.getByPlaceholder("remittance@vendor.com").fill("ap@contoso.example");
  await dialog.getByRole("button", { name: "Create Supplier Master" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  const post = calls.find((c) => c.method === "POST" && c.path === "/vendors");
  assert.ok(post, "POST /vendors was not sent");
  assert.equal(post.body.name, "Contoso Industrial Ltd");
  assert.equal(post.body.email, "ap@contoso.example");
  assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join("; ")}`);
  await context.close();
  return { suppliers: 8, filtered: 1, post_path: post.path };
});

// 2. Statement modal (read-only) and blocked drawer unblock
await record("supplier-statement-and-blocked-drawer", async () => {
  const s = await openPage(browser, "/dashboard/vendors?state=statement&vendor=v-apex");
  const modal = s.page.getByRole("dialog", { name: /Supplier Statement Reconciliation/ });
  await modal.waitFor({ timeout: 15000 });
  await modal.getByText("Read-only").first().waitFor({ timeout: 10000 });
  const text = await modal.innerText();
  assert.ok(text.includes("Read-only"), "statement modal must show read-only");
  assert.ok(text.includes("Apex Industrial Supply Co."), "statement vendor name");
  assert.ok(!text.includes("Post Journal"), "no unsupported write actions");
  await modal.getByRole("button", { name: "Close modal dialog" }).click();
  await modal.waitFor({ state: "hidden" });
  await s.context.close();

  const b = await openPage(browser, "/dashboard/vendors?state=blocked");
  const drawer = b.page.getByRole("dialog", { name: "Supplier profile and compliance hold" });
  await drawer.waitFor({ timeout: 15000 });
  assert.ok((await drawer.innerText()).includes("Atlas Industrial Fasteners"), "blocked vendor drawer visible");
  await drawer.getByRole("button", { name: "Unblock supplier" }).click();
  await drawer.getByRole("button", { name: "Confirm unblock" }).click();
  await b.page.waitForTimeout(500);
  const del = b.calls.find((c) => c.method === "DELETE" && c.path === "/vendors/v-blocked/block");
  assert.ok(del, "DELETE /vendors/{id}/block was not sent");
  await b.context.close();
  return { statement_read_only: true, unblock_sent: true };
});

// 3. Document requests create + portal link
await record("supplier-document-request-create", async () => {
  const { context, page, calls } = await openPage(browser, "/dashboard/vendors/v-apex?state=documents");
  const drawer = page.getByRole("dialog", { name: /Vendor Document Requests/ });
  await drawer.waitFor({ timeout: 15000 });
  await drawer.getByRole("button", { name: "+ New Document Request" }).click();
  await drawer.getByRole("menuitem", { name: "W-9 / Tax form" }).click();
  await drawer.getByText(/Vendor portal link/).waitFor({ timeout: 5000 });
  const post = calls.find((c) => c.method === "POST" && /\/vendors\/v-apex\/document-requests$/.test(c.path));
  assert.ok(post, "document request POST not sent");
  assert.equal(post.body.request_type, "w9");
  await context.close();
  return { post_path: post.path, request_type: post.body.request_type };
});

// 4. Supplier credit create + apply + cancel dialogs
await record("supplier-credit-create-apply-cancel", async () => {
  const c = await openPage(browser, "/dashboard/vendors/v-apex");
  await c.page.getByRole("heading", { name: "Apex Industrial Supply Co." }).first().waitFor({ timeout: 15000 });
  await c.page.getByRole("button", { name: "Record supplier credit" }).first().click();
  const createDialog = c.page.getByRole("dialog", { name: "Record supplier credit" });
  await createDialog.waitFor();
  await createDialog.getByRole("button", { name: "Record credit" }).isDisabled();
  await createDialog.getByLabel(/Amount \(USD\)/).fill("250");
  await createDialog.getByLabel("Reason").fill("Returned damaged pallet");
  await createDialog.getByRole("button", { name: "Record credit" }).click();
  await createDialog.waitFor({ state: "hidden", timeout: 5000 });
  const createPost = c.calls.find((x) => x.method === "POST" && x.path === "/vendors/v-apex/credits");
  assert.ok(createPost, "credit create POST missing");
  assert.equal(createPost.body.amount, 250);
  await c.context.close();

  const a = await openPage(browser, "/dashboard/vendors/v-apex");
  await a.page.getByRole("heading", { name: "Apex Industrial Supply Co." }).first().waitFor({ timeout: 15000 });
  await a.page.getByRole("button", { name: "Apply to bill" }).first().click();
  const applyDialog = a.page.getByRole("dialog", { name: "Apply vendor credit" });
  await applyDialog.waitFor();
  await applyDialog.getByRole("combobox", { name: "Invoice" }).selectOption("d-8841");
  await applyDialog.getByRole("spinbutton", { name: "Amount to apply (USD)" }).fill("500");
  await applyDialog.getByRole("button", { name: "Apply credit" }).click();
  await applyDialog.waitFor({ state: "hidden", timeout: 5000 });
  const applyPost = a.calls.find((x) => x.method === "POST" && x.path === "/vendors/credits/credit-1/apply");
  assert.ok(applyPost, "credit apply POST missing");
  assert.deepEqual(applyPost.body, { document_id: "d-8841", amount: 500 });
  await a.context.close();

  const x = await openPage(browser, "/dashboard/vendors/v-apex?state=cancel-credit");
  const cancelDialog = x.page.getByRole("dialog", { name: "Cancel vendor credit" });
  await cancelDialog.waitFor({ timeout: 15000 });
  const cancelButton = cancelDialog.getByRole("button", { name: "Cancel credit" });
  assert.ok(await cancelButton.isDisabled(), "cancel must be disabled without a reason");
  await cancelDialog.getByLabel("Reason").fill("Issued in error");
  await cancelButton.click();
  await cancelDialog.waitFor({ state: "hidden", timeout: 5000 });
  assert.ok(x.calls.find((y) => y.method === "POST" && y.path === "/vendors/credits/credit-1/cancel"), "cancel POST missing");
  await x.context.close();
  return { created: true, applied: true, cancelled: true };
});

// 5. PO detail record goods receipt validation, success payload, idempotency key
await record("po-record-goods-receipt-validation-success", async () => {
  const { context, page, calls } = await openPage(browser, "/dashboard/purchase-orders/po-99412");
  await page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Record Goods Receipt" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Record Goods Receipt" });
  await dialog.waitFor();
  const qtyInputs = dialog.locator('input[type="number"]');
  for (let i = 0; i < await qtyInputs.count(); i += 1) await qtyInputs.nth(i).fill("0");
  await dialog.locator("#receipt-date").fill("");
  await dialog.getByRole("button", { name: "Submit Goods Receipt" }).click();
  const alert = dialog.getByRole("alert").first();
  assert.ok((await alert.innerText()).includes("Please fix 2 validation errors"), "validation summary must show 2 errors");
  assert.equal(calls.filter((x) => x.method === "POST" && x.path === "/goods-receipts").length, 0, "no POST on invalid form");
  await dialog.locator("#receipt-date").fill("2026-10-20");
  await qtyInputs.nth(0).fill("2");
  await dialog.locator("#packing-slip, #delivery-note").first().fill("DN-TEST-100");
  await dialog.getByRole("button", { name: "Submit Goods Receipt" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  const post = calls.find((x) => x.method === "POST" && x.path === "/goods-receipts");
  assert.ok(post, "goods receipt POST missing");
  assert.equal(post.body.purchase_order_id, "po-99412");
  assert.equal(post.body.lines.length, 1, "only the line with positive quantity is submitted");
  assert.equal(Number(post.body.lines[0].quantity_received), 2);
  assert.equal(post.body.lines[0].purchase_order_line_id, "line-1");
  assert.ok(post.body.external_id?.startsWith("grn-po-99412-"), "idempotency external_id present");
  assert.ok((await page.locator("body").innerText()).includes("recorded successfully"), "success banner shows");
  await context.close();
  return { post_path: post.path, external_id: post.body.external_id, submitted_lines: post.body.lines.length };
});

// 6. PO receipt failure preserves entry and retry succeeds; 403 permission error
await record("po-receipt-failure-retry-and-403", async () => {
  let posts = 0;
  const postBodies = [];
  const f = await openPage(browser, "/dashboard/purchase-orders/po-99412", {
    override: async ({ route, req, p, method, post }) => {
      if (method === "POST" && p === "/goods-receipts") {
        posts += 1;
        postBodies.push(post);
        if (posts === 1) {
          await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Receipt storage temporarily unavailable" }) });
          return true;
        }
        await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "grn-retry", receipt_number: "GRN-4419", ...post, lines: post.lines }) });
        return true;
      }
      return false;
    },
  });
  await f.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await f.page.getByRole("button", { name: "Record Goods Receipt" }).first().click();
  const dialog = f.page.getByRole("dialog", { name: "Record Goods Receipt" });
  await dialog.waitFor();
  const qtyInputs = dialog.locator('input[type="number"]');
  for (let i = 0; i < await qtyInputs.count(); i += 1) await qtyInputs.nth(i).fill("0");
  await qtyInputs.nth(0).fill("3");
  await dialog.locator("#delivery-note").fill("DN-FAIL-RETRY");
  await dialog.getByRole("button", { name: "Submit Goods Receipt" }).click();
  const err = dialog.getByRole("alert").first();
  await err.waitFor({ timeout: 5000 });
  { const t = await err.innerText(); assert.ok(t.includes("Receipt storage temporarily unavailable"), `unexpected failure alert: ${t}`); }
  assert.equal(await qtyInputs.nth(0).inputValue(), "3", "entered quantity preserved after failure");
  assert.equal(await dialog.locator("#packing-slip").inputValue(), "DN-FAIL-RETRY", "delivery note preserved after failure");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  assert.equal(posts, 2);
  assert.equal(postBodies[0].external_id, postBodies[1].external_id, "retry must reuse idempotency external_id");
  await f.context.close();

  const den = await openPage(browser, "/dashboard/purchase-orders/po-99412", { handler: { variant: "no-finance-manage" } });
  await den.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  const recordBtn = den.page.getByRole("button", { name: "Record Goods Receipt" }).first();
  assert.ok(await recordBtn.isDisabled(), "record receipt must be disabled without finance:manage");
  await den.context.close();
  return { retried: true, preserved_inputs: true, permission_gated: true };
});

// 7. PO detail states: tabs, evidence, no receipts, closed, not-found, denied, retry
await record("po-detail-states-navigation-and-errors", async () => {
  const p = await openPage(browser, "/dashboard/purchase-orders/po-99412");
  await p.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await p.page.getByRole("tab", { name: /Goods Receipts/ }).click();
  await p.page.getByRole("button", { name: "Inspect GRN" }).first().click();
  await p.page.getByRole("heading", { name: /Receipt Evidence/ }).waitFor({ timeout: 5000 });
  assert.ok((await p.page.locator("body").innerText()).includes("Line-by-Line Quantities Received"));
  await p.page.getByRole("button", { name: "Close panel" }).click();
  await p.context.close();

  const n = await openPage(browser, "/dashboard/purchase-orders/po-99415");
  await n.page.getByRole("heading", { name: "PO-99415" }).first().waitFor({ timeout: 15000 });
  assert.ok((await n.page.locator("body").innerText()).includes("No goods receipts recorded"));
  await n.context.close();

  const closed = await openPage(browser, "/dashboard/purchase-orders/po-99301");
  await closed.page.getByRole("heading", { name: "PO-99301" }).first().waitFor({ timeout: 15000 });
  assert.ok((await closed.page.locator("body").innerText()).includes("This purchase order is closed"));
  assert.equal(await closed.page.getByRole("button", { name: "Record Goods Receipt" }).count(), 0, "closed PO cannot record receipt");
  await closed.context.close();

  const missing = await openPage(browser, "/dashboard/purchase-orders/missing");
  await missing.page.getByRole("heading", { name: "Purchase order not found" }).waitFor({ timeout: 15000 });
  await missing.context.close();

  const denied = await openPage(browser, "/dashboard/purchase-orders/denied");
  await denied.page.getByRole("heading", { name: "Access restricted" }).waitFor({ timeout: 15000 });
  await denied.context.close();

  const poFail = { active: true };
  const retry = await openPage(browser, "/dashboard/purchase-orders/po-99412", {
    override: async ({ route, method, p }) => {
      if (method === "GET" && p === "/purchase-orders/po-99412" && poFail.active) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Purchase order service unavailable" }) });
        return true;
      }
      return false;
    },
  });
  await retry.page.getByRole("heading", { name: "Unable to load purchase order" }).waitFor({ timeout: 25000 });
  poFail.active = false;
  await retry.page.getByRole("button", { name: "Retry" }).click();
  await retry.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await retry.context.close();
  return { tabs: true, evidence: true, no_receipts: true, closed: true, not_found: true, denied: true, retry: true };
});

// 8. PO hub search, filters, record modal, GRN register, variance save
await record("po-hub-register-and-variance-rules", async () => {
  const hub = await openPage(browser, "/dashboard/purchase-orders");
  await hub.page.getByRole("heading", { name: "Purchase Orders & Receipts Evidence" }).waitFor({ timeout: 15000 });
  await hub.page.locator("tbody tr").first().waitFor({ timeout: 15000 });
  assert.equal(await hub.page.locator("tbody tr").count(), 5);
  await hub.page.getByLabel("Search purchase orders").fill("Zeiss");
  await hub.page.waitForTimeout(150);
  assert.equal(await hub.page.locator("tbody tr").count(), 1);
  await hub.page.getByRole("button", { name: /Closed \(1\)/ }).click();
  await hub.page.waitForTimeout(150);
  assert.ok((await hub.page.locator("body").innerText()).includes("No purchase orders match"), "closed filter with search should show empty");
  await hub.page.getByRole("button", { name: /Open \(2\)/ }).click();
  await hub.page.getByLabel("Search purchase orders").fill("");
  await hub.page.waitForTimeout(150);
  assert.equal(await hub.page.locator("tbody tr").count(), 2);
  await hub.page.getByRole("button", { name: "Record Goods Receipt (GRN)" }).click();
  await hub.page.getByRole("dialog", { name: "Record Goods Receipt" }).waitFor({ timeout: 5000 });
  await hub.page.getByRole("button", { name: "Close dialog" }).click();
  await hub.context.close();

  const grn = await openPage(browser, "/dashboard/purchase-orders?view=receipts");
  await grn.page.getByRole("heading", { name: "Goods Receipts Register (GRNs)" }).waitFor({ timeout: 15000 });
  await grn.page.locator("tbody tr").first().waitFor({ timeout: 15000 });
  await grn.page.waitForFunction(() => document.querySelectorAll("tbody tr").length === 6, { timeout: 10000 });
  assert.equal(await grn.page.locator("tbody tr").count(), 6, "register aggregates 6 fixture GRNs");
  await grn.page.getByLabel("Filter goods receipts").fill("Continental");
  await grn.page.waitForTimeout(200);
  assert.equal(await grn.page.locator("tbody tr").count(), 1);
  await grn.page.getByRole("button", { name: "Inspect GRN" }).click();
  const grnDrawer = grn.page.getByRole("dialog", { name: /Goods receipt GRN-/ });
  await grnDrawer.waitFor();
  assert.ok((await grnDrawer.innerText()).includes("Received Lines"));
  await grn.context.close();

  const varPage = await openPage(browser, "/dashboard/purchase-orders?view=variance");
  await varPage.page.getByRole("heading", { name: "Matching Variance Rules & Tolerances" }).waitFor({ timeout: 15000 });
  const price = varPage.page.getByLabel("Allowed Percentage Variance");
  await varPage.page.waitForFunction(() => (document.querySelector('#price-tolerance'))?.value === "2.5", { timeout: 10000 });
  assert.equal(await price.inputValue(), "2.5", "settings policy loaded into rules form");
  await price.fill("3.5");
  await varPage.page.getByRole("button", { name: "Save Tolerance Rules" }).click();
  await varPage.page.waitForTimeout(500);
  const patch = varPage.calls.find((c) => c.method === "PATCH" && c.path === "/organization-settings");
  assert.ok(patch, "settings PATCH missing");
  assert.equal(patch.body.policy_settings.ap.matching.price_tolerance_percent, 3.5);
  await varPage.page.getByRole("button", { name: "Test Rules on Sample Invoice" }).first().click();
  assert.ok((await varPage.page.locator("body").innerText()).includes("allowed price variance"));
  await varPage.context.close();
  return { hub_filter: true, grn_rows: 6, variance_saved: 3.5 };
});

// 9. Mobile responsive checks
await record("mobile-supplier-and-po-responsive", async () => {
  const m = await openPage(browser, "/dashboard/vendors/v-mobile", { viewport: { width: 390, height: 844 } });
  await m.page.getByRole("heading", { name: "Supplier", exact: true }).waitFor({ timeout: 15000 });
  assert.ok((await m.page.locator("body").innerText()).includes("Northstar Logistics"));
  let overflow = await m.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(overflow, false, "mobile supplier must not overflow horizontally");
  await m.context.close();

  const p = await openPage(browser, "/dashboard/purchase-orders/po-99412", { viewport: { width: 390, height: 844 } });
  await p.page.getByRole("heading", { name: "Purchase Order" }).waitFor({ timeout: 15000 });
  await p.page.getByText("Receipt Evidence").waitFor({ timeout: 15000 });
  assert.ok((await p.page.locator("body").innerText()).includes("Receipt Evidence"));
  assert.ok((await p.page.locator("body").innerText()).includes("GRN-4410"));
  overflow = await p.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(overflow, false, "mobile PO must not overflow horizontally");
  await p.context.close();
  return { supplier_mobile: true, po_mobile: true };
});

// 10. Supplier profile layout selection + error/retry + notes/credits
await record("supplier-profile-layouts-and-retry", async () => {
  const overview = await openPage(browser, "/dashboard/vendors/v-overview");
  await overview.page.getByRole("heading", { name: "Apex Industrial Supply Co." }).first().waitFor({ timeout: 15000 });
  assert.ok((await overview.page.locator("body").innerText()).includes("Supplier Identity"));
  await overview.context.close();

  const incomplete = await openPage(browser, "/dashboard/vendors/v-incomplete");
  await incomplete.page.getByRole("heading", { name: "Northstar Freight LLC" }).first().waitFor({ timeout: 15000 });
  assert.ok((await incomplete.page.locator("body").innerText()).includes("Some supplier details are incomplete"));
  await incomplete.context.close();

  const history = await openPage(browser, "/dashboard/vendors/v-history?tab=invoices");
  await history.page.getByRole("heading", { name: /Apex Industrial Supply Co./ }).first().waitFor({ timeout: 15000 });
  assert.ok((await history.page.locator("body").innerText()).includes("INV-2025-8841"));
  await history.context.close();

  const spFail = { active: true };
  const retry = await openPage(browser, "/dashboard/vendors/v-apex", {
    override: async ({ route, method, p }) => {
      if (method === "GET" && p === "/vendors/v-apex/statement" && spFail.active) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Supplier statement service unavailable" }) });
        return true;
      }
      return false;
    },
  });
  await retry.page.getByRole("heading", { name: "Unable to load supplier profile" }).waitFor({ timeout: 25000 });
  spFail.active = false;
  await retry.page.getByRole("button", { name: "Retry" }).click();
  await retry.page.getByRole("heading", { name: "Apex Industrial Supply Co." }).first().waitFor({ timeout: 15000 });
  await retry.context.close();
  return { overview: true, incomplete: true, history: true, retry: true };
});

// 11. Explicit loading, empty, denied and not-found states
await record("loading-empty-denied-not-found-states", async () => {
  const loading = await openPage(browser, "/dashboard/vendors/v-loading", { handler: { hang: ["/statement"] }, waitUntil: "domcontentloaded", settle: 500 });
  await loading.page.locator('[aria-label="Loading supplier profile"]').first().waitFor({ timeout: 15000 });
  await loading.context.close();

  const denied = await openPage(browser, "/dashboard/vendors/denied");
  await denied.page.getByRole("heading", { name: "Access restricted" }).first().waitFor({ timeout: 15000 });
  await denied.context.close();

  const missing = await openPage(browser, "/dashboard/vendors/missing");
  await missing.page.getByRole("heading", { name: "Supplier not found" }).first().waitFor({ timeout: 15000 });
  await missing.context.close();

  const failure = await openPage(browser, "/dashboard/vendors/failure");
  await failure.page.getByRole("heading", { name: "Unable to load supplier profile" }).first().waitFor({ timeout: 15000 });
  await failure.context.close();

  const empty = await openPage(browser, "/dashboard/vendors");
  await empty.page.getByLabel("Search suppliers").fill("zzzz-no-match");
  await empty.page.waitForTimeout(400);
  assert.ok((await empty.page.locator("body").innerText()).includes("No suppliers match"));
  await empty.context.close();

  const poLoading = await openPage(browser, "/dashboard/purchase-orders/po-loading", { handler: { hang: ["/purchase-orders/po-loading"] }, waitUntil: "domcontentloaded", settle: 500 });
  await poLoading.page.getByText("Loading purchase order details...").waitFor({ timeout: 15000 });
  await poLoading.context.close();

  const poDenied = await openPage(browser, "/dashboard/purchase-orders/denied");
  await poDenied.page.getByRole("heading", { name: "Access restricted" }).first().waitFor({ timeout: 15000 });
  await poDenied.context.close();

  const poMissing = await openPage(browser, "/dashboard/purchase-orders/missing");
  await poMissing.page.getByRole("heading", { name: "Purchase order not found" }).first().waitFor({ timeout: 15000 });
  await poMissing.context.close();
  return { supplier_loading: true, supplier_denied: true, supplier_not_found: true, supplier_failure: true, directory_empty: true, po_loading: true, po_denied: true, po_not_found: true };
});

// 12. URL parameters must not fabricate mutation outcomes
await record("no-url-param-mutation-fabrication", async () => {
  const fab = await openPage(browser, "/dashboard/purchase-orders/po-99412?state=success&receipt=GRN-9999&error=Receipt+failed&validation=1&submitting=1");
  await fab.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  const body = await fab.page.locator("body").innerText();
  assert.ok(!body.includes("recorded successfully"), "success banner must not derive from URL params");
  assert.ok(!body.includes("GRN-9999"), "fabricated receipt number must not appear");
  assert.ok(!body.includes("Failed to record goods receipt"), "failure state must not derive from URL params");
  assert.ok(!body.includes("Please fix"), "validation summary must not derive from URL params");
  assert.equal(fab.calls.filter((c) => c.method === "POST" && c.path === "/goods-receipts").length, 0, "no receipt POST from URL params");
  await fab.page.getByRole("button", { name: "Record Goods Receipt" }).first().click();
  const dialog = fab.page.getByRole("dialog", { name: "Record Goods Receipt" });
  await dialog.waitFor();
  assert.ok(await dialog.getByRole("button", { name: "Submit Goods Receipt" }).isVisible(), "normal form submit control present");
  assert.equal(await dialog.getByRole("alert").count(), 0, "no preloaded validation/failure alert in fresh form");
  await fab.context.close();
  return { url_params_ignored_for_mutations: true };
});

// 13. Connected invoices, supplier risk and matching exceptions integrate from approved APIs with honest fallbacks
await record("po-connected-invoices-risk-exceptions", async () => {
  const p = await openPage(browser, "/dashboard/purchase-orders/po-99412");
  await p.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await p.page.getByRole("tab", { name: /Goods Receipts/ }).click();
  await p.page.getByRole("button", { name: "Inspect GRN" }).first().click();
  await p.page.getByRole("heading", { name: /Receipt Evidence/ }).waitFor({ timeout: 5000 });
  await p.page.getByRole("heading", { name: "Connected Invoices" }).waitFor({ timeout: 15000 });
  await p.page.getByText("INV-2025-8841").first().waitFor({ timeout: 15000 });
  const text = await p.page.locator("body").innerText();
  assert.ok(text.includes("Connected Invoices"), "connected invoices card visible");
  assert.ok(text.includes("INV-2025-8841") && text.includes("INV-2025-8852"), "linked documents from GET /documents");
  assert.ok(text.includes("AP: Exception"), "AP status from /ap/documents/{id}/status");
  assert.ok(text.includes("AP: Matched"), "matched invoice status reflected");
  assert.ok(text.includes("Price Variance"), "matching exception from /ap/exceptions/{id}");
  assert.ok(text.includes("Invoice line unit price exceeds"), "exception message shown");
  assert.ok(text.includes("Risk"), "vendor risk badge from approved vendor detail API");
  assert.ok(text.includes("100 most recent workspace documents"), "bounded lookup disclosed honestly");
  await p.context.close();

  const err = await openPage(browser, "/dashboard/purchase-orders/po-99412", {
    override: async ({ route, method, p: path }) => {
      if (method === "GET" && /^\/ap\/documents\/[^/]+\/status$/.test(path)) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "AP status service unavailable" }) });
        return true;
      }
      if (method === "GET" && /^\/ap\/exceptions\/[^/]+$/.test(path)) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Exceptions service unavailable" }) });
        return true;
      }
      return false;
    },
  });
  await err.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  await err.page.getByRole("tab", { name: /Goods Receipts/ }).click();
  await err.page.getByRole("button", { name: "Inspect GRN" }).first().click();
  await err.page.getByRole("heading", { name: "Connected Invoices" }).waitFor({ timeout: 15000 });
  await err.page.getByText("AP status unavailable").first().waitFor({ timeout: 15000 });
  assert.ok((await err.page.locator("body").innerText()).includes("Tolerance exception details unavailable"), "honest exception fallback");
  await err.context.close();
  return { status_and_exceptions: true, honest_fallbacks: true };
});

// 14. Fail-closed permission gating when action-access errors (credits and receipts)
await record("fail-closed-access-error-gates-manage-actions", async () => {
  const override = async ({ route, method, p }) => {
    if (method === "GET" && p === "/ap/action-access") {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Action access service unavailable" }) });
      return true;
    }
    return false;
  };
  const v = await openPage(browser, "/dashboard/vendors/v-apex?state=apply-credit", { override });
  await v.page.getByRole("heading", { name: "Apex Industrial Supply Co." }).first().waitFor({ timeout: 15000 });
  assert.ok(await v.page.getByRole("button", { name: "Record supplier credit" }).first().isDisabled(), "record credit disabled when access errored");
  assert.ok(await v.page.getByRole("button", { name: "Apply to bill" }).first().isDisabled(), "apply credit disabled when access errored");
  assert.equal(await v.page.getByRole("dialog", { name: "Apply vendor credit" }).count(), 0, "URL dialog must stay closed when access errored");
  await v.context.close();

  const po = await openPage(browser, "/dashboard/purchase-orders/po-99412", { override });
  await po.page.getByRole("heading", { name: "PO-99412" }).first().waitFor({ timeout: 15000 });
  assert.ok(await po.page.getByRole("button", { name: "Record Goods Receipt" }).first().isDisabled(), "record goods receipt disabled when access errored");
  await po.context.close();
  return { supplier_credit_actions_gated: true, po_receipt_action_gated: true };
});

await browser.close();
fs.mkdirSync(OUT, { recursive: true });
const failed = results.filter((r) => r.status !== "passed");
fs.writeFileSync(path.join(OUT, "functional.json"), JSON.stringify({
  kind: "fixture-backed browser verification (intercepted /api/bff, not authenticated E2E)",
  base_url: BASE,
  passed: results.length - failed.length,
  failed: failed.length,
  results,
}, null, 2));
console.log(`FUNCTIONAL ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
