import { createRequire } from "node:module";
const require = createRequire("/tmp/freepi2-batch-v/frontend/");
const { chromium } = require("@playwright/test");
const BASE = "http://127.0.0.1:3100";
const A = "local-ws-a";
const B = "local-ws-b";

const po = (id, overrides = {}) => ({
  id,
  po_number: `PO-${id}`,
  vendor_id: "v-1",
  vendor_name: "Fixture Ltd",
  description: "Fixture commitment",
  amount: 10,
  matched_amount: 0,
  currency: "GBP",
  is_open: true,
  issued_date: "2026-11-01",
  expiry_date: null,
  status: "open",
  ...overrides,
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addCookies([{ name: "invoiai_bff_session", value: "x", url: BASE }]);
await ctx.addInitScript((ws) => {
  localStorage.setItem("active_workspace_id", ws);
  localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user: { user_id: "s", email: "e@x.test" }, activeWorkspace: { id: ws, name: ws === "local-ws-a" ? "Workspace A" : "Workspace B" } }, version: 3 }));
}, A);

const rowsA = Array.from({ length: 250 }, (_, i) => po(`a${i}`, { po_number: `PO-A-${String(i).padStart(3, "0")}` }));
const rowsB = [po("b-only", { po_number: "PO-B-ONLY", amount: 42 })];
let release = () => {};
const held = new Promise((r) => (release = r));
const seen = [];

const page = await ctx.newPage();
await page.route("**/api/bff/**", async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname;
  const org = req.headers()["x-org-id"] ?? "unknown";
  if (path.endsWith("/workspaces")) {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: A, name: "Workspace A", type: "business" }, { id: B, name: "Workspace B", type: "business" }]) });
    return;
  }
  if (path.endsWith("/purchase-orders")) {
    const limit = Math.min(Number(url.searchParams.get("limit") || 25), 200);
    const offset = Number(url.searchParams.get("offset") || 0);
    seen.push(`${org} offset=${offset}`);
    if (org === A && offset > 0) await held;
    const rows = org === B ? rowsB : rowsA;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: rows.slice(offset, offset + limit), total: rows.length, limit, offset }) });
    return;
  }
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
});

await page.goto(BASE + "/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);
console.log("SEEN-A:", seen.slice(0, 4));
await page.getByRole("button", { name: /Workspace A/ }).click();
await page.waitForTimeout(400);
const options = await page.getByRole("dialog").allInnerTexts();
console.log("DIALOG:", JSON.stringify(options).slice(0, 300));
await page.getByRole("button", { name: /Workspace B/ }).click();
await page.waitForTimeout(2500);
console.log("URL:", page.url(), "ACTIVE:", await page.evaluate(() => window.localStorage.getItem("active_workspace_id")));
release();
await page.goto(BASE + "/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3000);
console.log("SEEN-ALL:", seen);
const body = await page.locator("body").innerText();
console.log("HAS-B:", body.includes("PO-B-ONLY"), "HAS-A:", body.includes("PO-A-000"));
console.log("SNIPPET:", body.split("\n").filter((l) => /PO-|£|Could not|could not|error/i.test(l)).slice(0, 10));
await browser.close();
