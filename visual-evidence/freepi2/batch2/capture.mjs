/**
 * Batch 2 board capture — the 31 assigned boards at three viewports.
 *
 *   desktop 1440x900 → the approved reference frame
 *   mobile   390x844 → the approved mobile proof frame's dimensions
 *   narrow   320x720 → the canonical responsive check (no approved frame)
 *
 * Usage:
 *   node visual-evidence/freepi2/batch2/capture.mjs [port] [outDir]
 *
 * The BFF answers are mocked in the browser (`./fixtures.mjs`); the app itself is
 * unmodified, no production authentication is bypassed and nothing is written to
 * any backend.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bffResolver } from "./fixtures.mjs";

const require = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const PORT = Number(process.argv[2] ?? 3180);
const OUT = resolve(process.argv[3] ?? resolve(HERE, "captures"));
const BASE = `http://127.0.0.1:${PORT}`;

/** The 31 assigned Batch 2 boards. */
export const BOARDS = [
  { code: "AP-04", title: "Documents · intake history", route: "/dashboard/history" },
  { code: "AP-05", title: "Upload and capture", route: "/dashboard/upload" },
  { code: "AP-05M", title: "Mobile capture review", route: "/dashboard/upload/capture" },
  { code: "AP-06", title: "Batch ingestion and diagnostics", route: "/dashboard/upload/batch?ids=doc-b1,doc-b2,doc-b3,doc-b4&name=B-001" },
  { code: "AP-07", title: "Processing / OCR wait", route: "/dashboard/document/doc-2" },
  { code: "AP-08C", title: "Confirm document classification", route: "/dashboard/document/doc-1/classify" },
  { code: "AP-08", title: "Document workbench · review", route: "/dashboard/document/doc-1" },
  { code: "AP-09", title: "Manual keying / correction", route: "/dashboard/document/doc-1/manual" },
  { code: "AP-10", title: "Match invoice to PO / receipt", route: "/dashboard/document/doc-1/ap-processing?step=matching" },
  { code: "AP-11", title: "GL coding and allocation", route: "/dashboard/document/doc-1/ap-processing?step=coding" },
  { code: "AP-12", title: "Exception resolution", route: "/dashboard/ap/exceptions" },
  { code: "AP-13", title: "Review and submit to approval", route: "/dashboard/document/doc-1/ap-processing?step=approval" },
  { code: "AP-14", title: "Approval decision", route: "/dashboard/approvals" },
  { code: "AP-15", title: "Approval history", route: "/dashboard/document/doc-1/approval-history" },
  { code: "PR-05", title: "Supplier credits register", route: "/dashboard/vendors/ven-101/credits" },
  { code: "PR-05A", title: "Record confirmed supplier credit", route: "/dashboard/vendors/ven-101/credits/new" },
  { code: "PR-05B", title: "Apply credit / history", route: "/dashboard/vendors/ven-101/credits/cr-1" },
  { code: "SRI-01", title: "Supplier reconciliation overview", route: "/dashboard/ap/reconciliation" },
  { code: "SRI-01Q", title: "All reconciliation cases", route: "/dashboard/ap/reconciliation/cases" },
  { code: "SRI-02", title: "Advances & pro forma requests", route: "/dashboard/ap/reconciliation/advances" },
  { code: "SRI-02R", title: "Review deposit request / record advance", route: "/dashboard/ap/reconciliation/advances/request/adv-001-atlas" },
  { code: "SRI-03", title: "Advance allocation case", route: "/dashboard/ap/reconciliation/advances/adv-001-atlas" },
  { code: "SRI-04", title: "Expected credits & refunds", route: "/dashboard/ap/reconciliation/credits" },
  { code: "SRI-05A", title: "Record a supplier claim", route: "/dashboard/ap/reconciliation/credits/new" },
  { code: "SRI-05", title: "Expected credit / refund case", route: "/dashboard/ap/reconciliation/credits/cr-exp-02-meridian" },
  { code: "SRI-06", title: "Delivery versus invoicing", route: "/dashboard/ap/reconciliation/delivery" },
  { code: "SRI-07", title: "Delivery / invoice discrepancy case", route: "/dashboard/ap/reconciliation/delivery/grni-03-nova" },
  { code: "SRI-08", title: "Supplier statements", route: "/dashboard/ap/reconciliation/statements" },
  { code: "SRI-09", title: "Statement comparison case", route: "/dashboard/ap/reconciliation/statements/syn-stmt-atlas" },
  { code: "SRI-10", title: "Month-end close checklist", route: "/dashboard/ap/reconciliation/close" },
  { code: "SRI-11", title: "Import reconciliation evidence", route: "/dashboard/ap/reconciliation/import" },
];

const VIEWPORTS = [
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
        await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
      });

      let httpStatus = null;
      try {
        const response = await page.goto(`${BASE}${board.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        httpStatus = response?.status() ?? null;
        await page
          .waitForFunction(() => {
            const h1 = document.querySelector("h1");
            return Boolean(h1 && h1.textContent && h1.textContent.trim().length > 2);
          }, { timeout: 25_000 })
          .catch(() => {});
        await page.waitForTimeout(900);
        if (board.code === "PR-05B") {
          // Drive the real controls so the preview shows an actual typed amount and
          // a chosen compatible invoice, never a fabricated default application.
          const select = page.locator('select[name="credit-invoice"]').first();
          if (await select.count()) {
            const options = await select.locator("option").evaluateAll((els) => els.map((el) => el.value));
            if (options.length > 1) await select.selectOption(options[1]);
          }
          const amount = page.locator('input[inputmode="decimal"]').first();
          if (await amount.count()) await amount.fill("400");
          await page.waitForTimeout(400);
        }
        if (board.code === "AP-05") {
          // Drive the real intake control so the selected-file card shows a real
          // file state (182 KB synthetic PDF), not an empty input.
          const input = page.locator('input[type="file"]').first();
          if (await input.count()) {
            const buffer = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(182 * 1024 - 9, 0x20)]);
            await input.setInputFiles({ name: "invoice-1001.pdf", mimeType: "application/pdf", buffer });
            await page.waitForTimeout(500);
          }
        }
      } catch (error) {
        seen.push(`NAVIGATION ERROR ${error.message}`);
      }

      const heading = await page.locator("h1").first().textContent().catch(() => null);
      const file = `${board.code}${viewport.suffix}.png`;
      const target = resolve(OUT, file);
      await page.screenshot({ path: target, fullPage: false });

      const health = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflow = doc.scrollWidth - window.innerWidth;
        const clipped = Array.from(document.querySelectorAll(".sp-board *, .sri-panels *"))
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
        httpStatus,
        url: page.url(),
        heading: (heading ?? "").trim(),
        file,
        sha256: sha256File(target),
        fixture: true,
        overflow: health.overflow,
        clipped: health.clipped,
        bffCalls: Array.from(new Set(seen)).sort(),
      });
      console.log(
        `${board.code}${viewport.suffix} ${httpStatus} "${(heading ?? "").trim()}" overflow=${health.overflow} clipped=${health.clipped.length}`,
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
