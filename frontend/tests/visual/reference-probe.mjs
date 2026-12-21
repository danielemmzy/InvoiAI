/**
 * Reference probe — dumps the approved Stitch frame's visible text and the
 * geometry of named selectors, so fixtures and comparison anchors can be built
 * from the reference itself rather than from a guess.
 *
 * Usage: node tests/visual/reference-probe.mjs <screen-id> [--w=1280] [--h=1937]
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { REFERENCE_ROOT } from "./frames.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const id = process.argv[2];
const width = Number((process.argv.find((a) => a.startsWith("--w=")) ?? "--w=1280").slice(4));
const height = Number((process.argv.find((a) => a.startsWith("--h=")) ?? "--h=1937").slice(4));
const scale = Number((process.argv.find((a) => a.startsWith("--s=")) ?? "--s=2").slice(4));
if (!id) throw new Error("Usage: node tests/visual/reference-probe.mjs <screen-id>");

const html = path.join(REFERENCE_ROOT, id, `${id}.html`);
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width, height },
  deviceScaleFactor: scale,
  locale: "en-GB",
  timezoneId: "Europe/London",
  reducedMotion: "reduce",
  colorScheme: "light",
});
const page = await context.newPage();
await page.goto(`file://${html}`, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts?.ready).catch(() => {});
await page.waitForTimeout(300);

const dump = await page.evaluate(() => {
  const body = document.body;
  const text = body.innerText;
  const nodes = [];
  for (const el of body.querySelectorAll("h1,h2,h3,h4,th,td,button,label,span,p,li,a,div")) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim();
    if (!own) continue;
    nodes.push({
      tag: el.tagName.toLowerCase(),
      text: own.slice(0, 90),
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      cls: (el.className || "").toString().slice(0, 90),
    });
  }
  return {
    doc: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
    text,
    nodes,
  };
});

console.log(JSON.stringify(dump.doc));
console.log("---- TEXT ----");
console.log(dump.text);
console.log("---- NODES ----");
for (const n of dump.nodes) console.log(`${n.tag}\t${n.x},${n.y} ${n.w}x${n.h}\t${n.text}\t${n.cls}`);
await browser.close();
