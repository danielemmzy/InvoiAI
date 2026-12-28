// FreePi 3 — Batch 2 onboarding board captures (ONB-01 … ONB-07, ONB-JOIN).
//
// Captures every assigned board at its approved reference viewport and state
// from the served production build. Rejects wrong-route, wrong-heading,
// overflow, duplicate and unsettled frames at capture time.
//
// node tests/visual/capture-onb-boards-v3.mjs
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT =
  process.env.OUT_DIR ||
  "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-captured";
mkdirSync(OUT, { recursive: true });

const BUILD =
  process.env.BUILD_ID ||
  readFileSync(path.join(frontendRoot, ".next/BUILD_ID"), "utf8").trim();
const SHA = process.env.GIT_SHA || execSync("git rev-parse HEAD", { cwd: frontendRoot }).toString().trim();
const DPR = 2;

const STORE = {
  state: {
    user: { user_id: "user-render", email: "owner@cedarline.test", plan: "free", usage: {} },
    isAuthenticated: true, sidebarOpen: false, uploadProgress: 0, activeWorkspace: null,
  },
  version: 3,
};

/* The three saved answers the approved ONB-02 board prints, exactly as the
   boards-v2 panel shows them. */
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

/* board -> route, draft state, expected heading */
const BOARDS = [
  { id: "ONB-01", board: "Tell us how you work", heading: "Tell us how you work", route: "/onboarding?step=role", draft: { step: 1, data: {} } },
  { id: "ONB-JOIN", board: "Join an invited company", heading: "Join an invited company", route: "/join", draft: { step: 1, data: {} } },
  { id: "ONB-02", board: "Your first company", heading: "Your first company", route: "/onboarding?step=company", draft: { step: 1, data: SAVED } },
  { id: "ONB-03", board: "Business size and activity", heading: "Business size and activity", route: "/onboarding?step=business", draft: { step: 2, data: SAVED } },
  { id: "ONB-04", board: "Connect accounting software", heading: "Connect accounting software", route: "/onboarding?step=software", draft: { step: 3, data: SAVED } },
  { id: "ONB-05", board: "Who will work with you?", heading: "Who will work with you?", route: "/onboarding?step=team", draft: { step: 4, data: SAVED } },
  { id: "ONB-06", board: "Secure your company", heading: "Secure your company", route: "/onboarding?step=security", draft: { step: 5, data: SAVED } },
  { id: "ONB-07", board: "Review and create company", heading: "Review and create company", route: "/onboarding?step=review", draft: { step: 6, data: SAVED } },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

const browser = await chromium.launch();
const manifest = [];
const seenHashes = new Set();

for (const board of BOARDS) {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: DPR, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await ctx.addCookies([{ name: "invoiai_bff_session", value: "fixture-local-render-only", domain: "127.0.0.1", path: "/" }]);
    await page.addInitScript((seed) => localStorage.setItem("invoiai-store", JSON.stringify(seed)), STORE);

    await page.route("**/api/bff/**", (r) => {
      const pathname = new URL(r.request().url()).pathname;
      const json = (b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (pathname.endsWith("/workspaces")) return json([]);
      if (pathname.endsWith("/onboarding/draft")) {
        if (r.request().method() === "GET") {
          return json({ step: board.draft.step, completed: false, data: board.draft.data });
        }
        return json({});
      }
      if (pathname.endsWith("/auth/mfa/factors")) return json({ factors: [], step_up_fresh: false });
      if (pathname.endsWith("/onboarding/complete")) return json({ workspace: { id: "w1" } });
      return json({});
    });

    await page.goto(`${BASE}${board.route}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);

    const m = await page.evaluate(() => {
      const heading = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
      const pendingImages = [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).length;
      // Screen-reader-only notes are clipped by design, so they are not a layout
      // failure. Everything a sighted reader can see must fit its own box.
      const clipped = [...document.querySelectorAll("h1, p, label, button, a")]
        .filter((el) => !el.closest(".au-sr"))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0).length;
      return {
        heading,
        pathname: window.location.pathname,
        step: document.querySelector(".onb-step")?.textContent?.trim() ?? "",
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        fontsLoaded: document.fonts.status === "loaded",
        pendingImages,
        clipped,
      };
    });

    const expectedPath = board.route.split(/[?#]/)[0];
    const file = `${OUT}/${board.id}-${vp.name}.png`;
    const png = await page.screenshot({ path: file });
    const sha256 = createHash("sha256").update(png).digest("hex");
    const duplicate = seenHashes.has(sha256);
    if (!duplicate) seenHashes.add(sha256);

    const settled = m.fontsLoaded && m.pendingImages === 0;
    const headingOk = m.heading.toLowerCase() === board.heading.toLowerCase();
    const routeOk = m.pathname === expectedPath;
    const ok = !m.overflow && headingOk && routeOk && settled && !duplicate && m.clipped === 0;

    manifest.push({
      board: board.id,
      boardTitle: board.board,
      viewport: vp.name,
      viewportSize: { width: vp.width, height: vp.height },
      dpr: DPR,
      route: board.route,
      pathname: m.pathname,
      state: `step=${board.draft.step}`,
      step: m.step,
      build: BUILD,
      sha: SHA,
      file,
      sha256,
      heading: m.heading,
      expectedHeading: board.heading,
      routeOk,
      headingOk,
      overflow: m.overflow,
      clipped: m.clipped,
      settled,
      duplicate,
      ok,
    });
    console.log(
      `${ok ? "OK " : "BAD"} ${board.id}/${vp.name} h1="${m.heading}" step="${m.step}" overflow=${m.overflow} clipped=${m.clipped} duplicate=${duplicate}`,
    );
    await ctx.close();
  }
}

const rejected = manifest.filter((r) => !r.ok);
writeFileSync(
  `${OUT}/manifest.json`,
  JSON.stringify(
    { base: BASE, build: BUILD, sha: SHA, dpr: DPR, boardCount: BOARDS.length, captureCount: manifest.length, rejections: rejected, boards: manifest },
    null,
    2,
  ),
);
await browser.close();
console.log(`accepted: ${manifest.length - rejected.length}/${manifest.length} · rejections: ${rejected.length}`);
if (rejected.length) process.exit(1);
