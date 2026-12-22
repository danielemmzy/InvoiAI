/**
 * Batch 2 — mobile overflow check for the owned routes.
 *
 * A 390px composition that scrolls sideways has clipped a column, an amount or
 * a primary action, and the screenshot alone will not tell you which. This
 * measures the document width against the viewport on every owned route.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const PORT = process.argv[2] || "3100";
const BASE = `http://127.0.0.1:${PORT}`;

const ROUTES = [
  ["suppliers-directory", "/dashboard/vendors"],
  ["supplier-profile", "/dashboard/vendors/v-overview"],
  ["supplier-statement-reconciliation", "/dashboard/vendors?state=statement&vendor=v-apex"],
  ["add-supplier-modal", "/dashboard/vendors?state=add-supplier"],
  ["po-hub", "/dashboard/purchase-orders"],
  ["po-detail", "/dashboard/purchase-orders/po-99412?state=populated"],
  ["goods-receipt-register", "/dashboard/purchase-orders?view=receipts"],
  ["document-intake", "/dashboard/upload"],
  ["documents-history", "/dashboard/history"],
  ["batch-upload", "/dashboard/upload/batch?ids=d-linked-1"],
  ["batch-diagnostics", "/dashboard/upload/batch/diagnostics?ids=d-linked-1"],
  ["intake-exceptions", "/dashboard/upload/exceptions"],
  ["document-workbench", "/dashboard/document/doc-1"],
  ["document-manual-keying", "/dashboard/document/doc-1/manual"],
  ["document-ap-processing", "/dashboard/document/doc-1/ap-processing"],
];

const browser = await chromium.launch();
const rows = [];
for (const [slug, route] of ROUTES) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  await context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: { user: { id: "local-user", email: "owner@northwind.example" }, isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" } },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });
  const page = await context.newPage();
  await page.route("**/api/bff/**", makeHandler({}));
  await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const measured = await page.evaluate(() => {
    const doc = document.documentElement;
    const widest = [...document.querySelectorAll("body *")]
      .map((el) => ({ el, right: el.getBoundingClientRect().right }))
      .filter((entry) => entry.right > doc.clientWidth + 1)
      .slice(0, 3)
      .map((entry) => `${entry.el.tagName.toLowerCase()}.${String(entry.el.className).split(" ")[0]} @${Math.round(entry.right)}px`);
    return {
      viewport: doc.clientWidth,
      scrollWidth: doc.scrollWidth,
      overflow: Math.max(0, doc.scrollWidth - doc.clientWidth),
      culprits: widest,
      h1: (document.querySelector("h1")?.textContent || "").trim().slice(0, 60),
    };
  });
  rows.push({ slug, route, ...measured });
  console.log(`${String(measured.overflow).padStart(4)}px  ${slug.padEnd(34)} h1="${measured.h1}"${measured.culprits.length ? `  widest: ${measured.culprits.join(", ")}` : ""}`);
  await context.close();
}
await browser.close();

const out = "/tmp/freepi2/visual-evidence/freepi2/batch2/mobile-overflow-receipt.json";
fs.writeFileSync(out, JSON.stringify({
  base: BASE, viewport: "390x844@2x", rows,
  overflowing: rows.filter((row) => row.overflow > 0).map((row) => row.slug),
}, null, 2));
console.log(`\n${rows.length} mobile routes · overflowing: ${rows.filter((row) => row.overflow > 0).length}`);
