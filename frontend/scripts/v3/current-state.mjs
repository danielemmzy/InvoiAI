#!/usr/bin/env node
/**
 * Quick current-state captures for the Batch 1 correction pass.
 * Usage: node scripts/v3/current-state.mjs <outDir> [base] [slugSubset]
 */
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";
import fs from "node:fs";
import path from "node:path";
import { loginSynthetic } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

const OUT = process.argv[2] ?? "/tmp/current";
const BASE = process.argv[3] ?? "http://localhost:3141";
const ONLY = process.argv[4] ?? "";
fs.mkdirSync(OUT, { recursive: true });

const FRAMES = [
  { slug: "home", route: "/dashboard", heading: "Finance overview" },
  { slug: "work-queue", route: "/dashboard/work-queue", heading: "Work Queue · Invoices" },
  { slug: "approvals", route: "/dashboard/approvals", heading: "Work Queue · Approvals" },
  { slug: "settings-company", route: "/dashboard/settings/organization", heading: "Company details" },
  { slug: "settings-access", route: "/dashboard/settings/organization-access", heading: "Team and access" },
].filter((f) => !ONLY || ONLY.split(",").includes(f.slug));

const browser = await chromium.launch();

async function openAuthed(browser, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London" });
  const page = await ctx.newPage();
  await loginSynthetic(page, { tenant: "A", base: BASE });
  return { ctx, page };
}

async function settle(page, frame, tries = 3) {
  for (let i = 0; i < tries; i += 1) {
    await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2200);
    const h1 = (await page.locator("h1").first().textContent().catch(() => ""))?.trim() ?? "";
    if (h1 === frame.heading && page.url().startsWith(`${BASE}${frame.route}`)) return { h1, ok: true };
    // Re-authenticate (MFA grace can expire across rapid navigations).
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await page.waitForTimeout(600);
    await loginSynthetic(page, { tenant: "A", base: BASE }).catch(() => {});
  }
  const h1 = (await page.locator("h1").first().textContent().catch(() => ""))?.trim() ?? "";
  return { h1, ok: false };
}

{
  const { ctx, page } = await openAuthed(browser, { width: 1440, height: 900 });
  for (const f of FRAMES) {
    const r = await settle(page, f);
    await page.screenshot({ path: path.join(OUT, `desktop-${f.slug}.png`), clip: { x: 0, y: 0, width: 1440, height: 900 } });
    console.log(`desktop ${f.slug}\th1="${r.h1}"\t${r.ok ? "OK" : "MISMATCH"}`);
  }
  await ctx.close();
}

{
  const { ctx, page } = await openAuthed(browser, { width: 390, height: 844 });
  for (const f of FRAMES) {
    const r = await settle(page, f);
    await page.screenshot({ path: path.join(OUT, `mobile-${f.slug}.png`) });
    console.log(`mobile ${f.slug}\t${r.ok ? "OK" : "MISMATCH h1=" + r.h1}`);
  }
  await ctx.close();
}

await browser.close();
console.log("done ->", OUT);
