/**
 * Batch U — before/after route gallery capture.
 *
 * Renders the same routes at the same viewport, DPR and fixture set on two
 * builds (the Batch T predecessor and the Batch U candidate) so the Product
 * Owner can inspect each screen independently.
 *
 * Usage: node batch-u/capture-routes.mjs <port> <outputDir> <label>
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outDir = process.argv[3];
const label = process.argv[4] || "capture";
const BASE = `http://127.0.0.1:${port}`;

if (!outDir) {
  console.error("usage: node capture-routes.mjs <port> <outputDir> <label>");
  process.exit(1);
}
fs.mkdirSync(path.join(outDir, "desktop"), { recursive: true });
fs.mkdirSync(path.join(outDir, "mobile"), { recursive: true });

/** Every owned dashboard surface, plus the two required mobile compositions. */
const ROUTES = [
  { slug: "work-queue", route: "/dashboard/work-queue" },
  { slug: "overview", route: "/dashboard" },
  { slug: "invoices", route: "/dashboard/ap" },
  { slug: "exceptions", route: "/dashboard/ap/exceptions" },
  { slug: "approvals", route: "/dashboard/approvals" },
  { slug: "suppliers-directory", route: "/dashboard/vendors" },
  { slug: "supplier-profile", route: "/dashboard/vendors/v-overview" },
  { slug: "supplier-statement-reconciliation", route: "/dashboard/vendors?state=statement&vendor=v-apex" },
  { slug: "add-supplier-modal", route: "/dashboard/vendors?state=add-supplier" },
  { slug: "po-hub", route: "/dashboard/purchase-orders" },
  { slug: "po-detail", route: "/dashboard/purchase-orders/po-99412?state=populated" },
  { slug: "goods-receipt-register", route: "/dashboard/purchase-orders?view=receipts" },
  { slug: "document-intake", route: "/dashboard/upload" },
  { slug: "documents-history", route: "/dashboard/history" },
  { slug: "reports-insights", route: "/dashboard/insights" },
  { slug: "settings", route: "/dashboard/settings" },
  { slug: "team", route: "/dashboard/settings/organization-access" },
  { slug: "billing", route: "/dashboard/billing" },
  { slug: "integrations", route: "/integrations" },
];

const MOBILE_ROUTES = [
  { slug: "mobile-suppliers-directory", route: "/dashboard/vendors" },
  { slug: "mobile-po-detail", route: "/dashboard/purchase-orders/po-99412?state=populated" },
];

async function signIn(context) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  return context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "owner@northwind.example" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });
}

async function capture(browser, job, group, viewport, dpr) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr, reducedMotion: "reduce" });
  await signIn(context);
  const page = await context.newPage();
  await page.route("**/api/bff/**", makeHandler({}));
  // Typed aggregate endpoints the shared fixture set answers as lists. Supplied
  // with their real contract shape (api/ap.ts) so both builds render the page
  // instead of an error boundary, keeping the comparison about the shell.
  await page.route("**/api/bff/ap/dashboard/summary*", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ currency: "USD", open_invoices: 0, total_amount: 0, total_paid: 0, open_amount: 0, overdue_amount: 0, payables_by_month: [], by_currency: [] }),
  }));
  await page.route("**/api/bff/ap/dashboard/aging*", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ currency: "USD", buckets: [], total_open: 0 }),
  }));
  await page.route("**/api/bff/ap/erp-sync*", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ items: [], next_cursor: null, total: 0 }),
  }));
  await page.goto(`${BASE}${job.route}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
  await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
  await page.waitForTimeout(1200);
  const file = path.join(outDir, group, `${job.slug}.png`);
  await page.screenshot({ path: file, fullPage: false, animations: "disabled" });
  const shot = await page.evaluate(() => {
    const rail = document.querySelector('aside[aria-label="Primary navigation"]');
    const legacy = document.querySelector(".sidebar");
    return {
      canonical_shell: Boolean(rail),
      legacy_shell: Boolean(legacy),
      rail_width: rail ? Math.round(rail.getBoundingClientRect().width) : null,
      header_h: document.querySelector("header.sk-topbar") ? Math.round(document.querySelector("header.sk-topbar").getBoundingClientRect().height) : null,
      h1: (document.querySelector("h1")?.textContent || "").trim().slice(0, 60),
    };
  });
  await context.close();
  return { slug: job.slug, group, file, viewport, dpr, ...shot };
}

const browser = await chromium.launch();
const rows = [];
for (const job of ROUTES) rows.push(await capture(browser, job, "desktop", { width: 1440, height: 900 }, 2));
for (const job of MOBILE_ROUTES) rows.push(await capture(browser, job, "mobile", { width: 390, height: 844 }, 2));
await browser.close();

const manifestFile = path.join(outDir, `manifest-${label}.json`);
fs.writeFileSync(manifestFile, JSON.stringify({ label, base: BASE, viewport: { desktop: "1440x900@2", mobile: "390x844@2" }, rows }, null, 2));
console.log(`${label}: ${rows.length} captures -> ${outDir}`);
for (const row of rows) console.log(`${row.group}/${row.slug} canonical_shell=${row.canonical_shell} legacy_shell=${row.legacy_shell} h1="${row.h1}"`);
