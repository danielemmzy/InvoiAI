/** Measures the y offset of the first page heading, reference vs application. */
import path from "node:path";
import { createRequire } from "node:module";
import { frameBySlug, REFERENCE_ROOT } from "../tests/visual/frames.mjs";
import { bffRoutes, sessionScript, workspaceId } from "../tests/visual/fixtures.mjs";

const frontendRoot = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");
const base = "http://127.0.0.1:3111";

const slug = process.argv[2];
const frame = frameBySlug(slug);
const browser = await chromium.launch();
const opts = {
  viewport: frame.viewport,
  deviceScaleFactor: frame.scale ?? 2,
  locale: "en-GB",
  timezoneId: "Europe/London",
  reducedMotion: "reduce",
  colorScheme: "light",
};

const refCtx = await browser.newContext(opts);
const refPage = await refCtx.newPage();
await refPage.goto("file://" + path.join(REFERENCE_ROOT, frame.reference, `${frame.reference}.html`));
await refPage.evaluate(() => document.fonts?.ready);
const ref = await refPage.evaluate(() => {
  const h = document.querySelector("h1");
  const r = h?.getBoundingClientRect();
  const main = document.querySelector("main");
  const cs = main ? getComputedStyle(main) : null;
  return { h1Top: r ? Math.round(r.top) : null, h1Left: r ? Math.round(r.left) : null, mainPad: cs ? cs.padding : null };
});
await refCtx.close();

const appCtx = await browser.newContext(opts);
await appCtx.route("**/api/bff/**", (route) => bffRoutes({}));
await appCtx.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
await appCtx.addInitScript(sessionScript(), {
  workspace: workspaceId,
  path: frame.route,
  workspaceName: "Acme Global Ops",
  entity: "Entity #1042",
  currency: "EUR",
  email: "sarah.jenkins@acmeglobal.example",
  role: "ap_specialist",
});
const appPage = await appCtx.newPage();
await appPage.goto(base + frame.route, { waitUntil: "domcontentloaded" });
await appPage.waitForLoadState("networkidle").catch(() => {});
await appPage.waitForTimeout(600);
const app = await appPage.evaluate(() => {
  const h = document.querySelector("h1");
  const r = h?.getBoundingClientRect();
  const canvas = document.querySelector(".sk-canvas");
  const cs = canvas ? getComputedStyle(canvas) : null;
  return { h1Top: r ? Math.round(r.top) : null, h1Left: r ? Math.round(r.left) : null, canvasPad: cs ? cs.padding : null };
});
await appCtx.close();
await browser.close();
console.log(slug, "\n  ref", JSON.stringify(ref), "\n  app", JSON.stringify(app));
