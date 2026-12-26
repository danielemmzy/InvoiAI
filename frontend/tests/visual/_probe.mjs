// Scanline probe: reports colour runs along given rows/columns of an image.
// node _probe.mjs <png> row <y> [y2 ...]  |  node _probe.mjs <png> col <x> [x2 ...]
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const [, , file, mode, ...coords] = process.argv;
const src = "data:image/png;base64," + readFileSync(file).toString("base64");
const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(async ({ src, mode, coords }) => {
  const img = new Image(); img.src = src; await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, W, H).data;
  const at = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const hex = (p) => "#" + p.map((v) => v.toString(16).padStart(2, "0")).join("");
  const runs = [];
  for (const c0 of coords.map(Number)) {
    const len = mode === "row" ? W : H;
    const get = (i) => (mode === "row" ? at(i, c0) : at(c0, i));
    let st = 0, cur = get(0);
    const segs = [];
    for (let i = 1; i <= len; i++) {
      const p = i < len ? get(i) : null;
      const same = p && Math.abs(p[0] - cur[0]) + Math.abs(p[1] - cur[1]) + Math.abs(p[2] - cur[2]) <= 24;
      if (!same) {
        if (i - st >= 3) segs.push(`${st}-${i - 1}(${i - st}) ${hex(cur)}`);
        st = i; cur = p;
      }
    }
    runs.push(`${mode} ${c0}: ${segs.join(" | ")}`);
  }
  return { W, H, runs };
}, { src, mode, coords });
console.log(`${file} ${out.W}x${out.H}`);
for (const r of out.runs) console.log(r);
await browser.close();
