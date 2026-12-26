// Row/column ink profile within a rectangle.
// node _profile.mjs <png> <x0,y0,x1,y1> [threshold] [mode]
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const [, , file, box, thArg, mode = "rows"] = process.argv;
const [x0, y0, x1, y1] = box.split(",").map(Number);
const TH = Number(thArg ?? 10);
const src = "data:image/png;base64," + readFileSync(file).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(async ({ src, x0, y0, x1, y1, TH, mode }) => {
  const img = new Image(); img.src = src; await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, W, H).data;
  const at = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  // background = modal colour of the rect
  const hist = new Map();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const p = at(x, y); const k = `${p[0] >> 3},${p[1] >> 3},${p[2] >> 3}`;
    hist.set(k, (hist.get(k) || 0) + 1);
  }
  const [rk, rg, rb] = [...hist.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map((v) => (Number(v) << 3) + 4);
  const bg = [rk, rg, rb];
  const diff = (x, y) => { const p = at(x, y); return Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]); };
  const bands = [];
  if (mode === "rows") {
    let st = -1, bx0 = W, bx1 = -1;
    for (let y = y0; y <= y1 + 1; y++) {
      let n = 0, rx0 = W, rx1 = -1;
      if (y <= y1) for (let x = x0; x <= x1; x++) if (diff(x, y) > TH) { n++; if (x < rx0) rx0 = x; if (x > rx1) rx1 = x; }
      if (n > 0) { if (st < 0) st = y; if (rx0 < bx0) bx0 = rx0; if (rx1 > bx1) bx1 = rx1; }
      else if (st >= 0) { bands.push({ a: st, b: y - 1, n: y - st, c0: bx0, c1: bx1 }); st = -1; bx0 = W; bx1 = -1; }
    }
  } else {
    let st = -1, by0 = H, by1 = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      let n = 0, ry0 = H, ry1 = -1;
      if (x <= x1) for (let y = y0; y <= y1; y++) if (diff(x, y) > TH) { n++; if (y < ry0) ry0 = y; if (y > ry1) ry1 = y; }
      if (n > 0) { if (st < 0) st = x; if (ry0 < by0) by0 = ry0; if (ry1 > by1) by1 = ry1; }
      else if (st >= 0) { bands.push({ a: st, b: x - 1, n: x - st, c0: by0, c1: by1 }); st = -1; by0 = H; by1 = -1; }
    }
  }
  return { W, H, bg: `#${bg.map((v) => v.toString(16).padStart(2, "0")).join("")}`, bands };
}, { src, x0, y0, x1, y1, TH, mode });

console.log(`${file} rect ${box} bg=${out.bg} (${mode})`);
for (const b of out.bands) console.log(`  ${b.a}..${b.b} (len ${b.n})  cross ${b.c0}..${b.c1} (${b.c1 - b.c0 + 1})`);
await browser.close();
