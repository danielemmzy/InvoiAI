// Where is the difference? Grid report for an aspect-preserving board compare.
// node tests/visual/diff-regions.mjs <ref.png> <refBox> <actual.png>
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const [, , refPath, refBox, actPath] = process.argv;
const ref = "data:image/png;base64," + readFileSync(refPath).toString("base64");
const act = "data:image/png;base64," + readFileSync(actPath).toString("base64");
const [rx, ry, rw, rh] = refBox.split(",").map(Number);

const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(
  async ({ ref, act, R }) => {
    const load = async (src) => {
      const i = new Image();
      i.src = src;
      await i.decode();
      return i;
    };
    const refImg = await load(ref);
    const actImg = await load(act);
    const AW = actImg.width;
    const AH = actImg.height;
    const W = 480;
    const H = Math.round((W * AH) / AW);
    const target = W / H;
    const refAspect = R.w / R.h;
    let sx, sy, sw, sh;
    if (refAspect > target) {
      sh = R.h;
      sw = R.h * target;
      sx = R.x + (R.w - sw) / 2;
      sy = R.y;
    } else {
      sw = R.w;
      sh = R.w / target;
      sx = R.x;
      sy = R.y + (R.h - sh) / 2;
    }
    const paint = (img, a, b, c, d) => {
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d");
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, W, H);
      g.imageSmoothingQuality = "high";
      g.drawImage(img, a, b, c, d, 0, 0, W, H);
      return g.getImageData(0, 0, W, H).data;
    };
    const L = paint(refImg, sx, sy, sw, sh);
    const R2 = paint(actImg, 0, 0, AW, AH);

    const GX = 12;
    const GY = 8;
    const cells = [];
    for (let gy = 0; gy < GY; gy++) {
      for (let gx = 0; gx < GX; gx++) {
        const x0 = Math.floor((gx * W) / GX);
        const x1 = Math.floor(((gx + 1) * W) / GX);
        const y0 = Math.floor((gy * H) / GY);
        const y1 = Math.floor(((gy + 1) * H) / GY);
        let sum = 0;
        let n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * W + x) * 4;
            sum += (Math.abs(L[i] - R2[i]) + Math.abs(L[i + 1] - R2[i + 1]) + Math.abs(L[i + 2] - R2[i + 2])) / 3;
            n++;
          }
        }
        cells.push({ gx, gy, cssx: Math.round(x0 / (W / 1440)), cssy: Math.round(y0 / (H / 900)), mean: +(sum / n).toFixed(1) });
      }
    }
    cells.sort((a, b) => b.mean - a.mean);
    return { W, H, top: cells.slice(0, 12) };
  },
  { ref, act, R: { x: rx, y: ry, w: rw, h: rh } },
);

console.log(JSON.stringify(out, null, 2));
await browser.close();
