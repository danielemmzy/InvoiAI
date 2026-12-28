// Crop the eight approved ONB panels out of the boards-v2 page renders.
// Geometry comes from the shared crop manifest (canvas 1600x1820, two boards
// per page: upper desktop + upper mobile, lower desktop + lower mobile).
//
// node crop-onb.mjs <pageDir> <outDir>
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_PAGE_DIR = "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-ref";
const [, , rawPageDir, rawOutDir] = process.argv;
const pageDir = rawPageDir || DEFAULT_PAGE_DIR;
const outDir = rawOutDir || path.join(pageDir, "panels");

if (!existsSync(pageDir)) {
  console.error(`crop-onb-panels: page directory not found: ${pageDir}`);
  console.error("usage: node crop-onb-panels.mjs [pageDir] [outDir]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const BOXES = {
  desktop: [
    { x: 36, y: 160, w: 1204, h: 756 },
    { x: 36, y: 1020, w: 1204, h: 752 },
  ],
  mobile: [
    { x: 1256, y: 160, w: 312, h: 664 },
    { x: 1256, y: 1020, w: 312, h: 660 },
  ],
};

// page -> [upper, lower]
const PAGES = [
  [7, ["ONB-01", "ONB-JOIN"]],
  [8, ["ONB-02", "ONB-03"]],
  [9, ["ONB-04", "ONB-05"]],
  [10, ["ONB-06", "ONB-07"]],
];

const browser = await chromium.launch();
const page = await browser.newPage();

for (const [pageNo, boards] of PAGES) {
  const src =
    "data:image/png;base64," +
    readFileSync(path.join(pageDir, `page-${String(pageNo).padStart(2, "0")}.png`)).toString("base64");
  for (const [index, board] of boards.entries()) {
    for (const kind of ["desktop", "mobile"]) {
      const box = BOXES[kind][index];
      const dataUrl = await page.evaluate(
        async ({ src, box }) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = box.w;
          c.height = box.h;
          c.getContext("2d").drawImage(img, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
          return c.toDataURL("image/png");
        },
        { src, box },
      );
      const buf = Buffer.from(dataUrl.split(",")[1], "base64");
      writeFileSync(path.join(outDir, `${board}-${kind}.png`), buf);
      console.log(`${board} ${kind} ${box.w}x${box.h}`);
    }
  }
}

await browser.close();
