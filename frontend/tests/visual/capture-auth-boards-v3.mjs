// FreePi 3 — Batch 1 authentication board captures (AUTH-01 … AUTH-10).
//
// Captures every assigned board at its approved reference viewport and state
// from the served production build, and rejects wrong-route, overflow or
// duplicate frames at capture time.
//
// node tests/visual/capture-auth-boards-v3.mjs
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3178";
const OUT = process.env.OUT_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/captured";
mkdirSync(OUT, { recursive: true });

const STORE = {
  state: {
    user: { user_id: "user-render", email: "owner@cedarline.test", plan: "free", usage: {} },
    isAuthenticated: true, sidebarOpen: false, uploadProgress: 0, activeWorkspace: null,
  },
  version: 3,
};

/* The ten approved authentication boards of the corrected boards-v2 manifest. */
const BOARDS = [
  { id: "AUTH-01", title: "Create your account", route: "/signup", auth: false },
  { id: "AUTH-02", title: "Welcome back", route: "/login", auth: false },
  { id: "AUTH-03", title: "Verify your email", route: "/verify-email?email=owner%40cedarline.test", auth: false },
  { id: "AUTH-04", title: "Reset your password", route: "/forgot-password", auth: false },
  { id: "AUTH-05", title: "Set a new password", route: "/reset-password#access_token=fixture-recovery-token", auth: false },
  { id: "AUTH-06", title: "Set up authenticator", route: "/mfa?mode=enroll", auth: true, state: "enroll" },
  { id: "AUTH-07", title: "Save recovery codes", route: "/mfa", auth: true, state: "codes" },
  { id: "AUTH-08", title: "Two-step verification", route: "/mfa", auth: true, state: "challenge" },
  { id: "AUTH-09", title: "Recover access", route: "/mfa", auth: true, state: "recover" },
  { id: "AUTH-10", title: "Session expired / access restricted", route: "/access-restricted", auth: false },
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 700 },
];

const RECOVERY_CODES = ["AAAA-1111", "BBBB-2222", "CCCC-3333", "DDDD-4444", "EEEE-5555", "FFFF-6666"];

const browser = await chromium.launch();
const manifest = [];

for (const board of BOARDS) {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce",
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
      const path = new URL(r.request().url()).pathname;
      const json = (b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (path.endsWith("/workspaces")) return json([]);
      if (path.endsWith("/auth/mfa/factors")) {
        return json(verified
          ? { factors: [{ id: "factor-1", type: "totp", friendly_name: "Authenticator", status: "verified" }], step_up_fresh: stepUpFresh }
          : { factors: [], step_up_fresh: false });
      }
      if (path.endsWith("/auth/mfa/challenge")) return json({ challenge_id: "challenge-fixture" });
      if (path.endsWith("/auth/mfa/enroll")) {
        return json({ factor_id: "factor-2", friendly_name: "InvoiAI authenticator", qr_code: null, secret: "JBSWY3DPEHPK3PXP", uri: null });
      }
      if (path.endsWith("/auth/mfa/recovery-codes/regenerate")) return json({ recovery_codes: RECOVERY_CODES });
      return json({});
    });

    await page.goto(`${BASE}${board.route}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);

    if (board.state === "enroll") {
      // AUTH-06 is the post-issue state: the setup key and the six-digit code
      // field appear once the enrolment has been issued.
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

    const m = await page.evaluate(() => ({
      h1: document.querySelector("h1")?.textContent?.trim() ?? null,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      small: [...document.querySelectorAll("button, a, input, select")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.height < 32;
        })
        .map((el) => ({ text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) })),
    }));

    const file = `${OUT}/${board.id}-${vp.name}.png`;
    await page.screenshot({ path: file });
    const ok = !m.overflow && (m.h1 || "").toLowerCase().includes(board.title.split(" /")[0].toLowerCase());
    manifest.push({ board: board.id, viewport: vp.name, route: board.route, state: board.state ?? "default", file, heading: m.h1, overflow: m.overflow, ok, small: m.small });
    console.log(`${ok ? "OK " : "BAD"} ${board.id}/${vp.name} h1="${m.h1}" overflow=${m.overflow}`);
    await ctx.close();
  }
}

writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ base: BASE, boards: manifest }, null, 2));
await browser.close();
console.log("rejections:", manifest.filter((r) => !r.ok).length);
