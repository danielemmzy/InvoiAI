/**
 * Sample flat colours from a board image.
 * node tests/visual/pixel-sample.mjs <png> <x,y> [x,y ...] [--scale=1]
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args[0];
const scale = Number((args.find((a) => a.startsWith("--scale=")) ?? "--scale=1").slice(8));
const points = args.slice(1).filter((a) => !a.startsWith("--")).map((s) => s.split(",").map(Number));
const src = "data:image/png;base64," + readFileSync(file).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(
  async ({ src, points, scale }) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return points.map(([x, y]) => {
      const d = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
      const hex = "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
      return `${x},${y} ${hex}`;
    });
  },
  { src, points, scale },
);
console.log(out.join("\n"));
await browser.close();
