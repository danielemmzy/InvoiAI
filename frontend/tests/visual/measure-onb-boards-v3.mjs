// FreePi 3 — Batch 2 onboarding DOM measurements (text output only).
//
// Measures the eight owned ONB boards at 1440 / 768 / 390 / 320 and checks the
// approved geometry, route, heading, step label, overflow, clipping and control
// sizes. Writes a JSON receipt to disk; prints a compact text summary.
//
// node tests/visual/measure-onb-boards-v3.mjs
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-dom";
mkdirSync(OUT, { recursive: true });

const BUILD =
  process.env.BUILD_ID ||
  readFileSync(path.join(frontendRoot, ".next/BUILD_ID"), "utf8").trim();
const SHA = process.env.GIT_SHA || execSync("git rev-parse HEAD", { cwd: frontendRoot }).toString().trim();

const STORE = {
  state: {
    user: { user_id: "user-render", email: "owner@cedarline.test", plan: "free", usage: {} },
    isAuthenticated: true, sidebarOpen: false, uploadProgress: 0, activeWorkspace: null,
  },
  version: 3,
};

const SAVED = {
  name: "Cedarline Consulting Ltd",
  country: "GB",
  currency: "GBP",
  business_type: "registered_company",
  industry: "professional_services",
  company_size: "2-10",
  monthly_invoice_volume: "11-25",
  accounting_software: "quickbooks",
  invite_emails: ["finance@company.com"],
  approver_email: "",
};

const BOARDS = [
  { id: "ONB-01", heading: "Tell us how you work", route: "/onboarding?step=role", draft: { step: 1, data: {} }, shown: 1 },
  { id: "ONB-JOIN", heading: "Join an invited company", route: "/join", draft: { step: 1, data: {} }, shown: 1 },
  { id: "ONB-02", heading: "Your first company", route: "/onboarding?step=company", draft: { step: 1, data: SAVED }, shown: 2 },
  { id: "ONB-03", heading: "Business size and activity", route: "/onboarding?step=business", draft: { step: 2, data: SAVED }, shown: 3 },
  { id: "ONB-04", heading: "Connect accounting software", route: "/onboarding?step=software", draft: { step: 3, data: SAVED }, shown: 4 },
  { id: "ONB-05", heading: "Who will work with you?", route: "/onboarding?step=team", draft: { step: 4, data: SAVED }, shown: 5 },
  { id: "ONB-06", heading: "Secure your company", route: "/onboarding?step=security", draft: { step: 5, data: SAVED }, shown: 6 },
  { id: "ONB-07", heading: "Review and create company", route: "/onboarding?step=review", draft: { step: 6, data: SAVED }, shown: 7 },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

const browser = await chromium.launch();
const rows = [];

for (const board of BOARDS) {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await ctx.addCookies([{ name: "invoiai_bff_session", value: "fixture-local-render-only", domain: "127.0.0.1", path: "/" }]);
    await page.addInitScript((seed) => localStorage.setItem("invoiai-store", JSON.stringify(seed)), STORE);
    await page.route("**/api/bff/**", (r) => {
      const pathname = new URL(r.request().url()).pathname;
      const json = (b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (pathname.endsWith("/workspaces")) return json([]);
      if (pathname.endsWith("/onboarding/draft")) {
        if (r.request().method() === "GET") return json({ step: board.draft.step, completed: false, data: board.draft.data });
        return json({});
      }
      if (pathname.endsWith("/auth/mfa/factors")) return json({ factors: [], step_up_fresh: false });
      return json({});
    });

    await page.goto(`${BASE}${board.route}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);

    const m = await page.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
      };
      const heading = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
      const clipped = [...document.querySelectorAll("h1, p, label, button, a")]
        .filter((el) => !el.closest(".au-sr"))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0).length;
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      };
      const controls = [...document.querySelectorAll("button, input, select, textarea")]
        .filter((el) => visible(el) && !el.classList.contains("onb-link"))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName.toLowerCase(), id: el.id || null, h: +r.height.toFixed(1), w: +r.width.toFixed(1) };
        });
      const minControl = controls.reduce((m, c) => (m === null || c.h < m.h ? c : m), null);
      const textLinks = [...document.querySelectorAll(".onb-link")]
        .filter(visible)
        .map((el) => +el.getBoundingClientRect().height.toFixed(1));
      return {
        heading,
        pathname: window.location.pathname,
        step: document.querySelector(".onb-step")?.textContent?.trim() ?? "",
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        clipped,
        fontsLoaded: document.fonts.status === "loaded",
        card: box(".au-card"),
        brand: box(".au-brand"),
        form: box(".au-form"),
        title: box("h1"),
        controls: controls.length,
        minControl,
        textLinks,
      };
    });

    const expectedPath = board.route.split(/[?#]/)[0];
    const brandSplit = m.card && m.brand ? +(m.brand.w / m.card.w).toFixed(3) : null;
    const headingOk = m.heading.toLowerCase() === board.heading.toLowerCase();
    const routeOk = m.pathname === expectedPath;
    const stepOk = m.step === `STEP ${board.shown} OF 7`;
    // Approved geometry: the 38:62 split is the desktop composition; below the
    // breakpoint the brand panel becomes a compact top band (approved mobile
    // board) and the form column takes the full width.
    const geometryOk = vp.name === "desktop"
      ? brandSplit !== null && brandSplit >= 0.34 && brandSplit <= 0.42
      : m.card && m.brand && brandSplit !== null && brandSplit > 0.9 && m.brand.h <= 160;
    const controls44 = !m.minControl || m.minControl.h >= 44;
    const ok = !m.overflow && m.clipped === 0 && m.fontsLoaded && headingOk && routeOk && stepOk && geometryOk;

    rows.push({
      board: board.id,
      viewport: vp.name,
      viewportSize: { width: vp.width, height: vp.height },
      route: board.route,
      pathname: m.pathname,
      routeOk,
      heading: m.heading,
      expectedHeading: board.heading,
      headingOk,
      step: m.step,
      stepOk,
      brandSplit,
      geometryOk,
      overflow: m.overflow,
      scrollWidth: m.scrollWidth,
      clientWidth: m.clientWidth,
      clipped: m.clipped,
      controls: m.controls,
      minControl: m.minControl,
      textLinks: m.textLinks,
      controls44,
      box: { card: m.card, brand: m.brand, form: m.form, title: m.title },
      build: BUILD,
      sha: SHA,
      ok,
    });
    console.log(
      `${ok ? "OK " : "BAD"} ${board.id}/${vp.name} h1=${headingOk ? "ok" : `"${m.heading}"`} step=${stepOk ? "ok" : `"${m.step}"`} split=${brandSplit} minCtl=${m.minControl?.h ?? "-"}px${controls44 ? "" : " (<44 recorded)"} overflow=${m.overflow} clipped=${m.clipped}`,
    );
    await ctx.close();
  }
}

const rejected = rows.filter((r) => !r.ok);
const payload = {
  base: BASE,
  build: BUILD,
  sha: SHA,
  generatedAt: new Date().toISOString(),
  count: rows.length,
  rejected: rejected.length,
  rows,
};
const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
payload.digest = digest;
writeFileSync(path.join(OUT, "measurements.json"), JSON.stringify(payload, null, 2));

await browser.close();
console.log(`measured=${rows.length} rejected=${rejected.length} digest=${digest.slice(0, 16)}`);
if (rejected.length) process.exit(1);
