/**
 * Measure the implementation the same way measure-panels.py measures the
 * approved panel: exact CSS x/y of the composition's landmarks at the
 * reference viewport, so a defect is a number, not an impression.
 *
 * Usage:
 *   node visual-evidence/freepi2/batch1-procurement/measure-dom.mjs <port> <code> [selector ...]
 *
 * With no selectors it prints the landmarks every procurement board shares.
 */
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bffResolver } from "./fixtures.mjs";

const require = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] ?? 3181);
const CODE = process.argv[3] ?? "PR-01";
const EXTRA = process.argv.slice(4);
const BASE = `http://127.0.0.1:${PORT}`;

export const BOARDS = {
  "PR-01": { route: "/dashboard/vendors" },
  "PR-02": { route: "/dashboard/vendors/new" },
  "PR-03": { route: "/dashboard/vendors/ven-101" },
  "PR-04": { route: "/dashboard/vendors/ven-101/edit" },
  "PR-06": { route: "/dashboard/purchase-orders" },
  "PR-07": { route: "/dashboard/purchase-orders/new" },
  "PR-07D": { route: "/dashboard/purchase-orders/po-100" },
  "PR-08": { route: "/dashboard/purchase-orders?view=receipts" },
  "PR-09": { route: "/dashboard/purchase-orders/po-100/receipts/new" },
  "PR-10": { route: "/dashboard/purchase-orders/po-100?evidence=grn-01" },
};

const LANDMARKS = [
  ["h1", "h1"],
  ["subtitle", ".v3-page-header p, .v3-page-subtitle"],
  ["filter labels", ".sp-filter-row .v3-label"],
  ["filter controls", ".sp-filter-row .v3-input, .sp-filter-row .v3-select"],
  ["card grid", ".sp-card-grid"],
  ["card title", ".v3-summary-card-title, .v3-summary-card-label"],
  ["card figure", ".v3-summary-card-value"],
  ["table", ".v3-table"],
  ["thead", ".v3-table thead th"],
  ["row1", ".v3-table tbody tr:nth-child(1)"],
  ["row2", ".v3-table tbody tr:nth-child(2)"],
  ["pagination", ".sp-pagination"],
  ["action bar", ".sp-action-bar"],
  ["form grid", ".sp-form-grid"],
  ["canvas", ".sp-board-canvas"],
];

async function run() {
  const board = BOARDS[CODE];
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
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

  await page.goto(`${BASE}${board.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForFunction(() => {
    const h1 = document.querySelector("h1");
    return Boolean(h1 && h1.textContent && h1.textContent.trim().length > 2);
  }, { timeout: 25_000 }).catch(() => {});
  await page.waitForTimeout(1200);

  const selectors = EXTRA.length ? EXTRA.map((s) => [s, s]) : LANDMARKS;
  const measured = await page.evaluate((list) => {
    const out = [];
    for (const [label, selector] of list) {
      const nodes = Array.from(document.querySelectorAll(selector)).slice(0, 4);
      if (!nodes.length) {
        out.push({ label, missing: true });
        continue;
      }
      for (const node of nodes) {
        const r = node.getBoundingClientRect();
        const cs = window.getComputedStyle(node);
        out.push({
          label,
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
          fontSize: cs.fontSize,
          text: (node.textContent ?? "").trim().slice(0, 60),
        });
      }
    }
    return { out, docWidth: document.documentElement.scrollWidth, viewport: window.innerWidth };
  }, selectors);

  console.log(`=== ${CODE} ${board.route} @1440x900`);
  for (const m of measured.out) {
    if (m.missing) {
      console.log(`  ${m.label.padEnd(16)} — not present`);
      continue;
    }
    console.log(
      `  ${m.label.padEnd(16)} x=${String(m.x).padStart(4)} y=${String(m.y).padStart(4)} ` +
        `w=${String(m.w).padStart(4)} h=${String(m.h).padStart(3)} fs=${m.fontSize.padStart(6)}  ${m.text}`,
    );
  }
  if (measured.docWidth > measured.viewport) {
    console.log(`  HORIZONTAL OVERFLOW: document ${measured.docWidth} > viewport ${measured.viewport}`);
  }
  await browser.close();
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
