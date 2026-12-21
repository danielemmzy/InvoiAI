#!/usr/bin/env node
/**
 * Publish the visual-evidence index.
 *
 * Scans every verification.json under docs/product-audit/visual-evidence and writes a
 * self-contained index.html next to them, so a reviewer without access to this
 * worktree can open one page (or the GitHub-rendered file) and see, per frame:
 * the approved reference, the application capture, the overlay, the native-pixel
 * difference heatmap and the measured metrics and hashes.
 *
 * Nothing is generated or approximated: every image is the artifact that
 * `tests/visual/frame-compare.mjs` produced from a real render.
 *
 * Usage: node scripts/publish-evidence.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../docs/product-audit/visual-evidence");
// Approved Stitch exports live outside the repo; this is the same root the
// capture pipeline (tests/visual/frames.mjs) renders references from.
const REFERENCE_ROOT = "/home/developer/stitch-recovery/screens";

const BATCH_TITLES = {
  "batch-01": "Batch 01 — Work Queue, auth and settings pilot",
  "batch-02": "Batch 02 — Work Queue",
  "batch-03-integrations": "Batch 03 — ERP integrations",
  "batch-03-payments": "Batch 03 — Payments",
  "batch-03-reports": "Batch 03 — AP reports and insights",
  "batch-05-auth": "Batch 05 — Authentication",
};

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name === "verification.json") out.push(full);
  }
  return out;
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

const frames = [];
for (const file of walk(root).sort()) {
  const dir = path.dirname(file);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const metrics = data.metrics ?? data;
  const rel = (name) => {
    const candidate = path.join(dir, name);
    return fs.existsSync(candidate) ? path.relative(root, candidate).split(path.sep).join("/") : null;
  };
  const screenId = data.reference?.screen_id ?? "";
  // Resolve the approved export from the absolute reference root. The relative
  // path stored in older verification.json files (../stitch-recovery/...) no
  // longer resolves from this directory, so hash from the canonical root.
  const referenceSource =
    screenId && data.reference?.image
      ? path.join(REFERENCE_ROOT, screenId, path.basename(data.reference.image))
      : null;
  const capture = data.capture ?? {};
  const vp = (capture.viewport_css ?? "").split("x").map(Number);
  frames.push({
    batch: data.batch ?? path.relative(root, dir).split(path.sep)[0],
    slug: data.slug ?? path.basename(dir),
    family: data.family ?? "",
    state: data.state ?? "",
    route: data.route ?? "",
    generatedAt: data.generated_at ?? "",
    screenId,
    viewport: vp.length === 2 ? { width: vp[0], height: vp[1] } : null,
    dpr: capture.device_scale_factor ?? null,
    identical: metrics.identical_percentage ?? metrics.identical_pct ?? null,
    differing: metrics.differing_percentage ?? null,
    meanAbs: metrics.mean_absolute_channel_difference ?? metrics.mean_abs ?? null,
    comparedPixels: metrics.compared_pixel_count ?? null,
    identicalPixels: metrics.identical_pixel_count ?? null,
    differingPixels: metrics.differing_pixel_count ?? null,
    over8: metrics.pixels_over_threshold_8 ?? null,
    over16: metrics.pixels_over_threshold_16 ?? null,
    over32: metrics.pixels_over_threshold_32 ?? null,
    unmatchedReference: metrics.unmatched_reference_pixels ?? 0,
    unmatchedApplication: metrics.unmatched_application_pixels ?? 0,
    unmatched: (metrics.unmatched_reference_pixels ?? 0) + (metrics.unmatched_application_pixels ?? 0),
    referenceRenderDiff: data.reference_render_validation?.differ_percentage ?? null,
    referenceDimensions: data.reference_render_validation?.shipped_image
      ? { width: data.reference_render_validation.shipped_image.width, height: data.reference_render_validation.shipped_image.height }
      : null,
    reference: rel("01-stitch-original.png"),
    referenceFull: rel("01-stitch-original.fullpage.png"),
    implemented: rel("03-implemented.png"),
    overlay: rel("04-overlay.png"),
    diff: rel("05-pixel-difference.png"),
    sideBySide: rel("06-side-by-side.png"),
    referenceImageHash:
      referenceSource && fs.existsSync(referenceSource) ? sha256(referenceSource) : null,
    referenceCaptureHash: (() => {
      const shot = path.join(dir, "01-stitch-original.png");
      return fs.existsSync(shot) ? sha256(shot) : null;
    })(),
    implementedHash: (() => {
      const shot = path.join(dir, "03-implemented.png");
      return fs.existsSync(shot) ? sha256(shot) : null;
    })(),
    diffHash: (() => {
      const shot = path.join(dir, "05-pixel-difference.png");
      return fs.existsSync(shot) ? sha256(shot) : null;
    })(),
  });
}

const byBatch = new Map();
for (const frame of frames) {
  if (!byBatch.has(frame.batch)) byBatch.set(frame.batch, []);
  byBatch.get(frame.batch).push(frame);
}

const esc = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (value) => (value == null ? "—" : typeof value === "number" ? value.toLocaleString("en-GB", { maximumFractionDigits: 3 }) : esc(value));

function frameCard(frame) {
  const shots = [
    ["Approved Stitch reference", frame.reference, frame.referenceFull],
    ["Application capture", frame.implemented, null],
    ["Native-pixel difference", frame.diff, null],
    ["Overlay (no rescale)", frame.overlay, null],
  ].filter(([, src]) => src);
  return `
      <article class="frame">
        <header>
          <h3>${esc(frame.slug)} <span class="fam">${esc(frame.family)}</span></h3>
          <p class="meta"><code>${esc(frame.route)}</code> · ${esc(frame.state)} · Stitch <code>${esc(frame.screenId)}</code> · captured ${esc(frame.generatedAt)}</p>
        </header>
        <div class="shots">
          ${shots.map(([label, src]) => `<figure><a href="${esc(src)}"><img loading="lazy" src="${esc(src)}" alt="${esc(label)} for ${esc(frame.slug)}"></a><figcaption>${esc(label)}</figcaption></figure>`).join("\n          ")}
          ${frame.sideBySide ? `<figure><a href="${esc(frame.sideBySide)}"><img loading="lazy" src="${esc(frame.sideBySide)}" alt="Side-by-side comparison for ${esc(frame.slug)}"></a><figcaption>Side by side (reference | application)</figcaption></figure>` : ""}
        </div>
        <table class="metrics">
          <tbody>
            <tr><th>Identical</th><td>${num(frame.identical)}% (${num(frame.identicalPixels)} px)</td><th>Differing</th><td>${num(frame.differing)}% (${num(frame.differingPixels)} px)</td></tr>
            <tr><th>Compared pixels</th><td>${num(frame.comparedPixels)}</td><th>Unmatched px</th><td>${num(frame.unmatched)}</td></tr>
            <tr><th>Mean abs Δ (channel)</th><td>${num(frame.meanAbs)}</td><th>Viewport / DPR</th><td>${frame.viewport ? `${frame.viewport.width}×${frame.viewport.height}` : "—"} @ ${num(frame.dpr)}×</td></tr>
            <tr><th>Δ &gt; 8</th><td>${num(frame.over8)}</td><th>Δ &gt; 16</th><td>${num(frame.over16)}</td></tr>
            <tr><th>Δ &gt; 32</th><td>${num(frame.over32)}</td><th>Reference render Δ</th><td>${num(frame.referenceRenderDiff)}%</td></tr>
            <tr><th>Reference image SHA-256</th><td colspan="3"><code>${esc(frame.referenceImageHash ?? "n/a")}</code></td></tr>
            <tr><th>Application screenshot SHA-256</th><td colspan="3"><code>${esc(frame.implementedHash ?? "n/a")}</code></td></tr>
          </tbody>
        </table>
      </article>`;
}

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>InvoiAI — Stitch visual evidence</title>
<style>
 :root { --ink:#10152d; --muted:#5d6886; --line:#dce3f7; --accent:#315cf6; --bg:#f5f7ff; }
 * { box-sizing:border-box; }
 body { margin:0; padding:20px; font-family:"DM Sans",ui-sans-serif,system-ui,sans-serif; color:var(--ink); background:var(--bg); }
 h1 { font-size:clamp(20px,4vw,28px); margin:0 0 6px; }
 h2 { font-size:clamp(16px,2.4vw,20px); margin:28px 0 10px; }
 .lede { color:var(--muted); font-size:13px; line-height:1.65; max-width:80ch; margin:0 0 8px; }
 .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,560px),1fr)); gap:16px; }
 .frame { background:#fff; border:1px solid var(--line); border-radius:14px; padding:14px; box-shadow:0 8px 24px rgba(16,21,45,.06); }
 .frame h3 { font-size:15px; margin:0 0 4px; }
 .fam { display:inline-block; margin-left:6px; padding:2px 8px; border-radius:999px; background:#eef2ff; color:var(--accent); font-size:10px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; vertical-align:2px; }
 .meta { color:var(--muted); font-size:11px; margin:0 0 10px; overflow-wrap:anywhere; }
 code { background:#f2f5ff; padding:1px 5px; border-radius:5px; font-size:11px; overflow-wrap:anywhere; }
 .shots { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
 figure { margin:0; }
 img { width:100%; height:auto; border:1px solid var(--line); border-radius:8px; display:block; background:#fff; }
 figcaption { font-size:10px; color:var(--muted); margin-top:4px; }
 table.metrics { width:100%; border-collapse:collapse; margin-top:12px; font-size:11px; }
 table.metrics th, table.metrics td { border-top:1px solid var(--line); padding:5px 4px; text-align:left; vertical-align:top; }
 table.metrics th { color:var(--muted); font-weight:600; }
 @media (max-width:520px) { .shots { grid-template-columns:1fr; } body { padding:12px; } }
</style></head>
<body>
  <h1>InvoiAI — Stitch visual evidence</h1>
  <p class="lede">
    Every frame below compares an approved Stitch export with a capture of the real running application, at the
    frame's own CSS viewport and device scale factor. Nothing is resized, stretched, masked, blurred or generated:
    the reference column is a render of the approved export's own HTML, and the application column is a Playwright
    screenshot of the Next.js route.
  </p>
  <p class="lede">
    Percentages are raw comparisons and are <strong>not</strong> acceptance. Threshold similarity (Δ&gt;8/16/32) is
    reported separately from exact pixel identity; exact identity would require 100% identical, 0 differing and 0
    unmatched pixels. Data comes from intercepted BFF fixtures with synthetic values, so these are fixture-backed
    captures, not authenticated backend acceptance. Independent acceptance belongs to the reviewer.
  </p>
  <p class="lede">Generated ${new Date().toISOString()} · ${frames.length} frames · reference and screenshot SHA-256 per frame.</p>
  ${[...byBatch.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([batch, list]) => `<h2>${esc(BATCH_TITLES[batch] ?? batch)} <span class="fam">${list.length} frame${list.length === 1 ? "" : "s"}</span></h2>
    <div class="grid">${list.map(frameCard).join("")}
    </div>`,
    )
    .join("\n  ")}
</body></html>
`;

fs.writeFileSync(path.join(root, "index.html"), html);

// A machine-readable twin, so a reviewer can diff numbers without opening images.
fs.writeFileSync(
  path.join(root, "frames.json"),
  `${JSON.stringify({ generated_at: new Date().toISOString(), frame_count: frames.length, frames }, null, 2)}\n`,
);

console.log(`published ${frames.length} frames to docs/product-audit/visual-evidence/index.html`);
for (const [batch, list] of [...byBatch.entries()].sort()) console.log(`  ${batch}: ${list.length}`);
