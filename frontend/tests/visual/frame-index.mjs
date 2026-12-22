/**
 * Build the frame index for the Batch 3 evidence package from the verification
 * artefacts the comparison harness wrote. Read-only: it only reads
 * verification.json files and prints a Markdown table.
 *
 * Usage: node tests/visual/frame-index.mjs <batch-folder>
 */
import fs from "node:fs";
import path from "node:path";

const batch = process.argv[2] ?? "batch-03-auth";
const root = path.resolve(process.cwd(), "..", "docs/product-audit/visual-evidence", batch);

const rows = [];
for (const slug of fs.readdirSync(root)) {
  const file = path.join(root, slug, "verification.json");
  if (!fs.existsSync(file)) continue;
  const v = JSON.parse(fs.readFileSync(file, "utf8"));
  const m = v.metrics;
  rows.push({
    slug: v.slug,
    state: v.state,
    reference: v.reference.screen_id.slice(0, 8),
    dims: `${m.reference_width}x${m.reference_height} / ${m.application_width}x${m.application_height}`,
    identical: m.identical_percentage,
    differing: m.differing_pixel_count,
    meanAbs: m.mean_absolute_channel_difference,
    over32: m.pixels_over_threshold_32,
    refParity: v.reference_render_diagnostic.mean_absolute_channel_difference,
    exact: m.exact_identity_met,
    sha: v.source_identity.sha.slice(0, 7),
    build: v.source_identity.build_id,
    overflow: v.page.has_horizontal_overflow,
    heading: v.page.heading,
  });
}

rows.sort((a, b) => a.slug.localeCompare(b.slug));
console.log("| Frame | Approved state | Ref | Native dims ref/app | Identical px % | Differing px | Mean \\|Δ\\| | Δ>32 px | Exact identity | Diagnostic render parity | Overflow |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| \`${r.slug}\` | ${r.state} | \`${r.reference}\` | ${r.dims} | ${r.identical} | ${r.differing} | ${r.meanAbs} | ${r.over32} | ${r.exact ? "MET" : "not met"} | ${r.refParity} | ${r.overflow ? "YES" : "no"} |`,
  );
}
console.log(`\n${rows.length} frames.`);
