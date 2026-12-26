// FreePi 3 — Batch 1 authentication board captures (AUTH-01 … AUTH-10).
//
// Captures every assigned board at its approved reference viewport and state
// from the served production build. Rejects wrong-route, wrong-heading,
// overflow, duplicate and unsettled frames at capture time.
//
// node tests/visual/capture-auth-boards-v3.mjs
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
  "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/captured";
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

/* The ten approved authentication boards of the corrected boards-v2 manifest. */
const BOARDS = [
  { id: "AUTH-01", board: "Create your account", heading: "Create your account", route: "/signup", auth: false },
  { id: "AUTH-02", board: "Sign in", heading: "Welcome back", route: "/login", auth: false },
  { id: "AUTH-03", board: "Verify your email", heading: "Verify your email", route: "/verify-email?email=owner%40cedarline.test", auth: false },
  { id: "AUTH-04", board: "Reset your password", heading: "Reset your password", route: "/forgot-password", auth: false },
  { id: "AUTH-05", board: "Set a new password", heading: "Set a new password", route: "/reset-password#access_token=fixture-recovery-token", auth: false },
  { id: "AUTH-06", board: "Set up authenticator", heading: "Set up authenticator", route: "/mfa?mode=enroll", auth: true, state: "enroll" },
  { id: "AUTH-07", board: "Save recovery codes", heading: "Save recovery codes", route: "/mfa", auth: true, state: "codes" },
  { id: "AUTH-08", board: "Two-step verification", heading: "Two-step verification", route: "/mfa", auth: true, state: "challenge" },
  { id: "AUTH-09", board: "Recover access", heading: "Recover access", route: "/mfa", auth: true, state: "recover" },
  { id: "AUTH-10", board: "Session expired / access restricted", heading: "Session expired / access restricted", route: "/access-restricted", auth: false },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

const RECOVERY_CODES = ["AAAA-1111", "BBBB-2222", "CCCC-3333", "DDDD-4444", "EEEE-5555", "FFFF-6666"];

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
    if (board.auth) {
      await ctx.addCookies([{ name: "invoiai_bff_session", value: "fixture-local-render-only", domain: "127.0.0.1", path: "/" }]);
      await page.addInitScript((seed) => localStorage.setItem("invoiai-store", JSON.stringify(seed)), STORE);
    }
    const verified = board.state === "challenge" || board.state === "recover" || board.state === "codes";
    // AUTH-08 draws the challenge with no fresh step-up, so the board carries
    // no recovery-code replacement affordance.
    const stepUpFresh = board.state === "codes";
    await page.route("**/api/bff/**", (r) => {
      const pathname = new URL(r.request().url()).pathname;
      const json = (b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (pathname.endsWith("/workspaces")) return json([]);
      if (pathname.endsWith("/auth/mfa/factors")) {
        return json(verified
          ? { factors: [{ id: "factor-1", type: "totp", friendly_name: "Authenticator", status: "verified" }], step_up_fresh: stepUpFresh }
          : { factors: [], step_up_fresh: false });
      }
      if (pathname.endsWith("/auth/mfa/challenge")) return json({ challenge_id: "challenge-fixture" });
      if (pathname.endsWith("/auth/mfa/enroll")) {
        return json({ factor_id: "factor-2", friendly_name: "InvoiAI authenticator", qr_code: null, secret: "JBSWY3DPEHPK3PXP", uri: null });
      }
      if (pathname.endsWith("/auth/mfa/recovery-codes/regenerate")) return json({ recovery_codes: RECOVERY_CODES });
      return json({});
    });

    await page.goto(`${BASE}${board.route}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);

    if (board.state === "enroll") {
      await page.getByRole("button", { name: /Start setup/i }).click();
      await page.waitForTimeout(600);
    }
    if (board.state === "codes") {
      await page.getByRole("button", { name: /Replace recovery codes/i }).click();
      await page.waitForTimeout(600);
    }
    if (board.state === "recover") {
      await page.getByRole("button", { name: /Use recovery code/i }).click();
      await page.waitForTimeout(400);
    }
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);

    const m = await page.evaluate(() => {
      const heading = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
      const fonts = document.fonts;
      const pendingImages = [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).length;
      return {
        heading,
        pathname: window.location.pathname,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        fontsLoaded: fonts.status === "loaded",
        pendingImages,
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
    const ok = !m.overflow && headingOk && routeOk && settled && !duplicate;

    manifest.push({
      board: board.id,
      boardTitle: board.board,
      viewport: vp.name,
      viewportSize: { width: vp.width, height: vp.height },
      dpr: DPR,
      route: board.route,
      pathname: m.pathname,
      state: board.state ?? "default",
      build: BUILD,
      sha: SHA,
      file,
      sha256,
      heading: m.heading,
      expectedHeading: board.heading,
      routeOk,
      headingOk,
      overflow: m.overflow,
      settled,
      duplicate,
      ok,
    });
    console.log(
      `${ok ? "OK " : "BAD"} ${board.id}/${vp.name} h1="${m.heading}" overflow=${m.overflow} duplicate=${duplicate} settled=${settled}`,
    );
    await ctx.close();
  }
}

function rejections() {
  return manifest.filter((r) => !r.ok);
}

const rejected = rejections();
writeFileSync(
  `${OUT}/manifest.json`,
  JSON.stringify(
    {
      base: BASE,
      build: BUILD,
      sha: SHA,
      dpr: DPR,
      boardCount: BOARDS.length,
      captureCount: manifest.length,
      rejections: rejected,
      boards: manifest,
    },
    null,
    2,
  ),
);
await browser.close();
console.log(`accepted: ${manifest.length - rejected.length}/${manifest.length} · rejections: ${rejected.length}`);
if (rejected.length) process.exit(1);
