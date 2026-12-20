/** Debug helper: open a route with fixtures, run actions, dump state. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { frameBySlug } from "./frames.mjs";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const slug = process.argv[2];
const base = (process.argv.find((a) => a.startsWith("--base=")) ?? "--base=http://127.0.0.1:3145").slice(7);
const frame = frameBySlug(slug);
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: frame.viewport,
  deviceScaleFactor: frame.scale ?? 2,
  locale: "en-GB",
  timezoneId: "Europe/London",
  reducedMotion: "reduce",
});
await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
await context.addInitScript(sessionScript(), {
  workspace: workspaceId,
  path: frame.route,
  workspaceName: "Acme Global Ops",
  entity: "Entity #1042",
  currency: "EUR",
  email: "sarah.jenkins@acmeglobal.example",
  role: "ap_specialist",
});
const page = await context.newPage();
const responses = [];
const requests = [];
page.on("response", async (r) => {
  if (r.url().includes("/api/")) responses.push(`${r.status()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`);
});
page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.method()+" "+new URL(r.url()).pathname); });
page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE ERROR:", m.text().slice(0, 200)); });
await page.route("**/api/bff/**", bffRoutes({ permissions: frame.permissions, payments: frame.fixtures === "payments" }));
await page.goto(`${base}${frame.route}`, { waitUntil: "networkidle" }).catch(() => {});
await page.waitForTimeout(600);
console.log("REQ:", [...new Set(requests)].join("\n     ").slice(0, 900));
console.log("FAILED:", await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.responseStatus >= 400).map((e) => e.responseStatus + " " + e.name.slice(-70)).slice(0, 12).join("\n")));
console.log("STORE:", await page.evaluate(() => localStorage.getItem("invoiai-store")));
console.log("anchors:", await page.evaluate(() => Array.from(document.querySelectorAll("[data-anchor]")).map((el) => `${el.dataset.anchor}${el.disabled ? "(disabled)" : ""}`).join(", ")));
console.log("h1:", await page.evaluate(() => document.querySelector("h1")?.textContent));
for (const action of frame.actions ?? []) {
  if (action.type === "click") {
    const loc = page.locator(action.selector).first();
    const count = await loc.count();
    console.log(`click ${action.selector} count=${count} disabled=${count ? await loc.isDisabled() : "n/a"}`);
    if (count && !(await loc.isDisabled())) await loc.click({ timeout: 3000 }).catch((e) => console.log("click failed:", e.message.slice(0, 120)));
    else if (count) await loc.click({ force: true, timeout: 3000 }).catch((e) => console.log("force click failed:", e.message.slice(0, 120)));
    await page.waitForTimeout(300);
  }
  if (action.type === "wait") await page.waitForTimeout(action.ms ?? 200);
}
console.log("dialog open:", await page.evaluate(() => !!document.querySelector("[role='dialog']")));
await browser.close();
