// Canvas similarity scorer — private reference vs actual capture.
// Usage: node tests/visual/score-boards.mjs <page.png> <actual.png> <out-prefix>
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const [, , refPath, actPath, outPrefix] = process.argv;
const ref = "data:image/png;base64," + readFileSync(refPath).toString("base64");
const act = "data:image/png;base64," + readFileSync(actPath).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const result = await page.evaluate(async ({ ref, act }) => {
  const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const refImg = await load(ref);
  const actImg = await load(act);

  // Detect the board in the reference page: rows/cols with a dense dark-navy run.
  const rc = document.createElement("canvas");
  rc.width = refImg.width; rc.height = refImg.height;
  const rctx = rc.getContext("2d"); rctx.drawImage(refImg, 0, 0);
  const rd = rctx.getImageData(0, 0, rc.width, rc.height).data;
  const navy = (x, y) => { const i = (y * rc.width + x) * 4; return rd[i] < 40 && rd[i + 1] < 60 && rd[i + 2] < 95; };
  let top = null, bottom = null, left = null, right = null;
  for (let y = 80; y < rc.height; y += 4) {
    let n = 0; for (let x = 0; x < rc.width; x += 4) if (navy(x, y)) n += 1;
    if ((n * 4) / rc.width > 0.25) { if (top === null) top = y; bottom = y; }
  }
  if (top === null) return { error: "no board detected" };
  for (let x = 0; x < rc.width; x += 4) {
    let n = 0; for (let y = top; y <= bottom; y += 4) if (navy(x, y)) n += 1;
    if (n > 4) { if (left === null) left = x; right = x; }
  }
  const panelW = right - left;
  // The approved split is ~38:62 → the board is wider than the navy panel.
  const boardW = Math.min(rc.width - left, Math.round(panelW / 0.38));
  const board = { x: left, y: top, w: boardW, h: bottom - top };

  const W = 512, H = 384;
  const toData = (img, sx, sy, sw, sh) => {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
    x.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
    return x.getImageData(0, 0, W, H).data;
  };
  const a = toData(refImg, board.x, board.y, board.w, board.h);
  const b = toData(actImg, 0, 0, actImg.width, actImg.height);

  let equal = 0, sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]), dg = Math.abs(a[i + 1] - b[i + 1]), db = Math.abs(a[i + 2] - b[i + 2]);
    if (dr + dg + db === 0) equal += 1;
    sum += (dr + dg + db) / 3;
  }
  const pixels = a.length / 4;
  const meanAbs = sum / pixels;
  // Side-by-side for private review.
  const sc = document.createElement("canvas"); sc.width = W * 2 + 12; sc.height = H;
  const sx = sc.getContext("2d");
  sx.fillStyle = "#111"; sx.fillRect(0, 0, sc.width, sc.height);
  sx.drawImage(refImg, board.x, board.y, board.w, board.h, 0, 0, W, H);
  sx.drawImage(actImg, 0, 0, actImg.width, actImg.height, W + 12, 0, W, H);
  return {
    board, exactPixelEquality: +(equal / pixels * 100).toFixed(1),
    meanAbsRGB: +meanAbs.toFixed(1),
    normalizedSimilarity: +((1 - meanAbs / 255) * 100).toFixed(1),
    sideBySide: sc.toDataURL("image/png"),
  };
}, { ref, act });

if (!result.error) {
  writeFileSync(`${outPrefix}-side-by-side.png`, Buffer.from(result.sideBySide.split(",")[1], "base64"));
  delete result.sideBySide;
}
console.log(JSON.stringify(result));
await browser.close();
