import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import path from "node:path";
import { seedBatch1 } from "./tests/visual/batch1-fixtures.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3167";
const OUT = path.resolve(process.cwd(), "..", "docs/product-audit/visual-evidence/batch-2/captures");
await mkdir(OUT, { recursive: true });
const DESKTOP = { width: 1140, height: 720 };
const MOBILE = { width: 390, height: 844 };

const FRAMES = [
  { slug: "ap-overview-desktop", route: "/dashboard/ap?view=overview", viewport: DESKTOP },
  { slug: "ap-invoices-desktop", route: "/dashboard/ap?view=invoices", viewport: DESKTOP },
  { slug: "ap-aging-desktop", route: "/dashboard/ap/aging", viewport: DESKTOP },
  { slug: "ap-exceptions-desktop", route: "/dashboard/ap/exceptions", viewport: DESKTOP },
  { slug: "ap-payments-desktop", route: "/dashboard/ap/payments", viewport: DESKTOP },
  { slug: "ap-insights-desktop", route: "/dashboard/insights", viewport: DESKTOP },
  { slug: "workspace-overview-desktop", route: "/dashboard", viewport: DESKTOP },
  { slug: "invoice-history-desktop", route: "/dashboard/history", viewport: DESKTOP },
  { slug: "approvals-desktop", route: "/dashboard/approvals", viewport: DESKTOP },
  { slug: "ap-overview-mobile", route: "/dashboard/ap?view=overview", viewport: MOBILE },
  { slug: "ap-aging-mobile", route: "/dashboard/ap/aging", viewport: MOBILE },
  { slug: "ap-payments-mobile", route: "/dashboard/ap/payments", viewport: MOBILE },
  { slug: "workspace-overview-mobile", route: "/dashboard", viewport: MOBILE },
];

// Extra endpoints these families read, on top of the shared Batch 1 fixtures.
async function extraRoutes(page) {
  await page.route("**/api/bff/ap/dashboard/aging**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      buckets: [
        { bucket: "current", label: "Current", amount: 748300, invoice_count: 120 },
        { bucket: "1_30", label: "1–30 days", amount: 61500, invoice_count: 32 },
        { bucket: "31_60", label: "31–60 days", amount: 25100, invoice_count: 18 },
        { bucket: "61_90", label: "61–90 days", amount: 5200, invoice_count: 8 },
        { bucket: "90_plus", label: "90+ days", amount: 2500, invoice_count: 8 },
      ],
      rows: [{ vendor_id: "v-1", vendor_name: "Apex Logistics", current: 41200, "1_30": 12000, "31_60": 2000, "61_90": 0, "90_plus": 0, total: 55200, currency: "USD", invoice_count: 14 }],
      currency: "USD",
    }) }));
  await page.route("**/api/bff/ap/payments**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], total: 0, page: { limit: 50, total: 0, has_more: false, next_cursor: null } }) }));
  await page.route("**/api/bff/ap/dashboard/top-vendors**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], currency: "USD" }) }));
  await page.route("**/api/bff/documents**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ documents: [], items: [], total: 0, page: 1, page_size: 20 }) }));
  await page.route("**/api/bff/documents/summary**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total: 214, accepted: 180, completed: 150, needs_attention: 11, processing: 3 }) }));
}

const browser = await chromium.launch();
const version = browser.version();
const sha = (b) => createHash("sha256").update(b).digest("hex");
const out = [];
for (const f of FRAMES) {
  const ctx = await browser.newContext({ viewport: f.viewport, deviceScaleFactor: 2, locale: "en-GB", timezoneId: "Europe/London", colorScheme: "light", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await seedBatch1(page, { state: "default" });
  await extraRoutes(page);
  await page.goto(BASE + f.route, { waitUntil: "load" });
  await page.waitForTimeout(2200);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const buf = await page.screenshot({ path: path.join(OUT, `${f.slug}.png`), fullPage: false });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  out.push({ slug: f.slug, file: `${f.slug}.png`, sha256: sha(buf), route: f.route, viewport: `${f.viewport.width}x${f.viewport.height}`, dpr: 2, overflowPx: overflow });
  await ctx.close();
  console.log("captured", f.slug, "overflow", overflow);
}
await writeFile(path.join(OUT, "capture-manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), candidateSha: execSync("git rev-parse HEAD", { cwd: process.cwd() }).toString().trim(), browser: `Chromium ${version}`, frames: out }, null, 2));
await browser.close();
