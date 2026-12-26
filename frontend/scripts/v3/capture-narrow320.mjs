/**
 * Narrow 320px capture for the FreePi 1 Batch 1 boards (authenticated runtime).
 * Writes into the combined gallery screen folder. Usage:
 *   node scripts/v3/capture-narrow320.mjs <base> <outDir>
 */
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";
import { loginSynthetic } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";
import { mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const BASE = process.argv[2] ?? "http://localhost:3151";
const OUT = process.argv[3] ?? "/tmp/gal/freepi1/screens";
mkdirSync(OUT, { recursive: true });

const FRAMES = [
  { board: "HOME-01", route: "/dashboard" },
  { board: "AP-01", route: "/dashboard/work-queue" },
  { board: "AP-02", route: "/dashboard/work-queue?view=exceptions" },
  { board: "AP-03", route: "/dashboard/approvals" },
  { board: "SET-04", route: "/dashboard/settings/organization" },
  { board: "SET-05", route: "/dashboard/settings/organization-access" },
];

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 320, height: 700 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
});
const page = await ctx.newPage();
await loginSynthetic(page, { tenant: "A", base: BASE });

for (const frame of FRAMES) {
  await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForTimeout(1500);
  const file = path.join(OUT, `batch1-mobile320-${frame.board.toLowerCase()}.png`);
  await page.screenshot({ path: file });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  console.log(`${frame.board} 320 overflow=${overflow} ${hash.slice(0, 12)}`);
}
await browser.close();
