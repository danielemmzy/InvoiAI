/**
 * Batch 2 — malformed-payload robustness sweep for FreePi 2's owned routes.
 *
 * Break-UI principle: the worst case is not ugly data, it is a payload of the
 * wrong shape. Each route is rendered while the BFF answers nonsense, and the
 * only acceptable outcomes are "renders" or "reports unreadable" — never a
 * TypeError in the error boundary. Deterministic; no backend, no providers.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");
const { WORKSPACE_ID } = await import("/tmp/freepi2/visual-evidence/freepi2/harness/fixtures.mjs");

const BASE = "http://127.0.0.1:3100";
const ROUTES = [
  ["suppliers-directory", "/dashboard/vendors"],
  ["supplier-profile", "/dashboard/vendors/v-overview"],
  ["po-hub", "/dashboard/purchase-orders"],
  ["po-detail", "/dashboard/purchase-orders/po-99412"],
  ["goods-receipt-register", "/dashboard/purchase-orders?view=receipts"],
  ["document-intake", "/dashboard/upload"],
  ["documents-history", "/dashboard/history"],
  ["batch-upload", "/dashboard/upload/batch"],
  ["batch-diagnostics", "/dashboard/upload/batch/diagnostics"],
  ["document-workbench", "/dashboard/document/doc-1"],
  ["document-ap-processing", "/dashboard/document/doc-1/ap-processing"],
];

/** Payloads a real contract violation can actually produce. */
const SHAPES = {
  empty: () => null,
  strings_not_objects: () => "unexpected",
  objects_missing_every_field: () => ({}),
  list_of_nulls: () => [null, null],
  wrong_types: () => ({ items: "nope", total: "many", data: 7, page: null }),
};

async function signIn(context) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  return context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: { user: { id: "local-user", email: "owner@northwind.example" }, isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" } },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });
}

const browser = await chromium.launch();
const rows = [];
for (const [slug, route] of ROUTES) {
  for (const [shapeName, body] of Object.entries(SHAPES)) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await signIn(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    page.on("console", (m) => { if (m.type() === "error" && /TypeError|Cannot read/.test(m.text())) errors.push(m.text().slice(0, 160)); });
    await page.route("**/api/bff/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) }));
    await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(700);
    const { h1, url } = await page.evaluate(() => ({
      h1: (document.querySelector("h1")?.textContent || "").trim().slice(0, 48),
      url: location.pathname,
    }));
    // Authentication must actually hold, otherwise "no crash" would only mean
    // 55 renders of the login page and would prove nothing.
    const unauthenticated = url.startsWith("/login");
    const crashed = /could not be displayed/i.test(h1) || errors.length > 0;
    rows.push({ slug, route, shape: shapeName, h1, url, unauthenticated, crashed, errors });
    await context.close();
  }
}
await browser.close();

const unauthenticated = rows.filter((r) => r.unauthenticated);
const out = "/tmp/freepi2/visual-evidence/freepi2/batch2/robustness-receipt.json";
fs.writeFileSync(out, JSON.stringify({
  base: BASE,
  total: rows.length,
  unauthenticated: unauthenticated.length,
  failures: rows.filter((r) => r.crashed),
  rows,
}, null, 2));
console.log(`checked ${rows.length} route x shape combinations`);
console.log(`unauthenticated (login redirect): ${unauthenticated.length}`);
for (const r of unauthenticated.slice(0, 3)) console.log(`  ! ${r.slug} ${r.shape} -> ${r.url}`);
const bad = rows.filter((r) => r.crashed);
console.log(`crashes: ${bad.length}`);
for (const r of bad) console.log(`  ${r.shape.padEnd(26)} ${r.slug}  ${r.h1}  ${r.errors[0] ?? ""}`);
