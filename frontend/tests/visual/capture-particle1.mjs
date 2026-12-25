// FreePi 3 / Particle 1 — auth family screenshots for the V3 visual review.
// Run: node tests/visual/capture-particle1.mjs
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/tmp/p1-shots";
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900, dpr: 2 },
  { name: "tablet", width: 768, height: 1024, dpr: 2 },
  { name: "mobile", width: 390, height: 844, dpr: 2 },
  { name: "mobile-320", width: 320, height: 700, dpr: 2 },
];

const ROUTES = [
  { name: "forgot-password-default", path: "/forgot-password" },
  { name: "login-default", path: "/login" },
  { name: "signup-default", path: "/signup" },
];

const browser = await chromium.launch();
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.dpr,
    locale: "en-GB",
    timezoneId: "UTC",
    reducedMotion: "reduce",
  });
  const page = await ctx.newPage();
  for (const r of ROUTES) {
    await page.goto(`${BASE}${r.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${r.name}-${vp.name}.png`, fullPage: true });
    // Report the real geometry so overflow claims are measured, not assumed.
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
    }));
    console.log(`${r.name}-${vp.name}`, JSON.stringify(m), m.scrollW > m.clientW ? "OVERFLOW" : "ok");
  }
  await ctx.close();
}

// Interactive states for the reset request (T1 acceptance).
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC" });
const page = await ctx.newPage();

// invalid submit → no request
let requests = 0;
page.on("request", (r) => { if (r.url().includes("/auth/forgot-password")) requests++; });
await page.goto(`${BASE}/forgot-password`, { waitUntil: "networkidle" });
await page.getByRole("button", { name: /send reset link/i }).click();
await page.waitForTimeout(400);
console.log("empty-submit-requests:", requests);
await page.screenshot({ path: `${OUT}/forgot-empty-error-desktop.png`, fullPage: true });

// rate limit refusal
await page.route("**/auth/forgot-password", (route) =>
  route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ detail: "Too many requests" }) }));
await page.getByLabel(/account email/i).fill("alex@example.com");
await page.getByRole("button", { name: /send reset link/i }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/forgot-429-desktop.png`, fullPage: true });
console.log("429 text:", (await page.locator("[role=alert]").first().textContent())?.trim());
await page.unroute("**/auth/forgot-password");

// generic success
await page.route("**/auth/forgot-password", (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "ok" }) }));
await page.getByRole("button", { name: /send reset link/i }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/forgot-success-desktop.png`, fullPage: true });
console.log("success text:", (await page.locator("[role=status]").first().textContent())?.trim());

await ctx.close();
await browser.close();
console.log("done");
