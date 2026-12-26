/**
 * Board geometry probe — reports the measured boxes of the authentication
 * surface so the live render and the approved panel can be compared without
 * eyeballing.
 *
 * node tests/visual/edge-probe.mjs <png> <scale> [json]
 *
 * `scale` converts image pixels to CSS pixels (2 for a DPR-2 capture, 1 for a
 * panel already scaled to the reference viewport).
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const [, , file, scaleArg] = process.argv;
const scale = Number(scaleArg ?? 1);
const src = "data:image/png;base64," + readFileSync(file).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const out = await page.evaluate(async ({ src, scale }) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, W, H).data;
  const at = (x, y) => {
    const i = (y * W + x) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  };
  const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];

  // 1. The dark brand panel: the largest dark run on the mid row.
  const midY = Math.round(H / 2);
  let firstDark = -1;
  let lastDark = -1;
  for (let x = 0; x < W; x++) {
    if (lum(at(x, midY)) < 90) {
      if (firstDark < 0) firstDark = x;
      lastDark = x;
    }
  }
  // brand panel top/bottom at the column 40 px inside its left edge.
  const probeX = firstDark + Math.round(40 * scale);
  let brandTop = -1;
  let brandBottom = -1;
  for (let y = 0; y < H; y++) {
    if (lum(at(probeX, y)) < 90) {
      if (brandTop < 0) brandTop = y;
      brandBottom = y;
    }
  }

  // 2. The white card: light run on the same mid row starting at the brand edge.
  let cardRight = W - 1;
  for (let x = W - 1; x > lastDark; x--) {
    const p = at(x, midY);
    if (p[0] < 250 || p[1] < 250 || p[2] < 250) {
      cardRight = x;
      break;
    }
  }
  let cardLeft = 0;
  for (let x = 0; x < firstDark; x++) {
    const p = at(x, midY);
    if (p[0] > 250 && p[1] > 250 && p[2] > 250) {
      cardLeft = x;
      break;
    }
  }

  // 3. The primary action: the widest saturated blue row band in the form
  //    column.
  const formLeft = lastDark + 1;
  let btnTop = -1;
  let btnBottom = -1;
  let btnLeft = W;
  let btnRight = -1;
  const isBlue = (p) => p[2] > 150 && p[2] - p[0] > 60 && p[0] < 140;
  for (let y = 0; y < H; y++) {
    let run = 0;
    let rowL = W;
    let rowR = -1;
    for (let x = formLeft; x < W; x++) {
      if (isBlue(at(x, y))) {
        run++;
        if (x < rowL) rowL = x;
        if (x > rowR) rowR = x;
      }
    }
    if (run > 40 * scale) {
      if (btnTop < 0) btnTop = y;
      btnBottom = y;
      if (rowL < btnLeft) btnLeft = rowL;
      if (rowR > btnRight) btnRight = rowR;
    }
  }

  // 4. Input boxes: light-grey horizontal rules in the form column.
  const px = (v) => +(v / scale).toFixed(1);
  return {
    image: [W, H],
    scale,
    css: {
      brandPanel: { x: px(firstDark), y: px(brandTop), right: px(lastDark), bottom: px(brandBottom), w: px(lastDark - firstDark + 1) },
      whiteCard: { x: px(cardLeft), right: px(cardRight), w: px(cardRight - cardLeft + 1) },
      primaryAction: { x: px(btnLeft), y: px(btnTop), right: px(btnRight), bottom: px(btnBottom), w: px(btnRight - btnLeft + 1), h: px(btnBottom - btnTop + 1) },
    },
  };
}, { src, scale });

console.log(JSON.stringify(out, null, 2));
await browser.close();
