#!/usr/bin/env node
/**
 * Zoom-crop a rectangle out of any PNG for close visual inspection.
 *
 * Usage:
 *   node scripts/v3/zoom.mjs <src.png> <x> <y> <w> <h> [scale] <out.png>
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";

const [src, x, y, w, h, scale = "4", out] = process.argv.slice(2);
const S = Number(scale);
const W = Number(w), H = Number(h);
const outW = Math.round(W * S), outH = Math.round(H * S);
const outPath = out ?? "/tmp/zoom.png";
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const png = fs.readFileSync(src);
const natW = png.readUInt32BE(16);
const html = `<!doctype html><style>
html,body{margin:0;padding:0;overflow:hidden;background:#fff}
#p{width:${outW}px;height:${outH}px;background:url('file://${path.resolve(src)}') no-repeat;
   background-size:${(natW * S).toFixed(4)}px auto;
   background-position:-${(Number(x) * S).toFixed(4)}px -${(Number(y) * S).toFixed(4)}px;
   image-rendering:pixelated}
</style><div id=p></div>`;
const tmp = "/tmp/zoom-helper.html";
fs.writeFileSync(tmp, html);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: outW, height: outH }, deviceScaleFactor: 1 });
await page.goto(`file://${tmp}`);
await page.waitForTimeout(150);
await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: outW, height: outH } });
await browser.close();
console.log(`zoom ${outW}x${outH} -> ${outPath}`);
