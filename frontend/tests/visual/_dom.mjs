// Dump the geometry of the auth surface for comparison against a board.
// node _dom.mjs <baseUrl> <route> [width] [height]
import { chromium } from "@playwright/test";

const [, , base, route, wArg, hArg] = process.argv;
const width = Number(wArg ?? 1440), height = Number(hArg ?? 900);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.route("**/api/bff/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
await page.goto(`${base}${route}`, { waitUntil: "networkidle" });
await page.waitForTimeout(700);
const rows = await page.evaluate(() => {
  const sel = ".au-card,.au-brand,.au-form,.au-title,.au-lede,.au-label,.au-input,.au-check-row,.au-otp,.au-submit,.au-secondary,.au-link-row,.au-notice,.au-callout,.au-link-stack,.au-form-body,.au-codes,.au-label-row";
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    out.push({
      sel: el.className.split(" ")[0] + (el.className.includes("au-input") ? "" : ""),
      tag: el.tagName.toLowerCase(),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      text: (el.textContent || "").trim().slice(0, 34),
    });
  }
  return { rows: out, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
});
console.log(`${route} ${width}x${height} scrollW=${rows.scrollW} clientW=${rows.clientW}`);
for (const r of rows.rows) console.log(`  ${String(r.x).padStart(5)} ${String(r.y).padStart(5)} ${String(r.w).padStart(4)}x${String(r.h).padStart(3)}  ${r.sel.padEnd(14)} ${r.text}`);
await browser.close();
