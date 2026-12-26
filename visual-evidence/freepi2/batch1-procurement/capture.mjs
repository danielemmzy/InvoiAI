/**
 * Batch 1 procurement board capture — deterministic FIXTURE lane.
 *
 * Renders the real application components for the ten assigned boards at the
 * three viewports this round is verified at:
 *
 *   desktop 1440x900  → the approved reference frame (compared with the panel)
 *   mobile   390x844  → the approved mobile proof frame's dimensions
 *   narrow   320x720  → the canonical responsive check (no approved frame)
 *
 * Usage:
 *   node visual-evidence/freepi2/batch1-procurement/capture.mjs [port] [outDir]
 *
 * The BFF answers are mocked in the browser (see fixtures.mjs); the app itself
 * is unmodified, no production authentication is bypassed and nothing is
 * written to any backend.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bffResolver } from "./fixtures.mjs";

// Playwright is installed in the frontend package; resolve it from there.
const require = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const PORT = Number(process.argv[2] ?? 3179);
const OUT = resolve(process.argv[3] ?? resolve(HERE, "captures"));
const BASE = `http://127.0.0.1:${PORT}`;

/** The ten owned boards with their corrected approved panel identity. */
export const BOARDS = [
  { code: "PR-01", title: "Supplier directory", route: "/dashboard/vendors", panel: { page: 23, position: "upper" } },
  { code: "PR-02", title: "Create supplier", route: "/dashboard/vendors/new", panel: { page: 23, position: "lower" } },
  { code: "PR-03", title: "Supplier profile", route: "/dashboard/vendors/ven-101", panel: { page: 24, position: "upper" } },
  { code: "PR-04", title: "Edit supplier / status", route: "/dashboard/vendors/ven-101/edit", panel: { page: 24, position: "lower" } },
  { code: "PR-06", title: "Purchase order hub", route: "/dashboard/purchase-orders", panel: { page: 26, position: "lower" } },
  { code: "PR-07", title: "Create or edit purchase order", route: "/dashboard/purchase-orders/new", panel: { page: 27, position: "upper" } },
  { code: "PR-07D", title: "Purchase order detail", route: "/dashboard/purchase-orders/po-100", panel: { page: 27, position: "lower" } },
  { code: "PR-08", title: "Goods receipt register", route: "/dashboard/purchase-orders?view=receipts", panel: { page: 28, position: "upper" } },
  { code: "PR-09", title: "Record goods receipt", route: "/dashboard/purchase-orders/po-100/receipts/new", panel: { page: 28, position: "lower" } },
  { code: "PR-10", title: "Receipt evidence and details", route: "/dashboard/purchase-orders/po-100?evidence=grn-01", panel: { page: 29, position: "upper" } },
];

/** viewport suffix → pixel size + DPR of the frame written to disk. */
export const VIEWPORTS = [
  { suffix: "", width: 1440, height: 900 },
  { suffix: "-m390", width: 390, height: 844 },
  { suffix: "-m320", width: 320, height: 720 },
];

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function provenance() {
  const git = (args) => {
    try {
      return execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  };
  let buildId = null;
  try {
    buildId = readFileSync(resolve(REPO, "frontend/.next/BUILD_ID"), "utf8").trim();
  } catch {
    buildId = null;
  }
  return {
    sourceSha: git(["rev-parse", "HEAD"]),
    implementationTreeDirty: Boolean(git(["status", "--porcelain", "--", "frontend/src", "frontend/public"])),
    frontendBuildId: buildId,
    browser: (() => {
      try {
        return `chromium ${execFileSync("node", ["-e", "console.log(require('playwright').chromium.executablePath())"], { cwd: resolve(REPO, "frontend"), encoding: "utf8" }).trim().split("/").pop()}`;
      } catch {
        return "chromium";
      }
    })(),
  };
}

async function run() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const results = [];
  const prov = provenance();

  for (const board of BOARDS) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
      });
      await context.addCookies([{ name: "invoiai_bff_session", value: "fixture-lane", url: BASE }]);

      const page = await context.newPage();
      await page.addInitScript((ws) => {
        localStorage.setItem("active_workspace_id", ws);
        localStorage.setItem(
          "invoiai-store",
          JSON.stringify({
            state: {
              user: { id: "user-1", email: "owner@cedarline.example" },
              isAuthenticated: true,
              activeWorkspace: { id: ws, name: "Cedarline Consulting", type: "business" },
            },
            version: 3,
          }),
        );
      }, "ws-cedarline");

      const seen = [];
      const resolveBff = bffResolver(seen);
      await page.route("**/api/bff/**", async (route) => {
        const url = new URL(route.request().url());
        const pathname = url.pathname.replace(/^\/api\/bff/, "");
        const answer = await resolveBff(pathname, url);
        await route.fulfill({
          status: answer.status,
          contentType: "application/json",
          body: JSON.stringify(answer.body),
        });
      });

      let httpStatus = null;
      try {
        const response = await page.goto(`${BASE}${board.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        httpStatus = response?.status() ?? null;
        await page.waitForFunction(() => {
          const h1 = document.querySelector("h1");
          return Boolean(h1 && h1.textContent && h1.textContent.trim().length > 2);
        }, { timeout: 25_000 }).catch(() => {});
        await page.waitForTimeout(1200);
      } catch (error) {
        seen.push(`NAVIGATION ERROR ${error.message}`);
      }

      const heading = await page.locator("h1").first().textContent().catch(() => null);
      const url = page.url();
      const file = `${board.code}${viewport.suffix}.png`;
      const target = resolve(OUT, file);
      await page.screenshot({ path: target, fullPage: false });

      // responsive health of the frame, measured on the same document
      const health = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflow = doc.scrollWidth - window.innerWidth;
        const clipped = Array.from(document.querySelectorAll(".sp-board *"))
          .filter((el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === "visible")
          .slice(0, 5)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`);
        return { overflow, clipped };
      });

      results.push({
        code: board.code,
        title: board.title,
        route: board.route,
        viewport: { width: viewport.width, height: viewport.height, dpr: 1, suffix: viewport.suffix },
        panel: board.panel,
        httpStatus,
        url,
        heading: (heading ?? "").trim(),
        file,
        sha256: sha256File(target),
        fixture: true,
        overflow: health.overflow,
        clipped: health.clipped,
        bffCalls: Array.from(new Set(seen)).sort(),
      });
      console.log(
        `${board.code}${viewport.suffix} ${httpStatus} ${(heading ?? "").trim()} overflow=${health.overflow} clipped=${health.clipped.length} ← ${url}`,
      );
      await context.close();
    }
  }

  await browser.close();
  writeFileSync(
    resolve(OUT, "manifest.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, provenance: prov, boards: results }, null, 2),
  );
  console.log(`\nwrote ${results.length} frames to ${OUT}`);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
