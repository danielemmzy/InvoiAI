#!/usr/bin/env node
/**
 * Scan a PNG for horizontal band boundaries + vertical element edges.
 * Usage: node scripts/v3/scan.mjs <image.png> [--rows] [--cols y0 y1]
 */
import fs from "node:fs";
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";

const file = process.argv[2];
const mode = process.argv[3] ?? "--rows";
const b64 = fs.readFileSync(file).toString("base64");
const mime = file.endsWith(".jpg") ? "image/jpeg" : "image/png";

const browser = await chromium.launch();
const page = await browser.newPage();
const res = await page.evaluate(
  async ([src, mode, rest]) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, W, H).data;
    const px = (x, y) => {
      const i = (y * W + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    };
    const hex = (r) => "#" + r.map((v) => v.toString(16).padStart(2, "0")).join("");
    const out = { W, H, bands: [], cols: [] };
    if (mode === "--rows") {
      // average colour of a 1px column at x=2 and x=W-3 per row
      let prev = null;
      for (let y = 0; y < H; y++) {
        const a = px(2, y), b = px(W - 3, y);
        const key = hex(a) + "|" + hex(b);
        if (key !== prev) {
          out.bands.push({ y, left: hex(a), right: hex(b) });
          prev = key;
        }
      }
    } else if (mode === "--cols") {
      const [y0, y1] = rest;
      let prev = null;
      for (let x = 0; x < W; x++) {
        const a = px(x, y0), b = px(x, y1);
        const key = hex(a) + "|" + hex(b);
        if (key !== prev) {
          out.cols.push({ x, top: hex(a), bot: hex(b) });
          prev = key;
        }
      }
    }
    return out;
  },
  [`data:${mime};base64,${b64}`, mode, process.argv.slice(4).map(Number)],
);
await browser.close();
console.log(JSON.stringify(res, null, 0).slice(0, 12000));
