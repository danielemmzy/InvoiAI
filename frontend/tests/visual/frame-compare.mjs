/**
 * Frame-to-frame visual comparison against the approved native export.
 *
 * The measured comparison is application pixels against the **immutable exported
 * reference PNG** — the artefact itself, never a re-render of it:
 *   1. capture the running application at the frame's CSS viewport and device
 *      scale factor, with deterministic fixture data;
 *   2. capture the approved reference HTML at the same viewport/scale as a
 *      *diagnostic only* — it never contributes to the measured result, it only
 *      shows how much of a difference is the reference's own rendering noise;
 *   3. compare decoded pixels one-to-one against the exported PNG. Nothing is
 *      resized, stretched, cropped, masked, blurred or interpolated; a size
 *      difference is reported as a dimension mismatch and the frame is marked
 *      not comparable instead of being forced to fit;
 *   4. hash both images and bind the receipt to the source tree SHA and the built
 *      artefact id, so a receipt cannot outlive the code it describes.
 *
 * Exact identity means every compared pixel is identical: no tolerance, no
 * perceptual metric is ever mapped onto the identity result.
 *
 * Usage: node tests/visual/frame-compare.mjs <frame-slug> [--base=http://127.0.0.1:3111]
 * Output: docs/product-audit/visual-evidence/<batch>/<slug>/
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { frameBySlug, REFERENCE_ROOT, REFERENCE_SCALE } from "./frames.mjs";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";

const HARNESS_VERSION = "frame-compare/3 — native PNG target, no tolerance, full-height capture";
const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const repoRoot = path.resolve(frontendRoot, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");
const sharp = require("sharp");

const slug = process.argv[2];
const base = (process.argv.find((arg) => arg.startsWith("--base=")) ?? "--base=http://127.0.0.1:3111").slice(7);
const batch = (process.argv.find((arg) => arg.startsWith("--batch=")) ?? "--batch=batch-02").slice(8);
if (!slug) throw new Error("Usage: node tests/visual/frame-compare.mjs <frame-slug>");

const frame = frameBySlug(slug);
const scale = frame.scale ?? REFERENCE_SCALE;
const outDir = path.join(repoRoot, "docs/product-audit/visual-evidence", batch, slug);
fs.mkdirSync(outDir, { recursive: true });

const referenceHtml = path.join(REFERENCE_ROOT, frame.reference, `${frame.reference}.html`);
const referenceImage = path.join(REFERENCE_ROOT, frame.reference, frame.referenceImage);

/** Bind every receipt to the code and artefact it describes. */
function sourceIdentity() {
  const run = (args) => execSync(args, { cwd: frontendRoot }).toString().trim();
  const sha = run("git rev-parse HEAD");
  const branch = run("git rev-parse --abbrev-ref HEAD");
  const dirty = run("git status --porcelain -- src package.json tests").length > 0;
  let buildId = null;
  try {
    buildId = fs.readFileSync(path.join(frontendRoot, ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    buildId = null;
  }
  return { sha, branch, dirty, build_id: buildId };
}

/** Raw RGB pixels plus per-pixel statistics. */
async function readPixels(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** Wait for real render completion rather than a fixed delay. */
async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

function comparePixels(ref, app) {
  const width = Math.min(ref.width, app.width);
  const height = Math.min(ref.height, app.height);
  const diff = Buffer.alloc(width * height * 3);
  let channelSum = 0;
  let identical = 0;
  let differing = 0;
  const over = { 8: 0, 16: 0, 32: 0 };
  const columnDiff = new Float64Array(width);
  const rowDiff = new Float64Array(height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const refIndex = (y * ref.width + x) * 3;
      const appIndex = (y * app.width + x) * 3;
      const outIndex = (y * width + x) * 3;
      let maxDelta = 0;
      for (let c = 0; c < 3; c += 1) {
        const delta = Math.abs(ref.data[refIndex + c] - app.data[appIndex + c]);
        channelSum += delta;
        if (delta > maxDelta) maxDelta = delta;
        diff[outIndex + c] = Math.min(255, delta * 3);
      }
      if (maxDelta === 0) identical += 1;
      else differing += 1;
      if (maxDelta > 8) over[8] += 1;
      if (maxDelta > 16) over[16] += 1;
      if (maxDelta > 32) over[32] += 1;
      columnDiff[x] += maxDelta;
      rowDiff[y] += maxDelta;
    }
  }

  const compared = width * height;
  return {
    diff: { data: diff, width, height },
    metrics: {
      compared_pixel_count: compared,
      identical_pixel_count: identical,
      identical_percentage: Number(((identical / compared) * 100).toFixed(3)),
      differing_pixel_count: differing,
      differing_percentage: Number(((differing / compared) * 100).toFixed(3)),
      mean_absolute_channel_difference: Number((channelSum / (compared * 3)).toFixed(3)),
      pixels_over_threshold_8: over[8],
      pixels_over_threshold_16: over[16],
      pixels_over_threshold_32: over[32],
      columnDiff,
      rowDiff,
    },
  };
}

/** Bands where the difference concentrates, so a reviewer looks at the right rows. */
function worstBands(rowDiff, width, height) {
  const bandHeight = Math.max(1, Math.round(height / 12));
  const bands = [];
  for (let start = 0; start < height; start += bandHeight) {
    const end = Math.min(height, start + bandHeight);
    let sum = 0;
    for (let y = start; y < end; y += 1) sum += rowDiff[y];
    bands.push({
      y_from: start,
      y_to: end,
      mean_max_channel_difference: Number((sum / ((end - start) * width)).toFixed(2)),
    });
  }
  return bands.sort((a, b) => b.mean_max_channel_difference - a.mean_max_channel_difference).slice(0, 5);
}

async function probeGeometry(page, pairs) {
  return page.evaluate((selectors) => {
    const result = [];
    for (const [name, referenceSelector, appSelector] of selectors) {
      const element = document.querySelector(appSelector ?? referenceSelector);
      if (!element) {
        result.push({ name, found: false });
        continue;
      }
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      result.push({
        name,
        found: true,
        x: Number(rect.x.toFixed(2)),
        y: Number(rect.y.toFixed(2)),
        width: Number(rect.width.toFixed(2)),
        height: Number(rect.height.toFixed(2)),
        padding: style.padding,
        background: style.backgroundColor,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
      });
    }
    return result;
  }, pairs);
}

function geometryDeltas(refGeometry, appGeometry) {
  return refGeometry.map((refEntry) => {
    const appEntry = appGeometry.find((entry) => entry.name === refEntry.name) ?? { found: false };
    if (!refEntry.found || !appEntry.found) return { name: refEntry.name, matched: false };
    return {
      name: refEntry.name,
      matched: true,
      dx: Number((appEntry.x - refEntry.x).toFixed(2)),
      dy: Number((appEntry.y - refEntry.y).toFixed(2)),
      dwidth: Number((appEntry.width - refEntry.width).toFixed(2)),
      dheight: Number((appEntry.height - refEntry.height).toFixed(2)),
      padding: { reference: refEntry.padding, application: appEntry.padding },
      background: { reference: refEntry.background, application: appEntry.background },
      exact: refEntry.x === appEntry.x && refEntry.y === appEntry.y && refEntry.width === appEntry.width && refEntry.height === appEntry.height,
    };
  });
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: frame.viewport,
    deviceScaleFactor: scale,
    locale: "en-GB",
    timezoneId: "Europe/London",
    reducedMotion: "reduce",
    colorScheme: "light",
  });

  // ---- reference (diagnostic render only; never the measured target) -------------
  const refPage = await context.newPage();
  await refPage.goto(`file://${referenceHtml}`, { waitUntil: "networkidle" });
  await settle(refPage);
  const diagnosticShot = path.join(outDir, "07-diagnostic-html-render.png");
  await refPage.screenshot({ path: diagnosticShot });
  const refGeometry = frame.geometry.length ? await probeGeometry(refPage, frame.geometry.map(([name, refSelector]) => [name, refSelector])) : [];
  await refPage.close();

  // The exported reference PNG is copied in unchanged so the receipt carries the
  // exact artefact that was measured (no re-encode, no rescale).
  const refCopy = path.join(outDir, `01-native-reference${path.extname(referenceImage)}`);
  fs.copyFileSync(referenceImage, refCopy);

  const shipped = await readPixels(referenceImage);
  const rendered = await readPixels(diagnosticShot);
  const diagnostic = comparePixels(shipped, rendered);
  const referenceRender = {
    role: "diagnostic only — the HTML render never contributes to the measured identity result",
    exported_png: { file: path.basename(referenceImage), width: shipped.width, height: shipped.height },
    html_render: { file: path.basename(referenceHtml), width: rendered.width, height: rendered.height },
    mean_absolute_channel_difference: diagnostic.metrics.mean_absolute_channel_difference,
    differ_percentage: diagnostic.metrics.differing_percentage,
  };

  // ---- application ---------------------------------------------------------------
  // When the approved export is a full-page capture taller than the frame viewport,
  // the application is captured at the export's own CSS height so both sides land on
  // the same native grid. Nothing is resized after capture; if the document still
  // differs in size it is reported as a dimension mismatch.
  const referencePixels = await readPixels(referenceImage);
  const captureHeight = Math.max(frame.viewport.height, Math.round(referencePixels.height / scale));
  const captureViewport = { width: frame.viewport.width, height: captureHeight };
  const appContext = await browser.newContext({
    viewport: captureViewport,
    deviceScaleFactor: scale,
    locale: "en-GB",
    timezoneId: "Europe/London",
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const isPayments = frame.fixtures === "payments";
  const isIntegrations = frame.fixtures === "integrations";
  const isReports = frame.fixtures === "reports";
  const isBilling = frame.fixtures === "billing";
  const isTeam = frame.fixtures === "team";
  const isWorkspace = frame.fixtures === "workspace";
  const isApRules = frame.fixtures === "ap-rules";
  const isAccounts = frame.fixtures === "accounts";
  const isSettings = frame.fixtures === "settings";
  if (frame.authed) {
    await appContext.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
    await appContext.addInitScript(sessionScript(), {
      workspace: workspaceId,
      path: frame.route,
      ...(isPayments || isIntegrations || isReports || isTeam || isWorkspace || isApRules || isAccounts || isSettings
        ? { workspaceName: "Acme Global Ops", entity: "Entity #1042", currency: "EUR", email: "sarah.jenkins@acmeglobal.example", role: "ap_specialist" }
        : {}),
    });
  }
  const appPage = await appContext.newPage();
  await appPage.route(
    "**/api/bff/**",
    bffRoutes({
      permissions: frame.permissions,
      payments: isPayments,
      integrations: isIntegrations,
      reports: isReports,
      reportsState: frame.reportsState,
      billing: isBilling,
      billingState: frame.billingState,
      team: isTeam,
      teamState: frame.teamState,
      workspaces: isWorkspace,
      workspacesState: frame.workspacesState,
      apRules: isApRules,
      accounts: isAccounts,
      settings: isSettings,
      settingsState: frame.settingsState,
      auth: frame.auth,
      paymentsCurrency: frame.paymentsCurrency,
    }),
  );
  await appPage.goto(`${base}${frame.route}`, { waitUntil: "networkidle" }).catch(() => {});
  await settle(appPage);
  // Drive the frame into the state the approved reference draws (dialog, tab).
  for (const action of frame.actions ?? []) {
    if (action.type === "click") {
      const target = appPage.locator(action.selector).first();
      await target.click({ timeout: 5000 }).catch((error) => {
        throw new Error(`Frame action failed for ${action.selector}: ${error.message}`);
      });
    }
    if (action.type === "fill") {
      await appPage.locator(action.selector).first().fill(action.value ?? "", { timeout: 5000 }).catch((error) => {
        throw new Error(`Frame fill failed for ${action.selector}: ${error.message}`);
      });
    }
    if (action.type === "wait") await appPage.waitForTimeout(action.ms ?? 200);
  }
  await settle(appPage);
  await appPage.waitForTimeout(400);
  const appShot = path.join(outDir, "03-implemented.png");
  await appPage.screenshot({ path: appShot });
  await appPage.screenshot({ path: path.join(outDir, "03-implemented.fullpage.png"), fullPage: true });
  const appGeometry = frame.geometry.length ? await probeGeometry(appPage, frame.geometry.map(([name, , appSelector]) => [name, appSelector])) : [];
  const pageMetrics = await appPage.evaluate(() => ({
    url: location.pathname + location.search,
    doc_width: document.documentElement.scrollWidth,
    doc_height: document.documentElement.scrollHeight,
    viewport_width: innerWidth,
    viewport_height: innerHeight,
    has_horizontal_overflow: document.documentElement.scrollWidth > innerWidth,
    heading: document.querySelector("h1")?.textContent?.trim() ?? null,
    shell_count: document.querySelectorAll("aside").length,
    main_count: document.querySelectorAll("main").length,
  }));
  await appContext.close();

  // ---- comparison: application pixels vs the exported native PNG -----------------
  const refPixels = referencePixels;
  const appPixels = await readPixels(appShot);
  const { diff, metrics } = comparePixels(refPixels, appPixels);

  const mismatch = refPixels.width !== appPixels.width || refPixels.height !== appPixels.height;
  const unmatchedReferencePixels = mismatch ? refPixels.width * refPixels.height - metrics.compared_pixel_count : 0;
  const unmatchedApplicationPixels = mismatch ? appPixels.width * appPixels.height - metrics.compared_pixel_count : 0;
  const exactIdentityMet =
    !mismatch && metrics.differing_pixel_count === 0 && unmatchedReferencePixels === 0 && unmatchedApplicationPixels === 0;

  const sha256File = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const identity = sourceIdentity();

  await sharp(diff.data, { raw: { width: diff.width, height: diff.height, channels: 3 } })
    .png()
    .toFile(path.join(outDir, "05-pixel-difference.png"));

  // Overlay on a canvas that fits both captures; nothing is rescaled.
  const overlayWidth = Math.max(refPixels.width, appPixels.width);
  const overlayHeight = Math.max(refPixels.height, appPixels.height);
  await sharp({ create: { width: overlayWidth, height: overlayHeight, channels: 3, background: "#101010" } })
    .composite([
      { input: refCopy, left: 0, top: 0 },
      { input: await sharp(appShot).ensureAlpha(0.5).png().toBuffer(), left: 0, top: 0 },
    ])
    .png()
    .toFile(path.join(outDir, "04-overlay.png"));

  // Review copies are scaled for reading only and are never measured.
  const halfWidth = Math.round(Math.min(refPixels.width, appPixels.width) / 2);
  const maxHeight = Math.max(refPixels.height, appPixels.height);
  await sharp({ create: { width: halfWidth * 2 + 40, height: maxHeight, channels: 3, background: "#101010" } })
    .composite([
      { input: await sharp(refCopy).resize(halfWidth).png().toBuffer(), left: 0, top: 0 },
      { input: await sharp(appShot).resize(halfWidth).png().toBuffer(), left: halfWidth + 40, top: 0 },
    ])
    .png()
    .toFile(path.join(outDir, "06-side-by-side.png"));

  const verification = {
    slug: frame.slug,
    family: frame.family,
    state: frame.state,
    route: frame.route,
    batch,
    generated_at: new Date().toISOString(),
    harness_version: HARNESS_VERSION,
    source_identity: identity,
    reference: {
      screen_id: frame.reference,
      html: path.relative(repoRoot, referenceHtml),
      image: path.relative(repoRoot, referenceImage),
      image_sha256: sha256File(referenceImage),
      image_copied_unchanged_to: path.relative(repoRoot, refCopy),
      measured_against: "the exported native PNG, decoded and compared one-to-one",
    },
    application_capture_sha256: sha256File(appShot),
    capture: {
      base,
      viewport_css: `${captureViewport.width}x${captureViewport.height}`,
      device_scale_factor: scale,
      locale: "en-GB",
      timezone: "Europe/London",
      reduced_motion: "reduce",
      color_scheme: "light",
      fonts: "waited for document.fonts.ready",
      data_source: "deterministic fixtures intercepted at /api/bff/** inside the Playwright context",
      reference_image_dimensions: { width: refPixels.width, height: refPixels.height },
      application_image_dimensions: { width: appPixels.width, height: appPixels.height },
    },
    reference_render_diagnostic: referenceRender,
    metrics: {
      scope: "full viewport frame; application pixels compared one-to-one against the exported native reference PNG at native dimensions. Neither image is resized, stretched, cropped, masked or interpolated; there is no tolerance band and no perceptual metric is used for the identity result",
      identity_requirement: "100% identical decoded pixels, zero differing pixels, zero unmatched pixels",
      exact_identity_met: exactIdentityMet,
      comparable: !mismatch,
      reference_width: refPixels.width,
      reference_height: refPixels.height,
      application_width: appPixels.width,
      application_height: appPixels.height,
      dimension_mismatch: { width: refPixels.width !== appPixels.width, height: refPixels.height !== appPixels.height },
      compared_pixel_count: metrics.compared_pixel_count,
      identical_pixel_count: metrics.identical_pixel_count,
      identical_percentage: metrics.identical_percentage,
      differing_pixel_count: metrics.differing_pixel_count,
      differing_percentage: metrics.differing_percentage,
      mean_absolute_channel_difference: metrics.mean_absolute_channel_difference,
      pixels_over_threshold_8: metrics.pixels_over_threshold_8,
      pixels_over_threshold_16: metrics.pixels_over_threshold_16,
      pixels_over_threshold_32: metrics.pixels_over_threshold_32,
      unmatched_reference_pixels: unmatchedReferencePixels,
      unmatched_application_pixels: unmatchedApplicationPixels,
      worst_bands: worstBands(metrics.rowDiff, diff.width, diff.height),
      metric_definitions: {
        identical: "max channel |Δ| == 0 for the pixel",
        differing: "max channel |Δ| > 0 for the pixel",
        threshold_n: "pixels where max channel |Δ| > n",
        mean_absolute_channel_difference: "mean |Δ| over every channel of every compared pixel (0-255)",
      },
    },
    geometry: {
      pairs: frame.geometry.map(([name, refSelector, appSelector]) => ({ name, reference_selector: refSelector, application_selector: appSelector })),
      reference: refGeometry,
      application: appGeometry,
      deltas: geometryDeltas(refGeometry, appGeometry),
    },
    page: pageMetrics,
    artifacts: [
      `01-native-reference${path.extname(referenceImage)}`,
      "02-before.png",
      "07-diagnostic-html-render.png",
      "03-implemented.png",
      "03-implemented.fullpage.png",
      "04-overlay.png",
      "05-pixel-difference.png",
      "06-side-by-side.png",
      "verification.json",
    ],
  };

  fs.writeFileSync(path.join(outDir, "verification.json"), JSON.stringify(verification, null, 2));
  const baseline = path.join(outDir, "02-before.png");
  if (!fs.existsSync(baseline)) fs.copyFileSync(appShot, baseline);

  console.log(
    JSON.stringify(
      {
        slug: frame.slug,
        identical_pct: metrics.identical_percentage,
        differing_pct: metrics.differing_percentage,
        mean_abs: metrics.mean_absolute_channel_difference,
        over_8: metrics.pixels_over_threshold_8,
        over_16: metrics.pixels_over_threshold_16,
        over_32: metrics.pixels_over_threshold_32,
        exact_identity_met: exactIdentityMet,
        source_sha: identity.sha,
        build_id: identity.build_id,
        tree_dirty: identity.dirty,
        diagnostic_render_parity: referenceRender.mean_absolute_channel_difference,
        dims: `${refPixels.width}x${refPixels.height} vs ${appPixels.width}x${appPixels.height}`,
        page: pageMetrics,
      },
      null,
      2,
    ),
  );
  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
