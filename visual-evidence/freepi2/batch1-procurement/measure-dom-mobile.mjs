/**
 * Measure the implementation at the 390x844 approved mobile frame, same way
 * measure-mobile.py measures the approved panel.
 *
 * Usage:
 *   node visual-evidence/freepi2/batch1-procurement/measure-dom-mobile.mjs <port> <code> [selector ...]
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
  ["header wordmark", ".v3m-wordmark"],
  ["header company", ".v3m-company"],
  ["header team", ".v3m-team-tile"],
  ["crumb band", ".v3m-crumbbar"],
  ["h1", "h1"],
  ["subtitle", ".v3-page-header p, .v3-page-subtitle"],
  ["form grid", ".sp-form-grid"],
  ["form field label", ".sp-form-grid .v3-label, .sp-form-grid label"],
  ["form field input", ".sp-form-grid .v3-input, .sp-form-grid .v3-select"],
  ["card grid", ".sp-card-grid"],
  ["card", ".sp-card-grid > *"],
  ["table card", ".v3-table tbody tr"],
  ["records band", ".v3-table-wrap"],
  ["filter row", ".sp-filter-row"],
  ["filter control", ".sp-filter-row .v3-input, .sp-filter-row .v3-select"],
  ["pagination", ".sp-pagination"],
  ["action bar", ".v3m-actionwrap"],
  ["bottom nav", ".v3m-bottomnav"],
];

async function run() {
  const board = BOARDS[CODE];
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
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
          text: (node.textContent ?? "").trim().slice(0, 50),
        });
      }
    }
    return { out, docWidth: document.documentElement.scrollWidth, viewport: window.innerWidth };
  }, selectors);

  console.log(`=== ${CODE} ${board.route} @390x844`);
  for (const m of measured.out) {
    if (m.missing) {
      console.log(`  ${m.label.padEnd(18)} — not present`);
      continue;
    }
    console.log(
      `  ${m.label.padEnd(18)} x=${String(m.x).padStart(4)} y=${String(m.y).padStart(4)} ` +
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
