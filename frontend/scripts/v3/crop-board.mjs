#!/usr/bin/env node
/**
 * Crop one approved reference board out of its PDF page raster and scale it to
 * the 1440x900 reference viewport.
 *
 * Usage:
 *   node scripts/v3/crop-board.mjs <boardId> <out.png>
 *   node scripts/v3/crop-board.mjs --all <outDir>          # every board, 98 files
 *   node scripts/v3/crop-board.mjs --list
 *
 * The page rasters live in the private authority library; this script only
 * reads them and never writes into it.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const BOARD_DIR = "/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2";
const REGISTER = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence/visual-board-register-98.json";

const register = JSON.parse(fs.readFileSync(REGISTER, "utf8"));
const rows = register.rows;

async function cropAll(jobs) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  for (const { row, out } of jobs) {
    const file = `page-${String(row.pdfPage).padStart(2, "0")}.png`;
    const html = `<!doctype html><style>
      html,body{margin:0;padding:0;overflow:hidden;background:#fff}
      #p{width:1440px;height:900px;background:url('file://${path.join(BOARD_DIR, file)}') no-repeat;
         background-size:${(1600 * (1440 / row.crop.w)).toFixed(4)}px auto;
         background-position:-${(row.crop.x * (1440 / row.crop.w)).toFixed(4)}px -${(row.crop.y * (1440 / row.crop.w)).toFixed(4)}px}
    </style><div id=p></div>`;
    const tmp = `/tmp/crop-${row.boardId}.html`;
    fs.writeFileSync(tmp, html);
    await page.goto(`file://${tmp}`);
    await page.waitForTimeout(120);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1440, height: 900 } });
  }
  await browser.close();
}

const args = process.argv.slice(2);
if (args[0] === "--list") {
  for (const r of rows) console.log(`${r.boardId}\t${r.title}\tp${r.pdfPage}\t${r.panelSlot}`);
} else if (args[0] === "--all") {
  const outDir = args[1] ?? path.join(ROOT, "frontend/.scratch/refboards");
  fs.mkdirSync(outDir, { recursive: true });
  await cropAll(rows.map((row) => ({ row, out: path.join(outDir, `${row.boardId}.png`) })));
  console.log(`cropped ${rows.length} boards -> ${outDir}`);
} else {
  const [id, out] = args;
  const row = rows.find((r) => r.boardId === id);
  if (!row) {
    console.error(`unknown board ${id}`);
    process.exit(1);
  }
  await cropAll([{ row, out: out ?? path.join(ROOT, `frontend/.scratch/refboards/${id}.png`) }]);
  console.log("ok");
}
