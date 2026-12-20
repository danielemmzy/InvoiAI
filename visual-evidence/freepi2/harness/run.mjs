/**
 * FreePi 2 supplier/procurement visual evidence harness.
 * Renders the real Next.js app with intercepted synthetic BFF fixtures at the
 * Stitch reference CSS viewport (derived from the undistorted reference image),
 * DPR 2, then writes reference originals, normalized references, actual
 * screenshots, 50/50 overlays, amplified pixel differences, undistorted
 * side-by-sides, full-frame and owned page-content measurements, and provenance.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { makeHandler } from "./fixtures.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");
const sharp = require("sharp");

const REPO = "/tmp/freepi2";
const RECOVERY = "/home/developer/stitch-recovery";
const BASE = "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2";
const MANIFEST_PATH = path.join(RECOVERY, "manifest.json");
const MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
const BY_ID = new Map(MANIFEST.screens.map((s) => [s.screen_id, s]));
const WORKSPACE_ID = "local-workspace-visual";
const REFERENCE_BASE_COMMIT = "3ee14366a4905aaffa0634b9532ea26c59951dbd";
const PLAYWRIGHT_VERSION = JSON.parse(fs.readFileSync("/home/developer/invoiai-frontend-launch/frontend/node_modules/@playwright/test/package.json", "utf8")).version;
const FIXTURE_PATH = "/tmp/freepi2/visual-evidence/freepi2/harness/fixtures.mjs";

const jobs = [
  // 05 Supplier Profile
  { slug: "s05-overview", group: "desktop", reference: "55a771d5de264960b2df6b2efd13b3bf", route: "/dashboard/vendors/v-overview" },
  { slug: "s05-populated", group: "desktop", reference: "06b7ea039d6347b6a168bdd47ad58f40", route: "/dashboard/vendors/v-populated", handler: { variant: "no-finance-manage" } },
  { slug: "s05-history", group: "desktop", reference: "4eb9a11590d043a2a196a387503257de", route: "/dashboard/vendors/v-history?tab=invoices" },
  { slug: "s05-no-invoices", group: "desktop", reference: "01159baa5a56419d9303e9396d544fb3", route: "/dashboard/vendors/v-noinv?tab=invoices" },
  { slug: "s05-incomplete", group: "desktop", reference: "c3c89fd90e264499a8fbcde240212f8f", route: "/dashboard/vendors/v-incomplete" },
  { slug: "s05-optional", group: "desktop", reference: "ae3e1cab76d54c47b423a52651698401", route: "/dashboard/vendors/v-optional" },
  { slug: "s05-loading", group: "desktop", reference: "8289c15c522048debc6e78ffb49a6702", route: "/dashboard/vendors/v-loading", handler: { hang: ["/statement"] } },
  { slug: "s05-not-found", group: "desktop", reference: "cba80974bbff4e13a138105683c4e57a", route: "/dashboard/vendors/missing" },
  { slug: "s05-denied", group: "desktop", reference: "561d696536a946a694d96295b355b977", route: "/dashboard/vendors/denied" },
  { slug: "s05-failure", group: "desktop", reference: "c332a47c59d5490e9937bd375903f85d", route: "/dashboard/vendors/failure" },
  // 06 Purchase Order Detail (all mutation states are reached through real UI interactions)
  { slug: "s06-populated", group: "desktop", reference: "ce8e25f198e04a6cade993ff308c9744", route: "/dashboard/purchase-orders/po-99412?state=populated" },
  { slug: "s06-overview", group: "desktop", reference: "b4175d4213ef4881a9865b1883161f80", route: "/dashboard/purchase-orders/po-99412?state=overview" },
  { slug: "s06-linked", group: "desktop", reference: "62a97435ebaa419c92564aa336b35a5d", route: "/dashboard/purchase-orders/po-99412?state=linked" },
  { slug: "s06-evidence", group: "desktop", reference: "fbc7d014162e4a389d50913477985291", route: "/dashboard/purchase-orders/po-99412?state=evidence" },
  { slug: "s06-form", group: "desktop", reference: "1c1354448d294962aca99105199fc949", route: "/dashboard/purchase-orders/po-99412?state=form" },
  { slug: "s06-no-receipts", group: "desktop", reference: "593b028a935947feb6e3a600ed622e42", route: "/dashboard/purchase-orders/po-99415" },
  { slug: "s06-success", group: "desktop", reference: "ea844e0561e742dfb48fce517238a325", route: "/dashboard/purchase-orders/po-99412?state=populated", interaction: "receipt-success" },
  { slug: "s06-validation", group: "desktop", reference: "3dda9a5c5c8548e7ae5a0706699ffb30", route: "/dashboard/purchase-orders/po-2025-08492?state=form", interaction: "receipt-validation" },
  { slug: "s06-loading", group: "desktop", reference: "246be93bbbe147f0bc2853ec79740b53", route: "/dashboard/purchase-orders/po-loading", handler: { hang: ["/purchase-orders/po-loading"] } },
  { slug: "s06-submitting", group: "desktop", reference: "6788ca9084bd4e5dadb719deddd1d5bd", route: "/dashboard/purchase-orders/po-2024-8841?state=form", interaction: "receipt-submitting", handler: { goodsReceiptDelayMs: 5000 } },
  { slug: "s06-submit-fail", group: "desktop", reference: "2f57722506314599b3eef7816c4352d8", route: "/dashboard/purchase-orders/po-2024-8841?state=form", interaction: "receipt-failure", handler: { variant: "receipt-fail" } },
  { slug: "s06-not-found", group: "desktop", reference: "8388bf5e32054123bf2ab8152fabe2b7", route: "/dashboard/purchase-orders/missing" },
  { slug: "s06-closed", group: "desktop", reference: "e96bba41627b45f9871053f49b053726", route: "/dashboard/purchase-orders/po-99301" },
  { slug: "s06-denied", group: "desktop", reference: "4470b8f5df0c488c9f11f85662732980", route: "/dashboard/purchase-orders/denied" },
  // Supplier directory + supplier/procurement modals & drawers
  { slug: "suppliers-directory", group: "desktop", reference: "0ecc49c70e394b2fbdeb390c4d749c2c", route: "/dashboard/vendors" },
  { slug: "add-supplier-modal", group: "desktop", reference: "74d7257e0fbe4ba7ba9c6ba6d168d6cf", route: "/dashboard/vendors?state=add-supplier" },
  { slug: "blocked-vendor-drawer", group: "desktop", reference: "fbfbc843d518436785e7935c996003c7", route: "/dashboard/vendors?state=blocked" },
  { slug: "statement-reconciliation", group: "desktop", reference: "354f54732a1f4b77ac48a87f48c4c012", route: "/dashboard/vendors?state=statement&vendor=v-apex" },
  { slug: "apply-credit-modal", group: "desktop", reference: "1648adfc05c84c2b92bcb3e5ad097ae3", route: "/dashboard/vendors/v-apex?state=apply-credit" },
  { slug: "cancel-credit-modal", group: "desktop", reference: "6e14ca96a01749a68e6952d2c7aee22c", route: "/dashboard/vendors/v-apex?state=cancel-credit" },
  { slug: "credit-events-drawer", group: "desktop", reference: "a91e9b4699f2451cb4598e313b423e23", route: "/dashboard/vendors/v-apex?state=credit-events" },
  { slug: "document-requests-drawer", group: "desktop", reference: "25725119c70146b0b81de67a6e37f17d", route: "/dashboard/vendors/v-apex?state=documents" },
  // Purchasing hub + registers + rules
  { slug: "po-receipts-evidence", group: "desktop", reference: "250d52fd4ad94c8d9c43d2bac15daa8d", route: "/dashboard/purchase-orders" },
  { slug: "po-receipts-evidence-v2", group: "desktop", reference: "94ceef3a690d4482bd8fc51134b91eba", route: "/dashboard/purchase-orders" },
  { slug: "grns-register", group: "desktop", reference: "84057dc093be4f9594c8a1adf62f8f66", route: "/dashboard/purchase-orders?view=receipts" },
  { slug: "variance-rules", group: "desktop", reference: "f777a2544d5c45878c7a5356c8f99cfa", route: "/dashboard/purchase-orders?view=variance" },
  { slug: "record-grn-modal", group: "desktop", reference: "5c46468b0fed4a56a0b9659d907bef47", route: "/dashboard/purchase-orders?state=record-modal&po=po-2026-8812" },
  // Mobile
  { slug: "mobile-supplier-overview", group: "mobile", reference: "8d55f5b4f42b4ac88a0ad3ab5bd9469b", route: "/dashboard/vendors/v-mobile" },
  { slug: "mobile-po-receipt-evidence", group: "mobile", reference: "6395ac6ea46842d4b89c6a6934fe545d", route: "/dashboard/purchase-orders/po-mobile-8841" },
];

const discrepancies = {
  "po-receipts-evidence": "Recovered 250d52fd reference has an internal package defect: its HTML contains the 3-card KPI strip and table+inspector, while its rendered image has a large blank band where the KPI strip should appear. Implementation follows the HTML. Genuine layout conflict with alternate 94ceef3a (4 KPI cards + tab bar) submitted for architectural disposition.",
  "po-receipts-evidence-v2": "Alternate same-title Stitch generation 94ceef3a differs structurally from canonical 250d52fd (4 KPI cards, tab bar, procurement register table). Route implements 250d52fd; this capture is comparison evidence only.",
  "grns-register": "No organization-wide goods-receipt listing endpoint exists in the approved backend contract. UI aggregates GET /ap/matching/receipts/{po} for the 10 most recent POs with local 10-row pagination and states the limited scope; request for a global paginated endpoint is a pending dependency.",
  "blocked-vendor-drawer": "Authoritative fbfbc843 HTML and image show an in-flow 460px right-column dossier beside the directory table with no scrim/backdrop; implemented that reference structure (not a fixed modal overlay).",
  "suppliers-directory": "Reference legacy shell uses a 256px dark sidebar; FreePi 1 owns the shared shell and renders its own sidebar/topbar. Owned page-content metrics exclude the shared shell.",
  "apply-credit-modal": "Reference includes an optional audit note field with no field in the approved POST /vendors/credits/{id}/apply contract; omitted rather than silently dropping user input.",
  "cancel-credit-modal": "Reference shows a default reason example in the textarea; implementation leaves the field empty and requires user-entered reason before enabling cancellation.",
  "s06-success": "Success is reached only through an actual intercepted POST /goods-receipts response and authoritative receipt refetch; no URL parameter fabricates success.",
  "s06-submitting": "Submitting state is reached by a real pending POST held open by the fixture; inputs disabled by mutation state.",
  "s06-submit-fail": "Failure state is reached by a real 500 response from POST /goods-receipts; entered values preserved and Retry reuses the same idempotency external_id.",
  "s06-validation": "Validation state is reached by submitting the real form with empty date and zero quantities; no URL parameter preloads errors.",
  "s06-evidence": "Receipt evidence panel integrates live receipt lines and bounded connected-invoice lookup (GET /documents + AP status + exceptions). Receipt attachment/packing-slip preview is not exposed by the goods-receipt API and is labelled unavailable instead of fabricated.",
};

const interactions = {
  "receipt-validation": async (page) => {
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 20000 });
    await page.locator("#receipt-date").fill("");
    const qtyInputs = page.locator('[role="dialog"] input[type="number"]');
    const count = await qtyInputs.count();
    for (let i = 0; i < count; i += 1) await qtyInputs.nth(i).fill("0");
    await page.getByRole("button", { name: "Submit Goods Receipt" }).click();
    await page.getByText(/Please fix 2 validation errors/).waitFor({ timeout: 10000 });
  },
  "receipt-submitting": async (page) => {
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 20000 });
    await page.getByRole("button", { name: "Submit Goods Receipt" }).click();
    await page.getByText(/Recording Receipt/).waitFor({ timeout: 10000 });
    await page.waitForTimeout(350);
  },
  "receipt-failure": async (page) => {
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 20000 });
    await page.getByRole("button", { name: "Submit Goods Receipt" }).click();
    await page.getByText(/Failed to record goods receipt/).waitFor({ timeout: 10000 });
  },
  "receipt-success": async (page) => {
    await page.getByRole("button", { name: "Record Goods Receipt" }).first().click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 20000 });
    await page.getByRole("button", { name: "Submit Goods Receipt" }).click();
    await page.getByText(/Goods receipt GRN-4418 recorded successfully/).waitFor({ timeout: 15000 });
    await page.waitForTimeout(450);
  },
};

export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function findReferenceHtml(screenId) {
  const dir = path.join(RECOVERY, "screens", screenId);
  if (!fs.existsSync(dir)) return null;
  const html = fs.readdirSync(dir).find((name) => name.endsWith(".html"));
  return html ? path.join(dir, html) : null;
}

export function shellFromHtml(htmlPath) {
  if (!htmlPath) return { sidebarCss: 0, headerCss: 0, detected: false };
  const html = fs.readFileSync(htmlPath, "utf8");
  const aside = html.match(/<aside[^>]*class="([^"]*)"/);
  const header = html.match(/<header[^>]*class="([^"]*)"/);
  const asideClass = aside?.[1] || "";
  const headerClass = header?.[1] || "";
  const sidebarCss = /\bw-64\b/.test(asideClass) ? 256 : /\bw-60\b/.test(asideClass) ? 240 : 0;
  const main = html.match(/<main[^>]*class="([^"]*)"/);
  const mainClass = main?.[1] || "";
  const headerCss = /\bh-16\b/.test(headerClass) || /\bpt-16\b/.test(mainClass) ? 64 : 0;
  return { sidebarCss, headerCss, detected: Boolean(aside || header) };
}

export function referenceViewport(ref) {
  const originalW = ref.image.w;
  const originalH = ref.image.h;
  const isMobile = ref.declared.w <= 900 || /^mobile\b/i.test(ref.title);
  const cssWidth = isMobile ? 390 : 1280;
  const referenceScale = originalW / cssWidth;
  const cssHeight = Math.round(originalH / referenceScale);
  const comparisonScale = 2;
  return {
    isMobile,
    cssWidth,
    cssHeight,
    referenceScale: Number(referenceScale.toFixed(4)),
    captureDpr: 2,
    comparisonWidth: Math.round(cssWidth * comparisonScale),
    comparisonHeight: Math.round(cssHeight * comparisonScale),
    declared: ref.declared,
    original: { width: originalW, height: originalH },
  };
}

export function stageDirs() {
  for (const dir of [
    "desktop", "mobile", "stitch-references/desktop", "stitch-references/mobile", "stitch-references/originals",
    "comparisons/desktop", "comparisons/mobile", "verification/desktop", "verification/mobile",
  ]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
}

export async function raw(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export function pixelStats(a, b) {
  const w = a.width;
  const h = a.height;
  let sum = 0;
  let exact = 0;
  let le8 = 0;
  let le16 = 0;
  let le32 = 0;
  let over24 = 0;
  let over64 = 0;
  let unmatched = 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const colDiff = new Float64Array(w);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      let row = 0;
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(a.data[i + c] - b.data[i + c]);
        sum += d;
        row += d;
      }
      const mean = row / 3;
      colDiff[x] += mean;
      if (row === 0) exact += 1;
      if (mean <= 8) le8 += 1;
      if (mean <= 16) le16 += 1;
      if (mean <= 32) le32 += 1;
      if (mean > 24) over24 += 1;
      if (mean > 64) over64 += 1;
      if (mean > 32) {
        unmatched += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const total = w * h;
  const bands = [
    ["header", 0, Math.round(h * 0.12)],
    ["upper", Math.round(h * 0.12), Math.round(h * 0.45)],
    ["lower", Math.round(h * 0.45), h],
  ].map(([name, from, to]) => {
    const rows = Math.max(1, to - from);
    const bandSum = colDiff.reduce((acc, value) => acc + value, 0) / rows;
    return { band: name, mean_absolute_channel_difference: Number((bandSum / w).toFixed(3)) };
  });
  return {
    width: w,
    height: h,
    total_pixels: total,
    mean_absolute_channel_difference: Number((sum / (total * 3)).toFixed(3)),
    mean_absolute_difference_0_1: Number((sum / (total * 3 * 255)).toFixed(6)),
    // Exact RGB identity: every channel identical. Never conflate this with a threshold pass.
    exact_match_px: exact,
    exact_differing_px: total - exact,
    exact_match_percent: Number(((exact / total) * 100).toFixed(2)),
    exact_differing_percent: Number((((total - exact) / total) * 100).toFixed(2)),
    matching_pixel_percent: {
      threshold_8: Number(((le8 / total) * 100).toFixed(2)),
      threshold_16: Number(((le16 / total) * 100).toFixed(2)),
      threshold_32: Number(((le32 / total) * 100).toFixed(2)),
    },
    percent_pixels_over_8: Number((((total - le8) / total) * 100).toFixed(2)),
    percent_pixels_over_16: Number((((total - le16) / total) * 100).toFixed(2)),
    percent_pixels_over_32: Number((((total - le32) / total) * 100).toFixed(2)),
    percent_pixels_over_24: Number(((over24 / total) * 100).toFixed(2)),
    percent_pixels_over_64: Number(((over64 / total) * 100).toFixed(2)),
    unmatched_area_px: unmatched,
    unmatched_area_percent: Number(((unmatched / total) * 100).toFixed(2)),
    unmatched_bbox_px: unmatched ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
    band_means: bands,
  };
}

export async function cropResize(file, box, outFile, targetBox) {
  const meta = await sharp(file).metadata();
  const x = Math.max(0, Math.min(meta.width - 1, Math.round(box.x)));
  const y = Math.max(0, Math.min(meta.height - 1, Math.round(box.y)));
  const width = Math.max(1, Math.min(meta.width - x, Math.round(box.width)));
  const height = Math.max(1, Math.min(meta.height - y, Math.round(box.height)));
  let pipeline = sharp(file).extract({ left: x, top: y, width, height });
  if (targetBox && (width !== targetBox.width || height !== targetBox.height)) {
    pipeline = pipeline.resize(Math.round(targetBox.width), Math.round(targetBox.height), { fit: "fill" });
  }
  await pipeline.png().toFile(outFile);
  return { x, y, width, height };
}

export async function writeVisualArtifacts(a, b, comparisonDir, slug, compW, compH) {
  const overlay = Buffer.alloc(compW * compH * 3);
  const diff = Buffer.alloc(compW * compH * 3);
  for (let i = 0; i < compW * compH * 3; i += 3) {
    for (let c = 0; c < 3; c += 1) {
      const av = a.data[i + c];
      const bv = b.data[i + c];
      overlay[i + c] = Math.round((av + bv) / 2);
      diff[i + c] = Math.min(255, Math.abs(av - bv) * 3);
    }
  }
  await sharp(overlay, { raw: { width: compW, height: compH, channels: 3 } }).png().toFile(path.join(comparisonDir, `${slug}-overlay.png`));
  await sharp(diff, { raw: { width: compW, height: compH, channels: 3 } }).png().toFile(path.join(comparisonDir, `${slug}-pixel-diff.png`));

  // Undistorted side-by-side: both panels are scaled by the same uniform factor.
  const panelW = Math.round(compW / 2);
  const panelH = Math.round(compH / 2);
  const gap = 20;
  const group = path.basename(comparisonDir);
  const refPanel = await sharp(path.join(OUT, "stitch-references", group, `${slug}.png`))
    .resize(panelW, panelH, { fit: "fill" }).png().toBuffer();
  const actPanel = await sharp(path.join(OUT, group, `${slug}.png`))
    .resize(panelW, panelH, { fit: "fill" }).png().toBuffer();
  await sharp({ create: { width: panelW * 2 + gap, height: panelH, channels: 3, background: "#101010" } })
    .composite([
      { input: refPanel, left: 0, top: 0 },
      { input: actPanel, left: panelW + gap, top: 0 },
    ])
    .png()
    .toFile(path.join(comparisonDir, `${slug}-side-by-side.png`));
}

export function nonBlackBBox(img) {
  const w = img.width;
  const h = img.height;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let black = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      const r = img.data[i];
      const g = img.data[i + 1];
      const b = img.data[i + 2];
      if (r < 10 && g < 10 && b < 10) { black += 1; continue; }
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const total = w * h;
  return {
    blackPercent: Number(((black / total) * 100).toFixed(2)),
    bbox: maxX >= minX && maxY >= minY ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
  };
}

export async function compare(job, actualShotPath, ref, fullShotPath = null) {
  const rv = referenceViewport(ref);
  const group = job.group;
  const compW = rv.comparisonWidth;
  const compH = rv.comparisonHeight;
  const refOriginal = path.join(RECOVERY, ref.image.path);
  const refExt = path.extname(refOriginal) || ".png";
  const refOriginalCopy = path.join(OUT, "stitch-references", "originals", `${job.slug}${refExt}`);
  fs.copyFileSync(refOriginal, refOriginalCopy);
  const refNormalized = path.join(OUT, "stitch-references", group, `${job.slug}.png`);
  await sharp(refOriginal).resize(compW, compH, { fit: "fill" }).png().toFile(refNormalized);
  const actualPath = path.join(OUT, group, `${job.slug}.png`);
  const shotMeta = await sharp(actualShotPath).metadata();
  await sharp(actualShotPath).png().toFile(actualPath);

  const a = await raw(refNormalized);
  const b = await raw(actualPath);
  const fullFrame = pixelStats(a, b);
  const comparisonDir = path.join(OUT, "comparisons", group);
  await writeVisualArtifacts(a, b, comparisonDir, job.slug, compW, compH);

  // Owned page-content region excludes the FreePi 1 shared shell.
  const htmlPath = findReferenceHtml(ref.screen_id);
  const shell = shellFromHtml(htmlPath);
  const geometry = {
    reference_original_px: { width: ref.image.w, height: ref.image.h },
    manifest_declared_px: ref.declared,
    reference_aspect_matches_declared: Math.abs((ref.declared.w / ref.declared.h) - (ref.image.w / ref.image.h)) / (ref.image.w / ref.image.h) < 0.005,
    reference_scale: rv.referenceScale,
    comparison_dimensions_px: { width: compW, height: compH },
    reference_shell: shell,
    actual_dom_content_box_css: job.actualDomBox || null,
    actual_dom_content_box_px: job.actualDomBox ? {
      x: Math.round(job.actualDomBox.x * 2), y: Math.round(job.actualDomBox.y * 2),
      width: Math.round(job.actualDomBox.width * 2), height: Math.round(job.actualDomBox.height * 2),
    } : null,
    reference_shell_px: { x: shell.sidebarCss * 2, y: shell.headerCss * 2 },
    content_origin_delta_px: job.actualDomBox ? {
      x: Math.round(job.actualDomBox.x * 2) - shell.sidebarCss * 2,
      y: Math.round(job.actualDomBox.y * 2) - shell.headerCss * 2,
    } : null,
    content_width_delta_px: job.actualDomBox ? Math.round(job.actualDomBox.width * 2) - (compW - shell.sidebarCss * 2) : null,
  };

  let pageContent = null;
  if (!rv.isMobile && shell.sidebarCss > 0 && job.actualDomBox) {
    const refBox = {
      x: shell.sidebarCss * 2,
      y: shell.headerCss * 2,
      width: compW - shell.sidebarCss * 2,
      height: compH - shell.headerCss * 2,
    };
    const actBox = {
      x: Math.round(job.actualDomBox.x * 2),
      y: Math.round(job.actualDomBox.y * 2),
      width: Math.round(job.actualDomBox.width * 2),
      height: Math.max(1, compH - Math.round(job.actualDomBox.y * 2)),
    };
    const refCrop = path.join(comparisonDir, "..", "..", "verification", group, `${job.slug}.ref-content.png`);
    const actCrop = path.join(comparisonDir, "..", "..", "verification", group, `${job.slug}.actual-content.png`);
    const refUsed = await cropResize(refNormalized, refBox, refCrop, refBox);
    const actUsed = await cropResize(actualPath, actBox, actCrop, refBox);
    const ra = await raw(refCrop);
    const rb = await raw(actCrop);
    pageContent = {
      note: "Shared shell excluded. Reference content origin is derived from the recovered HTML shell classes (w-60/w-64 sidebar, h-16 header); actual origin is the rendered .sp-root bounding box. Actual crop is resized to the reference content crop only for comparison, so this metric is diagnostic and not a full-frame proof.",
      reference_content_box_px: refUsed,
      actual_content_box_px: actUsed,
      ...pixelStats(ra, rb),
    };
    fs.unlinkSync(refCrop);
    fs.unlinkSync(actCrop);
  } else if (rv.isMobile && job.actualDomBox && fullShotPath) {
    const validDir = path.join(OUT, "verification", group);
    const refMobileCrop = path.join(validDir, `${job.slug}.ref-mobile-content.png`);
    const actMobileCrop = path.join(validDir, `${job.slug}.act-mobile-content.png`);
    const box = {
      x: Math.round(job.actualDomBox.x * 2),
      y: Math.round(job.actualDomBox.y * 2),
      width: Math.round(job.actualDomBox.width * 2),
      height: Math.round(job.actualDomBox.height * 2),
    };
    const refBox = { x: 0, y: 0, width: compW, height: compH };
    const refUsed = await cropResize(refNormalized, refBox, refMobileCrop, refBox);
    const actUsed = await cropResize(fullShotPath, box, actMobileCrop, refBox);
    const ma = await raw(refMobileCrop);
    const mb = await raw(actMobileCrop);
    pageContent = {
      note: "Mobile page-content metric crops the rendered .sp-root from a full-page capture (excluding the shared mobile topbar owned by FreePi 1) and compares it to the full reference frame after resizing to the reference dimensions. Full-frame metrics above remain unmasked.",
      reference_content_box_px: refUsed,
      actual_content_box_px: actUsed,
      ...pixelStats(ma, mb),
    };
    fs.unlinkSync(refMobileCrop);
    fs.unlinkSync(actMobileCrop);
  } else {
    pageContent = {
      note: "Page-content crop unavailable for this capture; full-frame metrics apply.",
      used_full_frame: true,
    };
  }

  const refNonBlack = nonBlackBBox(a);
  geometry.reference_nonblack_bbox_px = refNonBlack.bbox;
  geometry.reference_black_padding_percent = refNonBlack.blackPercent;
  let validReferenceRegion = null;
  if (refNonBlack.blackPercent > 0.5 && refNonBlack.bbox) {
    const validDir = path.join(comparisonDir, "..", "..", "verification", group);
    const refValidPath = path.join(validDir, `${job.slug}.ref-valid.png`);
    const actValidPath = path.join(validDir, `${job.slug}.act-valid.png`);
    await cropResize(refNormalized, refNonBlack.bbox, refValidPath, null);
    await cropResize(actualPath, refNonBlack.bbox, actValidPath, null);
    const va = await raw(refValidPath);
    const vb = await raw(actValidPath);
    validReferenceRegion = {
      note: "Supplemental diagnostic only. The primary full-frame and page-content metrics above are unmasked. This supplemental metric excludes the recovered reference image's solid-black padding area, which is a capture/asset defect (not rendered app UI).",
      region_px: refNonBlack.bbox,
      ...pixelStats(va, vb),
    };
    fs.unlinkSync(refValidPath);
    fs.unlinkSync(actValidPath);
  }

  const sideBySideMeta = await sharp(path.join(comparisonDir, `${job.slug}-side-by-side.png`)).metadata();
  return {
    metrics: {
      ...fullFrame,
      reference_original_sha256: sha256File(refOriginal),
      normalized_reference_sha256: sha256File(refNormalized),
      actual_screenshot_sha256: sha256File(actualPath),
      actual_screenshot_dimensions_px: { width: shotMeta.width, height: shotMeta.height },
      overlay_sha256: sha256File(path.join(comparisonDir, `${job.slug}-overlay.png`)),
      pixel_difference_sha256: sha256File(path.join(comparisonDir, `${job.slug}-pixel-diff.png`)),
      side_by_side_sha256: sha256File(path.join(comparisonDir, `${job.slug}-side-by-side.png`)),
      side_by_side_dimensions_px: { width: sideBySideMeta.width, height: sideBySideMeta.height },
    },
    page_content_metrics: pageContent,
    valid_reference_region_metrics: validReferenceRegion,
    geometry,
    artifacts: {
      desktop_or_mobile_screenshot: `${group}/${job.slug}.png`,
      stitch_reference_normalized: `stitch-references/${group}/${job.slug}.png`,
      stitch_reference_original: `stitch-references/originals/${job.slug}${refExt}`,
      overlay: `comparisons/${group}/${job.slug}-overlay.png`,
      pixel_difference: `comparisons/${group}/${job.slug}-pixel-diff.png`,
      side_by_side: `comparisons/${group}/${job.slug}-side-by-side.png`,
    },
  };
}

async function main() {
  stageDirs();
  const browser = await chromium.launch();
  const browserVersion = browser.version();
  let sourceCommit = "unknown";
  let sourceDirty = null;
  try {
    sourceCommit = execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    // Harness output under visual-evidence/ is generated by this run; only source changes count.
    sourceDirty = execFileSync("git", ["-C", REPO, "status", "--porcelain"], { encoding: "utf8" })
      .split("\n")
      .some((line) => line.trim() && !line.slice(3).startsWith("visual-evidence/"));
  } catch { /* provenance recorded as unknown */ }
  // ONLY=<comma slugs> caps a re-measure to the frames a change can affect.
  const only = selectedSlugs();
  const selectedJobs = only.length ? jobs.filter((j) => only.includes(j.slug)) : jobs;
  const results = [];
  for (const job of selectedJobs) {
    const ref = BY_ID.get(job.reference);
    if (!ref || !ref.image) { console.error(`Missing reference for ${job.slug}`); continue; }
    const rv = referenceViewport(ref);
    const context = await browser.newContext({
      viewport: { width: rv.cssWidth, height: rv.cssHeight },
      deviceScaleFactor: rv.captureDpr,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
    await page.addInitScript(({ workspace }) => {
      localStorage.setItem("active_workspace_id", workspace);
      localStorage.setItem("invoiai-store", JSON.stringify({
        state: { user: { id: "local-user", email: "owner@northwind.example" }, isAuthenticated: true, activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" } },
        version: 3,
      }));
    }, { workspace: WORKSPACE_ID });
    await page.route("**/api/bff/**", makeHandler(job.handler || {}));
    const waitUntil = job.handler?.hang ? "domcontentloaded" : "networkidle";
    await page.goto(`${BASE}${job.route}`, { waitUntil, timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
    await page.waitForTimeout(job.interaction ? 400 : 1100);
    if (job.interaction && interactions[job.interaction]) {
      await interactions[job.interaction](page);
    }
    const domBox = await page.evaluate(() => {
      const root = document.querySelector(".sp-root");
      if (!root) return null;
      const r = root.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }).catch(() => null);
    job.actualDomBox = domBox;
    const shotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
    let fullShotPath = null;
    if (rv.isMobile) {
      fullShotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture-full.png`);
      await page.screenshot({ path: fullShotPath, fullPage: true, animations: "disabled" });
    }
    const h1 = await page.locator("h1, h2").first().textContent().catch(() => null);
    const htmlPath = findReferenceHtml(ref.screen_id);
    const result = await compare(job, shotPath, ref, fullShotPath);
    fs.unlinkSync(shotPath);
    if (fullShotPath && fs.existsSync(fullShotPath)) fs.unlinkSync(fullShotPath);
    const verification = {
      slug: job.slug,
      group: job.group,
      route: job.route,
      interaction: job.interaction || null,
      stitch_screen_id: job.reference,
      stitch_title: ref.title,
      provenance: {
        candidate_source_commit: sourceCommit,
        candidate_worktree_dirty_at_capture: sourceDirty,
        reference_base_commit: REFERENCE_BASE_COMMIT,
        reference_manifest_path: "docs/product-audit/visual-evidence/stitch-manifest.json",
        recovered_manifest_path: MANIFEST_PATH,
        recovered_manifest_sha256: sha256File(MANIFEST_PATH),
        reference_screen_id: job.reference,
        reference_image_path: path.join("screens", ref.screen_id, path.basename(ref.image.path)),
        reference_html_path: htmlPath ? path.relative(RECOVERY, htmlPath) : null,
        reference_original_sha256: ref.image.sha256 || sha256File(path.join(RECOVERY, ref.image.path)),
        fixture_path: "visual-evidence/freepi2/harness/fixtures.mjs",
        fixture_sha256: sha256File(FIXTURE_PATH),
        fixture_handler: job.handler || {},
        fixture_data_source: "synthetic intercepted /api/bff fixtures; not production data and not authenticated staging E2E",
      },
      capture: {
        viewport_css: `${rv.cssWidth}x${rv.cssHeight}`,
        viewport_px: { width: rv.cssWidth, height: rv.cssHeight },
        device_scale_factor: rv.captureDpr,
        reference_scale_from_original: rv.referenceScale,
        screenshot_full_page: false,
        animations: "disabled",
        wait_until: waitUntil,
        post_load_wait_ms: job.interaction ? 400 : 1100,
        interaction: job.interaction || null,
        first_heading: h1,
        chromium_version: browserVersion,
        playwright_version: PLAYWRIGHT_VERSION,
        captured_at_utc: new Date().toISOString(),
      },
      console_errors: consoleErrors.slice(0, 10),
      discrepancies: [
        "Full-frame metrics include the FreePi 1-owned shared shell, which differs from the Stitch reference shell.",
        ...(discrepancies[job.slug] ? [discrepancies[job.slug]] : []),
        ...(result.geometry.reference_black_padding_percent > 0.5 ? [`Recovered reference image contains ${result.geometry.reference_black_padding_percent}% solid-black padding outside its non-black bbox; primary metrics are unmasked and a supplemental valid-region metric is reported.`] : []),
      ],
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", job.group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mean=${verification.metrics.mean_absolute_channel_difference} match32=${verification.metrics.matching_pixel_percent.threshold_32}% errors=${consoleErrors.length}`);
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "verification", "batch-summary.json"), JSON.stringify(results, null, 2));
  writeMeasurementTables(results);
  console.log(`DONE ${results.length} screenshots`);
}

// ONLY=<comma slugs> caps a re-measure to the frames a change can affect.
function selectedSlugs() {
  return (process.env.ONLY || "").split(",").map((v) => v.trim()).filter(Boolean);
}

export function writeMeasurementTables(results) {
  const only = selectedSlugs();
  const header = "| Screen | Ref ID | Frame px | Exact match px | Exact match % | Exact differing px | MAD (0-255) | Match <=8% | Match <=16% | Match <=32% | Unmatched (non-overlap) >32% | Unmatched >32 px | Content MAD | Content Match <=32% | Geometry delta (x,y,w) px | Discrepancy / note |";
  const divider = "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|";
  const rows = results.map((r) => {
    const m = r.metrics;
    const pc = r.page_content_metrics || {};
    const g = r.geometry;
    const contentMad = pc.used_full_frame || pc.mean_absolute_channel_difference === undefined ? m.mean_absolute_channel_difference : pc.mean_absolute_channel_difference;
    const contentMatch = pc.used_full_frame || !pc.matching_pixel_percent ? m.matching_pixel_percent.threshold_32 : pc.matching_pixel_percent.threshold_32;
    const dx = g.content_origin_delta_px ? `${g.content_origin_delta_px.x},${g.content_origin_delta_px.y},${g.content_width_delta_px}` : "n/a";
    const note = (r.discrepancies || []).slice(1).join(" ") || (r.geometry.reference_aspect_matches_declared ? "Shared shell excluded only." : "Reference original aspect differs from manifest declared dimensions; capture uses undistorted original aspect.");
    return `| ${r.slug} | ${r.stitch_screen_id.slice(0, 8)} | ${m.width}x${m.height} | ${m.exact_match_px} | ${m.exact_match_percent}% | ${m.exact_differing_px} | ${m.mean_absolute_channel_difference} | ${m.matching_pixel_percent.threshold_8}% | ${m.matching_pixel_percent.threshold_16}% | ${m.matching_pixel_percent.threshold_32}% | ${m.unmatched_area_percent}% | ${m.unmatched_area_px} | ${contentMad} | ${contentMatch}% | ${dx} | ${note.replaceAll("|", "\\|")} |`;
  });
  const md = [
    "# FreePi 2 — full-frame and page-content measurements",
    "",
    "`Exact match px` counts pixels whose R, G and B channels are byte-identical between the rendered capture and the reference original; `Exact differing px` is its complement. That is a different statement from `Match <=8/16/32%`, which is threshold similarity, and from `Unmatched >32%`, which is the geometric non-overlap of the measurable mismatch (unmatched area), not an exact-pixel complement. All captures use the real Next.js application with intercepted synthetic `/api/bff` fixtures, Chromium DPR 2, reference-derived CSS viewport, animations disabled, and no full-page stitching. Reference originals are preserved under `stitch-references/originals/`; normalized references preserve the original aspect ratio. Matching pixel = mean absolute RGB channel difference <= threshold (8/16/32 of 255). `Unmatched >32 px` counts pixels exceeding threshold 32. Page-content metrics crop away the FreePi 1 shared shell using the reference HTML shell classes and the rendered `.sp-root` box; desktop captures crop the rendered page area, while mobile captures crop `.sp-root` from a full-page capture (excluding the shared mobile topbar) before resizing to the reference frame. Where a recovered reference image contains solid-black padding, the primary full-frame and page-content metrics remain unmasked and a clearly-labelled supplemental valid-region metric is also reported. Metrics are diagnostic, not an aggregate pass score.",
    "",
    header,
    divider,
    ...rows,
    "",
    "## Supplemental valid-region metrics (reference black-padding artifact only)",
    "",
    "These diagnostics are supplementary to the unmasked metrics above. They exclude the solid-black padding area in the recovered reference image itself (not rendered application UI).",
    "",
    "| Screen | Ref ID | Non-black bbox px | Reference black % | Valid-region MAD | Match <=8% | Match <=16% | Match <=32% | Unmatched >32 px |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|",
    ...results.filter((r) => r.valid_reference_region_metrics).map((r) => {
      const v = r.valid_reference_region_metrics;
      const b = v.region_px;
      return `| ${r.slug} | ${r.stitch_screen_id.slice(0, 8)} | ${b.x},${b.y} ${b.width}x${b.height} | ${r.geometry.reference_black_padding_percent}% | ${v.mean_absolute_channel_difference} | ${v.matching_pixel_percent.threshold_8}% | ${v.matching_pixel_percent.threshold_16}% | ${v.matching_pixel_percent.threshold_32}% | ${v.unmatched_area_px} |`;
    }),
    "",
  ].join("\n");
  // On a partial (ONLY=) re-measure, replace only the captured frames' rows and keep the rest.
  const mdPath = path.join(OUT, "verification", "measurements.md");
  const captured = new Set(results.map((r) => r.slug));
  let mergedMd = md;
  if (only.length && fs.existsSync(mdPath)) {
    const rowSlug = (line) => {
      const m = line.match(/^\|\s*([^|]+?)\s*\|/);
      return m ? m[1] : null;
    };
    const newRows = new Map(md.split("\n").filter((l) => captured.has(rowSlug(l))).map((l) => [rowSlug(l), l]));
    mergedMd = fs.readFileSync(mdPath, "utf8")
      .split("\n")
      .map((line) => {
        const slug = rowSlug(line);
        return slug && captured.has(slug) && newRows.has(slug) ? newRows.get(slug) : line;
      })
      .join("\n");
  }
  fs.writeFileSync(mdPath, mergedMd);
  const jsonPath = path.join(OUT, "verification", "measurements.json");
  const capturedRows = results.map((r) => ({
    slug: r.slug,
    reference: r.stitch_screen_id,
    title: r.stitch_title,
    dimensions: { width: r.metrics.width, height: r.metrics.height, viewport_css: r.capture.viewport_css, dpr: r.capture.device_scale_factor },
    full_frame: {
      mean_absolute_channel_difference: r.metrics.mean_absolute_channel_difference,
      exact_match_px: r.metrics.exact_match_px,
      exact_differing_px: r.metrics.exact_differing_px,
      exact_match_percent: r.metrics.exact_match_percent,
      exact_differing_percent: r.metrics.exact_differing_percent,
      matching_pixel_percent: r.metrics.matching_pixel_percent,
      unmatched_area_percent: r.metrics.unmatched_area_percent,
      unmatched_area_px: r.metrics.unmatched_area_px,
      unmatched_bbox_px: r.metrics.unmatched_bbox_px,
    },
    page_content: r.page_content_metrics,
    valid_reference_region: r.valid_reference_region_metrics,
    geometry: r.geometry,
    provenance: r.provenance,
    discrepancies: r.discrepancies,
  }));
  let mergedRows = capturedRows;
  if (only.length && fs.existsSync(jsonPath)) {
    const previousRows = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const bySlug = new Map(capturedRows.map((row) => [row.slug, row]));
    mergedRows = [
      ...previousRows.map((row) => bySlug.get(row.slug) ?? row),
      ...capturedRows.filter((row) => !previousRows.some((prev) => prev.slug === row.slug)),
    ].sort((a, b) => {
      const order = jobs.findIndex((j) => j.slug === a.slug) - jobs.findIndex((j) => j.slug === b.slug);
      return order || a.slug.localeCompare(b.slug);
    });
  }
  fs.writeFileSync(jsonPath, JSON.stringify(mergedRows, null, 2));
}

// Only run the full batch when this file is executed directly; the Gate 1
// harness imports the same metric implementation so there is exactly one
// definition of "matching pixel", MAD and the 8/16/32 thresholds.
const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (invokedDirectly) main().catch((err) => { console.error(err); process.exit(1); });
