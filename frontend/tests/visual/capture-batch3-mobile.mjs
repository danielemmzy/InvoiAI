/**
 * Mobile structural capture for the Batch 3 surfaces.
 *
 * No approved phone frames exist for the authentication, settings, billing,
 * team, integration or workspace families (see
 * `docs/product-audit/MISSING_DESIGN_REGISTER.md`, B5-MOB-01/02). This harness
 * therefore captures the implementation at 390×844 @2× for structural review
 * only: it records overflow, clipping, viewport containment and the rendered
 * heading, and it never claims pixel conformance to a reference that does not
 * exist.
 *
 * Usage: node tests/visual/capture-batch3-mobile.mjs [baseUrl]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const repoRoot = path.resolve(frontendRoot, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3172";
const out = path.join(repoRoot, "docs/product-audit/visual-evidence/batch-03-mobile");
fs.mkdirSync(out, { recursive: true });

const MOBILE = { width: 390, height: 844 };

// `authed` routes render inside the shared shell; the rest are standalone auth cards.
const FRAMES = [
  { slug: "m-reset-default", route: "/reset-password#access_token=mobile-probe", authed: false },
  { slug: "m-verify-default", route: "/verify-email?email=elena.vance%40acmecorp.com", authed: false },
  { slug: "m-forgot-password", route: "/forgot-password", authed: false },
  { slug: "m-settings-hub", route: "/dashboard/settings", authed: true },
  { slug: "m-settings-organization", route: "/dashboard/settings/organization?section=general", authed: true, fixtures: "settings" },
  { slug: "m-settings-denied", route: "/dashboard/settings/organization?section=general", authed: true, fixtures: "settings", settingsState: "denied" },
  { slug: "m-billing", route: "/dashboard/billing", authed: true, fixtures: "billing" },
  { slug: "m-team", route: "/dashboard/settings/organization-access", authed: true, fixtures: "team" },
  { slug: "m-integrations", route: "/integrations", authed: true, fixtures: "integrations" },
  { slug: "m-workspace-switcher", route: "/workspace", authed: true, fixtures: "workspace" },
];

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

const browser = await chromium.launch();
const receipts = [];

for (const frame of FRAMES) {
  const context = await browser.newContext({
    viewport: MOBILE,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "en-GB",
    timezoneId: "Europe/London",
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  if (frame.authed) {
    await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
    await context.addInitScript(sessionScript(), { workspace: workspaceId, path: frame.route });
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
  await page.route("**/api/bff/**", bffRoutes({ settings: frame.fixtures === "settings", settingsState: frame.settingsState, billing: frame.fixtures === "billing", team: frame.fixtures === "team", integrations: frame.fixtures === "integrations", workspaces: frame.fixtures === "workspace" }));
  await page.goto(`${base}${frame.route}`, { waitUntil: "networkidle" }).catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page.waitForTimeout(900);

  const diagnostics = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const overflowNodes = Array.from(document.querySelectorAll("body *"))
      .filter((el) => {
        if (!visible(el)) return false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll") return false;
        }
        const r = el.getBoundingClientRect();
        return r.right > width + 1 || r.left < -1;
      })
      .slice(0, 8)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)}`);
    return {
      heading: document.querySelector("h1")?.textContent?.trim() ?? null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      overflowNodes,
      docHeight: document.documentElement.scrollHeight,
    };
  });

  const file = path.join(out, `${frame.slug}.png`);
  const buffer = await page.screenshot({ path: file, fullPage: false });
  receipts.push({
    slug: frame.slug,
    route: frame.route,
    file: path.relative(repoRoot, file),
    sha256: sha256(buffer),
    heading: diagnostics.heading,
    viewport: `${MOBILE.width}x${MOBILE.height}`,
    dpr: 2,
    horizontal_overflow_px: diagnostics.overflow,
    overflowing_nodes: diagnostics.overflowNodes,
    document_height: diagnostics.docHeight,
    page_errors: errors,
    approved_mobile_reference: "NONE — no approved phone frame exists for this family (B5-MOB-01/02); structural review only",
  });
  console.log(JSON.stringify({ slug: frame.slug, heading: diagnostics.heading, overflow: diagnostics.overflow, nodes: diagnostics.overflowNodes.length }));
  await context.close();
}

fs.writeFileSync(
  path.join(out, "capture-manifest.json"),
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      source_sha: execSync("git rev-parse HEAD", { cwd: frontendRoot }).toString().trim(),
      build_id: fs.readFileSync(path.join(frontendRoot, ".next", "BUILD_ID"), "utf8").trim(),
      base,
      viewport: `${MOBILE.width}x${MOBILE.height}`,
      dpr: 2,
      note: "Structural captures only. No approved mobile frames exist for these families, so no pixel conformance is claimed or measurable.",
      frames: receipts,
    },
    null,
    2,
  ),
);
await browser.close();
console.log(`wrote ${receipts.length} mobile structural captures`);
