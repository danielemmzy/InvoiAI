/**
 * Diagnostics: print the box model of the same anchors on the approved reference
 * HTML and on the running application, side by side. Use it to find the cause of a
 * frame discrepancy before changing any style.
 *
 * Usage: node tests/visual/frame-probe.mjs <frame-slug> [--base=http://127.0.0.1:3111]
 */
import path from "node:path";
import { createRequire } from "node:module";
import { frameBySlug, REFERENCE_ROOT } from "./frames.mjs";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const frontendRoot = path.resolve(here, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const slug = process.argv[2];
const base = (process.argv.find((a) => a.startsWith("--base=")) ?? "--base=http://127.0.0.1:3111").slice(7);
const frame = frameBySlug(slug);

const SELECTORS = [
  ["brand", ".sfa-card-brand"],
  ["card", "main > section, section.sfa-card"],
  ["title", "h1"],
  ["lede", "section p"],
  ["form", "form"],
  ["field1", "form > div, form > .sfa-field"],
  ["label", "label"],
  ["input", "input"],
  ["submit", "button[type=submit]"],
];

async function boxes(page, selectors) {
  return page.evaluate((selectors) => {
    return selectors.map(([name, selector]) => {
      const el = document.querySelector(selector);
      if (!el) return { name, found: false };
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        name,
        box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
        margin: cs.margin,
        padding: cs.padding,
        gap: cs.gap,
        font: `${cs.fontSize}/${cs.lineHeight} ${cs.fontWeight}`,
      };
    });
  }, selectors);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: frame.viewport, deviceScaleFactor: 2, locale: "en-GB", timezoneId: "Europe/London", reducedMotion: "reduce" });

const ref = await ctx.newPage();
await ref.goto(`file://${path.join(REFERENCE_ROOT, frame.reference, `${frame.reference}.html`)}`, { waitUntil: "networkidle" });
await ref.evaluate(() => document.fonts.ready);
const refBoxes = await boxes(ref, SELECTORS);

const app = await ctx.newPage();
await app.route("**/api/bff/**", bffRoutes({ auth: frame.auth }));
if (frame.authed) {
  await app.context().addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
  await app.addInitScript(sessionScript(), { workspace: workspaceId, path: frame.route });
}
await app.goto(`${base}${frame.route}`, { waitUntil: "networkidle" }).catch(() => {});
await app.evaluate(() => document.fonts.ready);
for (const action of frame.actions ?? []) {
  if (action.type === "click") await app.locator(action.selector).first().click().catch(() => {});
  if (action.type === "fill") await app.locator(action.selector).first().fill(action.value ?? "").catch(() => {});
  if (action.type === "wait") await app.waitForTimeout(action.ms ?? 200);
}
await app.waitForTimeout(500);
const appBoxes = await boxes(app, SELECTORS);

for (let i = 0; i < SELECTORS.length; i += 1) {
  const r = refBoxes[i];
  const a = appBoxes[i];
  console.log(`${r.name.padEnd(8)} ref=${JSON.stringify(r.box ?? null)} app=${JSON.stringify(a.box ?? null)}`);
  if (r.font || a.font) console.log(`         font ref=${r.font} app=${a.font} | gap ref=${r.gap} app=${a.gap} | margin ref=${r.margin} app=${a.margin}`);
}
await browser.close();
