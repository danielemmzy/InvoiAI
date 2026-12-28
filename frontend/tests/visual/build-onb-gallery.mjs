// FreePi 3 — Batch 2 onboarding private gallery builder.
//
// Copies the captured frames, the approved reference panels and the comparison
// renders into one self-contained private folder and writes index.html for
// independent human/visual inspection. No image is ever attached to a model
// conversation; every comparison is also printed as text by
// compare-onb-boards-v3.mjs.
//
// node tests/visual/build-onb-gallery.mjs <galleryDir>
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = "/home/developer/invoiai-v3-freepi3";
const CAP_DIR = process.env.CAP_DIR || `${root}/.scratch/v3vis/onb-captured`;
const REF_DIR = process.env.REF_DIR || `${root}/.scratch/v3vis/onb-ref/panels`;
const CMP_DIR = process.env.CMP_DIR || `${root}/.scratch/v3vis/onb-cmp`;
const OUT = process.argv[2] || process.env.GALLERY_DIR || `${root}/.scratch/v3vis/onb-gallery`;

const manifest = JSON.parse(readFileSync(path.join(CAP_DIR, "manifest.json"), "utf8"));
const scores = JSON.parse(readFileSync(path.join(CMP_DIR, "scores.json"), "utf8"));
const score = (id, vp) =>
  scores.rows.find((r) => r.board === id && r.viewport === vp) ?? null;

mkdirSync(path.join(OUT, "reference"), { recursive: true });
mkdirSync(path.join(OUT, "comparisons"), { recursive: true });

for (const b of manifest.boards) copyFileSync(b.file, path.join(OUT, path.basename(b.file)));
for (const f of new Set(manifest.boards.map((b) => b.board))) {
  for (const vp of ["desktop", "mobile"]) {
    const src = path.join(REF_DIR, `${f}-${vp}.png`);
    if (existsSync(src)) copyFileSync(src, path.join(OUT, "reference", `${f}-${vp}.png`));
  }
}
for (const id of new Set(manifest.boards.map((b) => b.board))) {
  for (const vp of ["desktop", "mobile"]) {
    for (const kind of ["sbs", "diff"]) {
      const src = path.join(CMP_DIR, `${id}-${vp}-${kind}.png`);
      if (existsSync(src)) copyFileSync(src, path.join(OUT, "comparisons", `${id}-${vp}-${kind}.png`));
    }
  }
}

const pages = { "ONB-01": 7, "ONB-JOIN": 7, "ONB-02": 8, "ONB-03": 8, "ONB-04": 9, "ONB-05": 9, "ONB-06": 10, "ONB-07": 10 };
const order = ["ONB-01", "ONB-JOIN", "ONB-02", "ONB-03", "ONB-04", "ONB-05", "ONB-06", "ONB-07"];
const boardIds = [...new Set(manifest.boards.map((b) => b.board))].sort(
  (a, b) => order.indexOf(a) - order.indexOf(b),
);

const sections = boardIds
  .map((id) => {
    const rows = manifest.boards.filter((b) => b.board === id);
    const route = rows[0].route;
    const title = rows[0].boardTitle;
    const frames = rows
      .map(
        (b) =>
          `<figure><figcaption>${b.viewport} · ${b.viewportSize.width}×${b.viewportSize.height} · sha ${b.sha256.slice(0, 12)}</figcaption><img src="${path.basename(b.file)}" alt="${id} ${b.viewport} capture"></figure>`,
      )
      .join("");
    const refs = ["desktop", "mobile"]
      .map(
        (vp) =>
          `<figure><figcaption>approved ${vp}</figcaption><img src="reference/${id}-${vp}.png" alt="${id} approved ${vp}"></figure>`,
      )
      .join("");
    const cmps = ["desktop", "mobile"]
      .map((vp) => {
        const s = score(id, vp);
        const meta = s
          ? `meanAbsRGB ${s.meanAbsRGB} · similarity ${s.normalizedSimilarity}% · exact ${s.exactPixelEquality}% · over16 ${s.pixelsOver16}%`
          : "no comparison";
        return `<div class="cmp"><p class="meta">${vp} — ${meta}</p><div class="row"><figure><figcaption>approved | capture</figcaption><img src="comparisons/${id}-${vp}-sbs.png" alt="${id} ${vp} side by side"></figure><figure><figcaption>amplified difference</figcaption><img src="comparisons/${id}-${vp}-diff.png" alt="${id} ${vp} difference"></figure></div></div>`;
      })
      .join("");
    return `<section><h2>${id} — ${title}</h2><p class="meta"><code>${route}</code> · review p.${pages[id]} · build ${manifest.build}</p><div class="row">${frames}</div><div class="row refs">${refs}</div>${cmps}</section>`;
  })
  .join("\n");

const html = `<!doctype html><meta charset="utf-8"><title>V3 Batch 2 Onboarding Evidence — FreePi 3</title><style>body{font:14px system-ui;background:#0b1220;color:#e2e8f0;margin:24px;max-width:1600px}h2{margin:32px 0 4px}.meta{color:#94a3b8;margin:0 0 12px}.row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px}figure{margin:0}figcaption{font-size:12px;color:#94a3b8;padding:4px 0}img{display:block;max-height:420px;max-width:100%;border-radius:6px;border:1px solid #334155}.refs img{border-color:#475569}.cmp{margin-top:6px}</style><h1>V3 Batch 2 — Onboarding boards (ONB-01…07, ONB-JOIN)</h1><p class="meta">FreePi 3 · build ${manifest.build} · sha ${manifest.sha} · ${manifest.captureCount} captures · ${manifest.rejections.length} rejections · ${scores.count} comparisons · mean similarity ${scores.meanSimilarity}%</p>
${sections}
</body>`;

writeFileSync(path.join(OUT, "index.html"), html);
console.log(`gallery: ${OUT}/index.html · ${manifest.captureCount} frames · ${scores.count} comparisons`);
