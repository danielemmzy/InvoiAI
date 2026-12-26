/**
 * Batch 1 procurement board capture — deterministic FIXTURE lane.
 *
 * Renders the real application components for the ten assigned boards at the
 * 1440x900 reference viewport and writes the frames plus a manifest.
 *
 * Usage:
 *   node visual-evidence/freepi2/batch1-procurement/capture.mjs [port] [outDir]
 *
 * The BFF answers are mocked in the browser (see fixtures.mjs); the app itself
 * is unmodified, no production authentication is bypassed and nothing is
 * written to any backend.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bffResolver } from "./fixtures.mjs";

// Playwright is installed in the frontend package; resolve it from there.
const require = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] ?? 3179);
const OUT = resolve(process.argv[3] ?? resolve(HERE, "captures"));
const BASE = `http://127.0.0.1:${PORT}`;

export const BOARDS = [
  { code: "PR-01", title: "Supplier directory", route: "/dashboard/vendors", panel: { page: 23, box: 0 } },
  { code: "PR-02", title: "Create supplier", route: "/dashboard/vendors/new", panel: null },
  { code: "PR-03", title: "Supplier profile", route: "/dashboard/vendors/ven-101", panel: { page: 24, box: 0 } },
  { code: "PR-04", title: "Edit supplier / status", route: "/dashboard/vendors/ven-101/edit", panel: null },
  { code: "PR-06", title: "Purchase order hub", route: "/dashboard/purchase-orders", panel: null },
  { code: "PR-07", title: "Create or edit purchase order", route: "/dashboard/purchase-orders/new", panel: { page: 27, box: 0 } },
  { code: "PR-07D", title: "Purchase order detail", route: "/dashboard/purchase-orders/po-100", panel: null },
  { code: "PR-08", title: "Goods receipt register", route: "/dashboard/purchase-orders?view=receipts", panel: { page: 28, box: 0 } },
  { code: "PR-09", title: "Record goods receipt", route: "/dashboard/purchase-orders/po-100/receipts/new", panel: null },
  { code: "PR-10", title: "Receipt evidence and details", route: "/dashboard/purchase-orders/po-100?evidence=grn-01", panel: { page: 29, box: 0 } },
];

async function run() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const results = [];

  for (const board of BOARDS) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "invoiai_bff_session", value: "fixture-lane", url: BASE },
    ]);

    const page = await context.newPage();
    await page.addInitScript((ws) => {
      localStorage.setItem("active_workspace_id", ws);
      localStorage.setItem(
        "invoiai-store",
        JSON.stringify({
          state: {
            user: { id: "user-1", email: "owner@cedarline.example" },
            isAuthenticated: true,
            activeWorkspace: { id: ws, name: "Cedarline Consulting", type: "business" },
          },
          version: 3,
        }),
      );
    }, "ws-cedarline");

    const seen = [];
    const resolveBff = bffResolver(seen);
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname.replace(/^\/api\/bff/, "");
      const answer = await resolveBff(pathname, url);
      await route.fulfill({
        status: answer.status,
        contentType: "application/json",
        body: JSON.stringify(answer.body),
      });
    });

    let httpStatus = null;
    try {
      const response = await page.goto(`${BASE}${board.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      httpStatus = response?.status() ?? null;
      await page.waitForFunction(() => {
        const h1 = document.querySelector("h1");
        return Boolean(h1 && h1.textContent && h1.textContent.trim().length > 2);
      }, { timeout: 25_000 }).catch(() => {});
      await page.waitForTimeout(1200);
    } catch (error) {
      seen.push(`NAVIGATION ERROR ${error.message}`);
    }

    const heading = await page.locator("h1").first().textContent().catch(() => null);
    const url = page.url();
    const file = `${board.code}.png`;
    await page.screenshot({ path: resolve(OUT, file), fullPage: false });

    results.push({
      code: board.code,
      title: board.title,
      route: board.route,
      httpStatus,
      url,
      heading: (heading ?? "").trim(),
      file,
      panel: board.panel,
      fixture: true,
      bffCalls: Array.from(new Set(seen)).sort(),
    });
    console.log(`${board.code} ${httpStatus} ${(heading ?? "").trim()} ← ${url}`);
    await context.close();
  }

  await browser.close();
  writeFileSync(resolve(OUT, "manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, boards: results }, null, 2));
  console.log(`\nwrote ${results.length} frames to ${OUT}`);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
