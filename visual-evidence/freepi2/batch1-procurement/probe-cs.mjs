/**
 * Computed-style probe at the 390x844 mobile frame against the fixture lane.
 * Usage: node probe-cs.mjs <port> <route> <selector> [selector ...]
 */
import { createRequire } from "node:module";
import { bffResolver } from "./fixtures.mjs";

const require = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const PORT = Number(process.argv[2] ?? 3181);
const route = process.argv[3];
const sels = process.argv.slice(4);
const BASE = `http://127.0.0.1:${PORT}`;

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
await ctx.addCookies([{ name: "invoiai_bff_session", value: "fixture-lane", url: BASE }]);
const p = await ctx.newPage();
await p.addInitScript((ws) => {
  localStorage.setItem("active_workspace_id", ws);
  localStorage.setItem(
    "invoiai-store",
    JSON.stringify({
      state: { user: { id: "user-1", email: "owner@cedarline.example" }, isAuthenticated: true, activeWorkspace: { id: ws, name: "Cedarline Consulting", type: "business" } },
      version: 3,
    }),
  );
}, "ws-cedarline");
const seen = [];
const resolveBff = bffResolver(seen);
await p.route("**/api/bff/**", async (r) => {
  const url = new URL(r.request().url());
  const pathname = url.pathname.replace(/^\/api\/bff/, "");
  const answer = await resolveBff(pathname, url);
  await r.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
});
await p.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 45000 });
await p.waitForFunction(() => {
  const h = document.querySelector("h1");
  return Boolean(h && h.textContent && h.textContent.trim().length > 2);
}, { timeout: 25000 }).catch(() => {});
await p.waitForTimeout(1200);
const out = await p.evaluate((list) =>
  list.map((s) => {
    const e = document.querySelector(s);
    if (!e) return { s, missing: true };
    const c = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return { s, y: Math.round(r.y), h: Math.round(r.height), w: Math.round(r.width), fs: c.fontSize, lh: c.lineHeight, minH: c.minHeight, pad: c.padding, gap: c.gap, mt: c.marginTop, mb: c.marginBottom };
  }),
  sels,
);
console.log(JSON.stringify(out, null, 2));
await b.close();
