// FreePi 3 — capture the owned authentication + onboarding family for scoring.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/tmp/p1-auth";
mkdirSync(OUT, { recursive: true });

const DRAFT = {
  step: 1, completed: false,
  data: {
    name: "Cedarline Consulting Ltd", country: "GB", currency: "GBP",
    business_type: "registered_company", industry: "consulting",
    company_size: "2-10", monthly_invoice_volume: "11-25",
    accounting_software: "quickbooks", invite_emails: [], approver_email: "",
  },
};

const ROUTES = [
  { name: "auth-login", path: "/login", auth: false },
  { name: "auth-signup", path: "/signup", auth: false },
  { name: "auth-verify", path: "/verify-email?email=owner%40cedarline.test", auth: false },
  { name: "auth-forgot", path: "/forgot-password", auth: false },
  { name: "auth-mfa", path: "/mfa", auth: true },
  { name: "onb-01", path: "/onboarding?create=1", auth: true, emptyDraft: true },
  { name: "onb-join", path: "/join", auth: true },
  ...Array.from({ length: 6 }, (_, i) => ({ name: `onb-0${i + 2}`, path: "/onboarding?create=1", auth: true, step: i + 1 })),
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

const STORE = {
  state: {
    user: { user_id: "user-render", email: "owner@cedarline.test", plan: "free", usage: {} },
    isAuthenticated: true, sidebarOpen: true, uploadProgress: 0, activeWorkspace: null,
  },
  version: 3,
};

const browser = await chromium.launch();
for (const vp of VIEWPORTS) {
  for (const route of ROUTES) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    if (route.auth) {
      await ctx.addCookies([{ name: "invoiai_bff_session", value: "fixture-local-render-only", domain: "127.0.0.1", path: "/" }]);
      await page.addInitScript((seed) => localStorage.setItem("invoiai-store", JSON.stringify(seed)), STORE);
    }
    await page.route("**/api/bff/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      const json = (b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (path.endsWith("/workspaces")) return json([]);
      if (path.endsWith("/onboarding/draft")) {
        return json(r.request().method() === "GET"
          ? (route.emptyDraft ? { step: 1, completed: false, data: {} } : { ...DRAFT, step: route.step ?? 1 })
          : {});
      }
      if (path.endsWith("/auth/mfa/factors")) return json({ factors: [], step_up_fresh: false });
      return json({});
    });
    await page.goto(`${BASE}${route.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/${route.name}-${vp.name}.png` });
    const m = await page.evaluate(() => ({
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    console.log(route.name, vp.name, JSON.stringify(m));
    await ctx.close();
  }
}
await browser.close();
