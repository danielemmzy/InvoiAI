// FreePi 3 / Particle 1 — onboarding boards ONB-02 … ONB-07.
// Run: node tests/visual/capture-particle1-onboarding.mjs
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/tmp/p1-onb";
mkdirSync(OUT, { recursive: true });

const DRAFT = {
  step: 1,
  completed: false,
  data: {
    name: "Cedarline Consulting Ltd", country: "GB", currency: "GBP",
    business_type: "registered_company", industry: "consulting",
    company_size: "2-10", monthly_invoice_volume: "11-25",
    accounting_software: "quickbooks", invite_emails: [], approver_email: "",
  },
};

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
  for (const step of [1, 2, 3, 4, 5, 6]) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
    });
    // The /onboarding route is behind the proxy's session check. This is a
    // fixture cookie for a local, contained render — no real session exists.
    await ctx.addCookies([{
      name: "invoiai_bff_session", value: "fixture-local-render-only",
      domain: "127.0.0.1", path: "/",
    }]);
    const page = await ctx.newPage();
    await page.route("**/api/bff/workspaces", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/bff/onboarding/draft", (r) =>
      r.request().method() === "GET"
        ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...DRAFT, step }) })
        : r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await page.route("**/api/bff/auth/mfa/factors", (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ factors: [], step_up_fresh: false }) }));

    await page.goto(`${BASE}/onboarding?create=1`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/onb-step${step}-${vp.name}.png`, fullPage: true });
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
    }));
    console.log(`step${step}-${vp.name}`, JSON.stringify(m), m.scrollW > m.clientW ? "OVERFLOW" : "ok");
    await ctx.close();
  }
}

await browser.close();
console.log("done");
