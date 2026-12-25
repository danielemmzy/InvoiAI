// Individual board comparison — manual crop manifest (no auto-detection).
// node tests/visual/score-board.mjs <ref.png> <refX,refY,refW,refH> <actual.png> <outPrefix> [actX,actY,actW,actH]
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const [, , refPath, refBox, actPath, outPrefix, actBox] = process.argv;
const ref = "data:image/png;base64," + readFileSync(refPath).toString("base64");
const act = "data:image/png;base64," + readFileSync(actPath).toString("base64");
const box = (s) => { const [x, y, w, h] = s.split(",").map(Number); return { x, y, w, h }; };
const R = box(refBox);
const A = actBox ? box(actBox) : null;

const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(async ({ ref, act, R, A }) => {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const refImg = await load(ref), actImg = await load(act);
  const a = A ?? { x: 0, y: 0, w: actImg.width, h: actImg.height };
  const W = 480, H = Math.round(480 * (R.h / R.w));
  const draw = (img, b) => {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d");
    x.fillStyle = "#ffffff"; x.fillRect(0, 0, W, H);
    x.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, W, H);
    return { data: x.getImageData(0, 0, W, H).data, canvas: c };
  };
  const left = draw(refImg, R), right = draw(actImg, a);
  let equal = 0, sum = 0;
  for (let i = 0; i < left.data.length; i += 4) {
    const dr = Math.abs(left.data[i] - right.data[i]);
    const dg = Math.abs(left.data[i + 1] - right.data[i + 1]);
    const db = Math.abs(left.data[i + 2] - right.data[i + 2]);
    if (dr + dg + db === 0) equal += 1;
    sum += (dr + dg + db) / 3;
  }
  const pixels = left.data.length / 4;
  const meanAbs = sum / pixels;
  const sc = document.createElement("canvas"); sc.width = W * 2 + 10; sc.height = H;
  const sx = sc.getContext("2d");
  sx.fillStyle = "#111111"; sx.fillRect(0, 0, sc.width, sc.height);
  sx.drawImage(left.canvas, 0, 0); sx.drawImage(right.canvas, W + 10, 0);
  return {
    size: [W, H],
    exactPixelEquality: +((equal / pixels) * 100).toFixed(1),
    meanAbsRGB: +meanAbs.toFixed(1),
    normalizedSimilarity: +((1 - meanAbs / 255) * 100).toFixed(1),
    sideBySide: sc.toDataURL("image/png"),
  };
}, { ref, act, R, A });

writeFileSync(`${outPrefix}-side-by-side.png`, Buffer.from(out.sideBySide.split(",")[1], "base64"));
delete out.sideBySide;
console.log(JSON.stringify(out));
await browser.close();
