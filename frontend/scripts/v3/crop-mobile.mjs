#!/usr/bin/env node
/**
 * Crop the approved MOBILE reference panel for a board out of its PDF page raster
 * (boards-v2/page-NN.png, 1600x1820) and render it at the 390px reference width.
 *
 * Usage:
 *   node scripts/v3/crop-mobile.mjs <boardId> <out.png> [--width 390]
 *   node scripts/v3/crop-mobile.mjs --list
 *
 * Reads the private authority library only. Never writes into it.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";

const BOARD_DIR = "/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2";
const REGISTER = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/visual-board-register-98.json";

const register = JSON.parse(fs.readFileSync(REGISTER, "utf8"));
const rows = register.rows;

function mobileBox(row) {
  // pages carry two boards (left column panelIndex 0, right column panelIndex 1)
  // and each board has a mobile proof panel to the right of the desktop panel.
  const y = row.panelIndex === 0 ? 160 : 1020;
  return { x: 1256, y, w: 312, h: 664 };
}

const args = process.argv.slice(2);
if (args[0] === "--list") {
  for (const r of rows) console.log(`${r.boardId}\t${r.title}\tp${r.pdfPage}\tslot${r.panelIndex}`);
  process.exit(0);
}

const widthIdx = args.indexOf("--width");
const outWidth = widthIdx > -1 ? Number(args[widthIdx + 1]) : 390;
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--width");
const [id, out] = positional;

const row = rows.find((r) => r.boardId === id);
if (!row) {
  console.error(`unknown board ${id}`);
  process.exit(1);
}

const box = mobileBox(row);
const file = `page-${String(row.pdfPage).padStart(2, "0")}.png`;
const scale = outWidth / box.w;
const outHeight = Math.round(box.h * scale);
const outPath = out ?? `/tmp/ref-mobile/${id}-mobile.png`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const html = `<!doctype html><style>
html,body{margin:0;padding:0;overflow:hidden;background:#fff}
#p{width:${outWidth}px;height:${outHeight}px;background:url('file://${path.join(BOARD_DIR, file)}') no-repeat;
   background-size:${(1600 * scale).toFixed(4)}px auto;
   background-position:-${(box.x * scale).toFixed(4)}px -${(box.y * scale).toFixed(4)}px}
</style><div id=p></div>`;
const tmp = `/tmp/crop-mobile-${id}.html`;
fs.writeFileSync(tmp, html);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: outWidth, height: outHeight }, deviceScaleFactor: 1 });
await page.goto(`file://${tmp}`);
await page.waitForTimeout(200);
await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: outWidth, height: outHeight } });
await browser.close();
console.log(`${id} mobile panel -> ${outPath} (${outWidth}x${outHeight}, from page ${row.pdfPage} @ ${box.x},${box.y})`);
