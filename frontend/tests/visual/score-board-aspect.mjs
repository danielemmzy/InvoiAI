// Aspect-preserving individual board comparison.
//
// node tests/visual/score-board-aspect.mjs <ref.png> <refBox> <actual.png> <outPrefix>
//
// The reference panel and the live capture are both normalised with a
// *cover* fit into the capture's aspect ratio: the panel is scaled uniformly
// and the few surviving pixels on one axis are centre-cropped. Nothing is
// ever stretched, so a 312×664 mobile panel is not distorted into 390×844.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const [, , refPath, refBox, actPath, outPrefix] = process.argv;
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

    // Reference: uniform scale to cover the target box, then centre-crop.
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
      return { data: g.getImageData(0, 0, W, H).data, canvas: cv };
    };

    const left = paint(refImg, sx, sy, sw, sh);
    const right = paint(actImg, 0, 0, AW, AH);

    let equal = 0;
    let sum = 0;
    for (let i = 0; i < left.data.length; i += 4) {
      const dr = Math.abs(left.data[i] - right.data[i]);
      const dg = Math.abs(left.data[i + 1] - right.data[i + 1]);
      const db = Math.abs(left.data[i + 2] - right.data[i + 2]);
      if (dr + dg + db === 0) equal += 1;
      sum += (dr + dg + db) / 3;
    }
    const pixels = left.data.length / 4;
    const meanAbs = sum / pixels;

    // Side-by-side for inspection.
    const sc = document.createElement("canvas");
    sc.width = W * 2 + 10;
    sc.height = H;
    const sxg = sc.getContext("2d");
    sxg.fillStyle = "#111111";
    sxg.fillRect(0, 0, sc.width, sc.height);
    sxg.drawImage(left.canvas, 0, 0);
    sxg.drawImage(right.canvas, W + 10, 0);

    // Absolute difference heat map so a structural drift is visible.
    const dm = document.createElement("canvas");
    dm.width = W;
    dm.height = H;
    const dgx = dm.getContext("2d");
    const img = dgx.createImageData(W, H);
    for (let i = 0; i < left.data.length; i += 4) {
      const d = (Math.abs(left.data[i] - right.data[i]) + Math.abs(left.data[i + 1] - right.data[i + 1]) + Math.abs(left.data[i + 2] - right.data[i + 2])) / 3;
      const v = Math.min(255, d * 3);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    dgx.putImageData(img, 0, 0);

    return {
      size: [W, H],
      refCrop: [Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh)],
      refAspect: +refAspect.toFixed(4),
      captureAspect: +target.toFixed(4),
      exactPixelEquality: +((equal / pixels) * 100).toFixed(1),
      meanAbsRGB: +meanAbs.toFixed(1),
      sideBySide: sc.toDataURL("image/png"),
      diffMap: dm.toDataURL("image/png"),
    };
  },
  { ref, act, R: { x: rx, y: ry, w: rw, h: rh } },
);

writeFileSync(`${outPrefix}-side-by-side.png`, Buffer.from(out.sideBySide.split(",")[1], "base64"));
writeFileSync(`${outPrefix}-diff.png`, Buffer.from(out.diffMap.split(",")[1], "base64"));
delete out.sideBySide;
delete out.diffMap;
console.log(JSON.stringify(out));
await browser.close();
