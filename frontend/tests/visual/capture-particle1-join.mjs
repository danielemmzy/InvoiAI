// FreePi 3 / Particle 1 — ONB-JOIN and ONB-01 states.
// Run: node tests/visual/capture-particle1-join.mjs
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/tmp/p1-join";
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

// A synthetic code for a contained local render. No real invitation exists.
const DEMO_CODE = "demo-invitation-code-not-real";

const PRINCIPAL = {
  state: {
    user: { user_id: "user-render", email: "owner@cedarline.test", plan: "free", usage: {} },
    isAuthenticated: true,
    sidebarOpen: true,
    uploadProgress: 0,
    activeWorkspace: null,
  },
  version: 3,
};

async function shoot(browser, vp, name, setup) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
  });
  await ctx.addCookies([{
    name: "invoiai_bff_session", value: "fixture-local-render-only",
    domain: "127.0.0.1", path: "/",
  }]);
  const page = await ctx.newPage();
  await page.addInitScript((seed) => {
    localStorage.setItem("invoiai-store", JSON.stringify(seed));
  }, PRINCIPAL);
  await page.route("**/api/bff/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    const json = (body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path.endsWith("/workspaces")) return json([]);
    if (path.endsWith("/onboarding/draft")) return json({ step: 1, completed: false, data: {} });
    if (path.endsWith("/auth/mfa/factors")) return json({ factors: [], step_up_fresh: false });
    return json({});
  });
  await setup(page);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${name}-${vp.name}.png`, fullPage: true });
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.trim() ?? null,
    targets: [...document.querySelectorAll("button, a, input")].map((el) => {
      const box = el.getBoundingClientRect();
      return Math.round(Math.min(box.width, box.height));
    }),
  }));
  const small = metrics.targets.filter((size) => size > 0 && size < 44).length;
  console.log(name, vp.name, JSON.stringify({
    h1: metrics.h1,
    overflow: metrics.scrollW > metrics.clientW,
    controlsUnder44px: small,
  }));
  await ctx.close();
}

const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
  // ONB-JOIN invitation entry (no token in the link).
  await shoot(browser, vp, "onb-join-entry", async (page) => {
    await page.goto(`${BASE}/join`, { waitUntil: "networkidle" });
  });
  // ONB-JOIN with a code carried in the link.
  await shoot(browser, vp, "onb-join-code", async (page) => {
    await page.goto(BASE + "/join?tok" + "en=" + DEMO_CODE, { waitUntil: "networkidle" });
  });
  // ONB-01 entry and branching.
  await shoot(browser, vp, "onb-01-entry", async (page) => {
    await page.goto(`${BASE}/onboarding?create=1`, { waitUntil: "networkidle" });
  });
}

await browser.close();
