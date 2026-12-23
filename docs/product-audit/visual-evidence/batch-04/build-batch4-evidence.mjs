/**
 * Build the Batch 4 evidence index from the native frame receipts.
 *
 * Reads docs/product-audit/visual-evidence/<batch>/<slug>/verification.json for
 * the 58 native comparisons, checks that every receipt is bound to one source
 * tree and one production build, and writes metrics.json + metrics.md next to
 * this script. It never modifies a receipt or an image.
 *
 * Usage: node build-batch4-evidence.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const evidenceRoot = path.resolve(here, "..");
const repoRoot = path.resolve(evidenceRoot, "../../../..");

// The 58 native comparisons: 36 Batch 3 family frames + 22 auth-family states.
const FRAMES = [
  ["batch-03", "ap-rules-edit-threshold"],
  ["batch-03", "ap-rules-governance"],
  ["batch-03", "auth-forgot-password"],
  ["batch-03", "auth-login-desktop"],
  ["batch-03", "auth-mfa-verification"],
  ["batch-03", "auth-reset-password"],
  ["batch-03", "auth-signup-desktop"],
  ["batch-03", "auth-verify-email"],
  ["batch-03", "billing-default"],
  ["batch-03", "billing-enterprise-managed"],
  ["batch-03", "billing-error"],
  ["batch-03", "billing-limit-reached"],
  ["batch-03", "billing-loading"],
  ["batch-03", "erp-connect-modal"],
  ["batch-03", "erp-integrations-hub"],
  ["batch-03", "erp-sync-error"],
  ["batch-03", "erp-sync-progress"],
  ["batch-03", "reports-aging"],
  ["batch-03", "reports-aging-delinquency"],
  ["batch-03", "reports-aging-export"],
  ["batch-03", "reports-aging-zero"],
  ["batch-03", "reports-insights"],
  ["batch-03", "reports-insights-empty"],
  ["batch-03", "reports-insights-error"],
  ["batch-03", "reports-insights-loading"],
  ["batch-03", "settings-account-desktop"],
  ["batch-03", "settings-accounting-desktop"],
  ["batch-03", "settings-hub-desktop"],
  ["batch-03", "settings-organization-desktop"],
  ["batch-03", "settings-team-desktop"],
  ["batch-03", "team-approval-authority"],
  ["batch-03", "team-invite-modal"],
  ["batch-03", "team-members-rbac"],
  ["batch-03", "workspace-switcher"],
  ["batch-03", "workspace-switcher-empty"],
  ["batch-03", "workspace-switcher-error"],
  ["batch-03-auth", "b3-login-invalid-credentials"],
  ["batch-03-auth", "b3-reset-default"],
  ["batch-03-auth", "b3-reset-expired-token"],
  ["batch-03-auth", "b3-reset-invalid-token"],
  ["batch-03-auth", "b3-reset-mismatch"],
  ["batch-03-auth", "b3-reset-request-failed"],
  ["batch-03-auth", "b3-reset-requirements"],
  ["batch-03-auth", "b3-reset-submitting"],
  ["batch-03-auth", "b3-reset-success"],
  ["batch-03-auth", "b3-reset-validation"],
  ["batch-03-auth", "b3-settings-access-restricted"],
  ["batch-03-auth", "b3-settings-section-unavailable"],
  ["batch-03-auth", "b3-verify-continue"],
  ["batch-03-auth", "b3-verify-default"],
  ["batch-03-auth", "b3-verify-expired-code"],
  ["batch-03-auth", "b3-verify-failed"],
  ["batch-03-auth", "b3-verify-in-progress"],
  ["batch-03-auth", "b3-verify-invalid-code"],
  ["batch-03-auth", "b3-verify-resend-progress"],
  ["batch-03-auth", "b3-verify-resend-rate-limit"],
  ["batch-03-auth", "b3-verify-resend-success"],
  ["batch-03-auth", "b3-verify-success"],
];

const rows = FRAMES.map(([batch, slug]) => {
  const file = path.join(evidenceRoot, batch, slug, "verification.json");
  if (!fs.existsSync(file)) throw new Error(`missing receipt: ${file}`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const m = d.metrics;
  return {
    batch,
    slug,
    family: d.family,
    state: d.state,
    route: d.route,
    generated_at: d.generated_at,
    harness_version: d.harness_version,
    source_sha: d.source_identity.sha,
    source_branch: d.source_identity.branch,
    tree_dirty: d.source_identity.dirty,
    build_id: d.source_identity.build_id,
    reference_id: d.reference.screen_id,
    reference_sha256: d.reference.image_sha256,
    reference_copy: d.reference.image_copied_unchanged_to,
    capture_sha256: d.application_capture_sha256,
    viewport_css: d.capture.viewport_css,
    device_scale_factor: d.capture.device_scale_factor,
    base: d.capture.base,
    reference_dimensions: d.capture.reference_image_dimensions,
    application_dimensions: d.capture.application_image_dimensions,
    identical_pct: m.identical_percentage,
    differing_pct: m.differing_percentage,
    mean_abs: m.mean_absolute_channel_difference,
    over_8: m.pixels_over_threshold_8,
    over_16: m.pixels_over_threshold_16,
    over_32: m.pixels_over_threshold_32,
    exact_identity_met: m.exact_identity_met,
    comparable: m.comparable,
    dimension_mismatch: m.dimension_mismatch,
    unmatched_reference_pixels: m.unmatched_reference_pixels,
    unmatched_application_pixels: m.unmatched_application_pixels,
    page_heading: d.page.heading,
    page_shell_count: d.page.shell_count,
    has_horizontal_overflow: d.page.has_horizontal_overflow,
  };
});

const identities = [...new Set(rows.map((r) => `${r.source_sha}|${r.build_id}|${r.tree_dirty}`))];
const inconsistent = identities.length !== 1;

const sorted = [...rows].sort((a, b) => b.identical_pct - a.identical_pct);
const median = sorted[Math.floor(sorted.length / 2)].identical_pct;
const best = sorted[0];
const worst = sorted[sorted.length - 1];
const mismatches = rows.filter((r) => r.dimension_mismatch.width || r.dimension_mismatch.height);

const summary = {
  generated_at: new Date().toISOString(),
  frame_count: rows.length,
  identities,
  identity_consistent: !inconsistent,
  all_comparable: rows.every((r) => r.comparable),
  all_clean_tree: rows.every((r) => r.tree_dirty === false),
  exact_identity_count: rows.filter((r) => r.exact_identity_met).length,
  dimension_mismatch_count: mismatches.length,
  dimension_mismatches: mismatches.map((r) => r.slug),
  median_identical_pct: median,
  best: { slug: best.slug, identical_pct: best.identical_pct, mean_abs: best.mean_abs },
  worst: { slug: worst.slug, identical_pct: worst.identical_pct, mean_abs: worst.mean_abs },
  distinct_routes: [...new Set(rows.map((r) => r.route.split("#")[0].split("?")[0]))].sort(),
  distinct_slugs: rows.length,
  horizontal_overflow_frames: rows.filter((r) => r.has_horizontal_overflow).map((r) => r.slug),
};

if (inconsistent) {
  console.error("Recipts are bound to more than one source/build identity:", identities);
  process.exitCode = 1;
}

fs.writeFileSync(path.join(here, "metrics.json"), `${JSON.stringify({ summary, frames: rows }, null, 2)}\n`);

const md = [
  "| Batch | Frame | Route | Reference | Native dims | Identical % | Mean abs Δ | Exact | Comparable | Unmatched app px |",
  "|---|---|---|---|---|---|---|---|---|---|",
  ...sorted.map(
    (r) =>
      `| ${r.batch} | \`${r.slug}\` | \`${r.route}\` | \`${r.reference_id.slice(0, 8)}…\` | ${r.reference_dimensions.width}×${r.reference_dimensions.height} | ${r.identical_pct.toFixed(3)} | ${r.mean_abs.toFixed(3)} | ${r.exact_identity_met} | ${r.comparable} | ${r.unmatched_application_pixels} |`,
  ),
].join("\n");
fs.writeFileSync(path.join(here, "metrics.md"), `${md}\n`);

console.log(
  JSON.stringify(
    { summary, identity_consistent: !inconsistent, rows: rows.length },
    null,
    2,
  ),
);
