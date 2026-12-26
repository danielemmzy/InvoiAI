/**
 * Crop one approved board panel out of a corrected boards-v2 page render.
 *
 * node tests/visual/panel-crop.mjs <pageNN.png> <x,y,w,h> <out.png> [scale]
 *
 * Private reference material: never commit the output.
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const [, , pagePng, box, outPng, scaleArg] = process.argv;
const [x, y, w, h] = box.split(",").map(Number);
const scale = Number(scaleArg ?? 1);
const src = "data:image/png;base64," + readFileSync(pagePng).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const png = await page.evaluate(
  async ({ src, x, y, w, h, scale }) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  },
  { src, x, y, w, h, scale },
);

writeFileSync(outPng, Buffer.from(png.split(",")[1], "base64"));
console.log(`${outPng} ${Math.round(w * scale)}x${Math.round(h * scale)}`);
await browser.close();
