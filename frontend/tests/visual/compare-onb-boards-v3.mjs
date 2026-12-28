// FreePi 3 — Batch 2 onboarding comparison (text + disk artefacts only).
//
// Compares each captured ONB board against the approved panel from the private
// boards-v2 extraction. Nothing here attaches an image to a model conversation:
// the metrics are printed as text, and side-by-side / diff images are written
// to disk for independent human inspection.
//
// node tests/visual/compare-onb-boards-v3.mjs
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const BOARDS = ["ONB-01", "ONB-02", "ONB-03", "ONB-04", "ONB-05", "ONB-06", "ONB-07", "ONB-JOIN"];
const VIEWPORTS = [
  { key: "desktop", w: 1440, h: 900 },
  { key: "mobile", w: 390, h: 844 },
];

const REF_DIR = process.env.REF_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-ref/panels";
const CAP_DIR = process.env.CAP_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-captured";
const OUT_DIR = process.env.OUT_DIR || "/home/developer/invoiai-v3-freepi3/.scratch/v3vis/onb-cmp";
mkdirSync(OUT_DIR, { recursive: true });

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const b64 = (file) => "data:image/png;base64," + readFileSync(file).toString("base64");

const browser = await chromium.launch();
const page = await browser.newPage();
const results = [];

for (const id of BOARDS) {
  for (const vp of VIEWPORTS) {
    const refPath = path.join(REF_DIR, `${id}-${vp.key}.png`);
    const capPath = path.join(CAP_DIR, `${id}-${vp.key}.png`);
    if (!existsSync(refPath) || !existsSync(capPath)) {
      console.log(`SKIP ${id}/${vp.key} missing ${!existsSync(refPath) ? "reference" : "capture"}`);
      continue;
    }
    const refBuf = readFileSync(refPath);
    const capBuf = readFileSync(capPath);
    const ref = b64(refPath);
    const cap = b64(capPath);

    const r = await page.evaluate(
      async ({ ref, cap }) => {
        const load = async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          return img;
        };
        const [ri, ci] = await Promise.all([load(ref), load(cap)]);
        const W = 512;
        const H = 512;
        // Aspect-preserving "contain" fit so a 312x664 mobile panel is never
        // stretched to 390x844.
        const fit = (img) => {
          const c = document.createElement("canvas");
          c.width = W;
          c.height = H;
          const x = c.getContext("2d");
          x.fillStyle = "#ffffff";
          x.fillRect(0, 0, W, H);
          const scale = Math.min(W / img.naturalWidth, H / img.naturalHeight);
          const w = Math.round(img.naturalWidth * scale);
          const h = Math.round(img.naturalHeight * scale);
          x.drawImage(img, Math.round((W - w) / 2), Math.round((H - h) / 2), w, h);
          return c;
        };
        const rc = fit(ri);
        const cc = fit(ci);
        const a = rc.getContext("2d").getImageData(0, 0, W, H).data;
        const b = cc.getContext("2d").getImageData(0, 0, W, H).data;

        const dc = document.createElement("canvas");
        dc.width = W;
        dc.height = H;
        const dctx = dc.getContext("2d");
        const d = dctx.createImageData(W, H);
        let equal = 0;
        let sum = 0;
        let over16 = 0;
        for (let i = 0; i < a.length; i += 4) {
          const dr = Math.abs(a[i] - b[i]);
          const dg = Math.abs(a[i + 1] - b[i + 1]);
          const db = Math.abs(a[i + 2] - b[i + 2]);
          const avg = (dr + dg + db) / 3;
          if (dr + dg + db === 0) equal += 1;
          if (avg > 16) over16 += 1;
          sum += avg;
          d.data[i] = Math.min(255, dr * 4);
          d.data[i + 1] = Math.min(255, dg * 4);
          d.data[i + 2] = Math.min(255, db * 4);
          d.data[i + 3] = 255;
        }
        dctx.putImageData(d, 0, 0);

        const pixels = a.length / 4;
        const meanAbs = sum / pixels;
        const sbs = document.createElement("canvas");
        sbs.width = W * 2 + 12;
        sbs.height = H;
        const s = sbs.getContext("2d");
        s.fillStyle = "#111";
        s.fillRect(0, 0, sbs.width, sbs.height);
        s.drawImage(rc, 0, 0);
        s.drawImage(cc, W + 12, 0);
        return {
          referenceSize: [ri.naturalWidth, ri.naturalHeight],
          captureSize: [ci.naturalWidth, ci.naturalHeight],
          exactPixelEquality: +((equal / pixels) * 100).toFixed(1),
          meanAbsRGB: +meanAbs.toFixed(1),
          normalizedSimilarity: +((1 - meanAbs / 255) * 100).toFixed(1),
          pixelsOver16: +((over16 / pixels) * 100).toFixed(1),
          sideBySide: sbs.toDataURL("image/png"),
          diff: dc.toDataURL("image/png"),
        };
      },
      { ref, cap },
    );

    writeFileSync(
      path.join(OUT_DIR, `${id}-${vp.key}-sbs.png`),
      Buffer.from(r.sideBySide.split(",")[1], "base64"),
    );
    writeFileSync(
      path.join(OUT_DIR, `${id}-${vp.key}-diff.png`),
      Buffer.from(r.diff.split(",")[1], "base64"),
    );

    const row = {
      board: id,
      viewport: vp.key,
      viewportSize: { width: vp.w, height: vp.h },
      referenceSha256: sha(refBuf),
      captureSha256: sha(capBuf),
      referenceSize: r.referenceSize,
      captureSize: r.captureSize,
      exactPixelEquality: r.exactPixelEquality,
      meanAbsRGB: r.meanAbsRGB,
      normalizedSimilarity: r.normalizedSimilarity,
      pixelsOver16: r.pixelsOver16,
    };
    results.push(row);
    delete r.sideBySide;
    delete r.diff;
    console.log(
      `${id}/${vp.key} meanAbsRGB=${row.meanAbsRGB} similarity=${row.normalizedSimilarity}% exact=${row.exactPixelEquality}% over16=${row.pixelsOver16}%`,
    );
  }
}

await browser.close();

const report = {
  generatedAt: new Date().toISOString(),
  method: "aspect-preserving 512x512 contain fit; RGB pixels; no model image input",
  referenceDir: REF_DIR,
  captureDir: CAP_DIR,
  count: results.length,
  meanAbsRGB: +(results.reduce((s, x) => s + x.meanAbsRGB, 0) / results.length).toFixed(1),
  meanSimilarity: +(results.reduce((s, x) => s + x.normalizedSimilarity, 0) / results.length).toFixed(1),
  rows: results,
};
writeFileSync(path.join(OUT_DIR, "scores.json"), JSON.stringify(report, null, 2));
console.log(
  `boards=${results.length} meanAbsRGB=${report.meanAbsRGB} meanSimilarity=${report.meanSimilarity}%`,
);
