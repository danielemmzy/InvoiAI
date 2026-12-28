/**
 * Crop the approved boards-v2 reference panel for each Batch 2 board into the
 * git-ignored batch2/refs working folder. Top panel = board 1, lower = board 2.
 *   node scripts/v3/crop-batch2-refs.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const sharp = require("sharp");
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const AUTH = "/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2";
const REG = JSON.parse(readFileSync(resolve(REPO, "scripts/v3/board-authority-98.json"), "utf8"));
const MAN = JSON.parse(readFileSync(resolve(AUTH, "crop-manifest.json"), "utf8"));
const OUT = resolve(REPO, "visual-evidence/freepi2/batch2/refs");
mkdirSync(OUT, { recursive: true });

const BOARDS = ["AP-04","AP-05","AP-05M","AP-06","AP-07","AP-08C","AP-08","AP-09","AP-10","AP-11","AP-12","AP-13","AP-14","AP-15","PR-05","PR-05A","PR-05B","SRI-01","SRI-01Q","SRI-02","SRI-02R","SRI-03","SRI-04","SRI-05A","SRI-05","SRI-06","SRI-07","SRI-08","SRI-09","SRI-10","SRI-11"];

const map = {};
for (const page of REG.pages) {
  const [p, top, , , topTitle, bottom, , , bottomTitle] = page;
  if (top) map[top] = { page: p, panel: 0, title: topTitle };
  if (bottom) map[bottom] = { page: p, panel: 1, title: bottomTitle };
}
const out = {};
for (const code of BOARDS) {
  const m = map[code];
  if (!m) { console.error("no panel map for", code); process.exitCode = 1; continue; }
  const man = MAN.rows.find((r) => r.page === m.page);
  const box = man.desktop[m.panel];
  const src = resolve(AUTH, `page-${String(m.page).padStart(2, "0")}.png`);
  const dest = resolve(OUT, `${code}.png`);
  await sharp(src).extract({ left: box.x, top: box.y, width: box.w, height: box.h })
    .resize({ width: 1440 }).png().toFile(dest);
  out[code] = { page: m.page, panel: m.panel, title: m.title, box, source: src };
  console.log(code.padEnd(8), "page", String(m.page).padStart(2), "panel", m.panel, m.title);
}
writeFileSync(resolve(OUT, "mapping.json"), JSON.stringify(out, null, 1));
