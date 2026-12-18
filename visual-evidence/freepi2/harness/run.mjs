/**
 * FreePi 2 supplier/procurement visual evidence harness.
 * Captures the real Next.js app with synthetic BFF fixtures at the reference's exact CSS viewport
 * (declared pixels / 2) and DPR 2, then writes Stitch reference, actual screenshot, 50/50 overlay,
 * amplified pixel-difference image, side-by-side comparison, and verification.json.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler } from "./fixtures.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");
const sharp = require("sharp");

const RECOVERY = "/home/developer/stitch-recovery";
const BASE = "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2";
const MANIFEST = JSON.parse(fs.readFileSync(path.join(RECOVERY, "manifest.json"), "utf8"));
const BY_ID = new Map(MANIFEST.screens.map((s) => [s.screen_id, s]));
const WORKSPACE_ID = "local-workspace-visual";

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
  // 06 Purchase Order Detail
  { slug: "s06-populated", group: "desktop", reference: "ce8e25f198e04a6cade993ff308c9744", route: "/dashboard/purchase-orders/po-99412?state=populated" },
  { slug: "s06-overview", group: "desktop", reference: "b4175d4213ef4881a9865b1883161f80", route: "/dashboard/purchase-orders/po-99412?state=overview" },
  { slug: "s06-linked", group: "desktop", reference: "62a97435ebaa419c92564aa336b35a5d", route: "/dashboard/purchase-orders/po-99412?state=linked" },
  { slug: "s06-evidence", group: "desktop", reference: "fbc7d014162e4a389d50913477985291", route: "/dashboard/purchase-orders/po-99412?state=evidence" },
  { slug: "s06-form", group: "desktop", reference: "1c1354448d294962aca99105199fc949", route: "/dashboard/purchase-orders/po-99412?state=form" },
  { slug: "s06-no-receipts", group: "desktop", reference: "593b028a935947feb6e3a600ed622e42", route: "/dashboard/purchase-orders/po-99415?state=no-receipts" },
  { slug: "s06-success", group: "desktop", reference: "ea844e0561e742dfb48fce517238a325", route: "/dashboard/purchase-orders/po-99412?state=success" },
  { slug: "s06-validation", group: "desktop", reference: "3dda9a5c5c8548e7ae5a0706699ffb30", route: "/dashboard/purchase-orders/po-2025-08492?state=validation" },
  { slug: "s06-loading", group: "desktop", reference: "246be93bbbe147f0bc2853ec79740b53", route: "/dashboard/purchase-orders/po-loading?state=loading" },
  { slug: "s06-submitting", group: "desktop", reference: "6788ca9084bd4e5dadb719deddd1d5bd", route: "/dashboard/purchase-orders/po-2024-8841?state=submitting" },
  { slug: "s06-submit-fail", group: "desktop", reference: "2f57722506314599b3eef7816c4352d8", route: "/dashboard/purchase-orders/po-2024-8841?state=failure" },
  { slug: "s06-not-found", group: "desktop", reference: "8388bf5e32054123bf2ab8152fabe2b7", route: "/dashboard/purchase-orders/missing?state=not-found" },
  { slug: "s06-closed", group: "desktop", reference: "e96bba41627b45f9871053f49b053726", route: "/dashboard/purchase-orders/po-99301?state=closed" },
  { slug: "s06-denied", group: "desktop", reference: "4470b8f5df0c488c9f11f85662732980", route: "/dashboard/purchase-orders/denied?state=denied" },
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
  { slug: "record-grn-modal", group: "desktop", reference: "5c46468b0fed4a56a0b9659d907bef47", route: "/dashboard/purchase-orders?state=record-modal&po=po-99412" },
  // Mobile
  { slug: "mobile-supplier-overview", group: "mobile", reference: "8d55f5b4f42b4ac88a0ad3ab5bd9469b", route: "/dashboard/vendors/v-mobile" },
  { slug: "mobile-po-receipt-evidence", group: "mobile", reference: "6395ac6ea46842d4b89c6a6934fe545d", route: "/dashboard/purchase-orders/po-99412" },
];

for (const dir of ["desktop", "mobile", "stitch-references/desktop", "stitch-references/mobile", "comparisons/desktop", "comparisons/mobile", "verification/desktop", "verification/mobile"]) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
}

async function raw(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function compare(job, actualPath, referencePath, ref) {
  const w = ref.declared.w;
  const h = ref.declared.h;
  const group = job.group;
  const refCopy = path.join(OUT, "stitch-references", group, `${job.slug}.png`);
  const actual = path.join(OUT, group, `${job.slug}.png`);
  fs.copyFileSync(actualPath, actual);

  // Keep original reference and a normalized-size copy for exact comparison.
  const refRawPath = referencePath;
  const refImage = await sharp(refRawPath).resize(w, h, { fit: "fill" }).png().toBuffer();
  fs.writeFileSync(refCopy, refImage);

  const actualBuffer = await sharp(actual).resize(w, h, { fit: "fill" }).png().toBuffer();
  fs.writeFileSync(actual, actualBuffer);

  const a = await raw(refCopy);
  const b = await raw(actual);

  const overlay = Buffer.alloc(w * h * 3);
  const diff = Buffer.alloc(w * h * 3);
  let sum = 0;
  let over24 = 0;
  let over64 = 0;
  const colDiff = new Float64Array(w);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      let row = 0;
      for (let c = 0; c < 3; c += 1) {
        const av = a.data[i + c];
        const bv = b.data[i + c];
        const d = Math.abs(av - bv);
        sum += d;
        row += d;
        overlay[i + c] = Math.round((av + bv) / 2);
        diff[i + c] = Math.min(255, d * 3);
      }
      const mean = row / 3;
      if (mean > 24) over24 += 1;
      if (mean > 64) over64 += 1;
      colDiff[x] += mean;
    }
  }
  const total = w * h;
  const comparisonsDir = path.join(OUT, "comparisons", group);
  await sharp(overlay, { raw: { width: w, height: h, channels: 3 } }).png().toFile(path.join(comparisonsDir, `${job.slug}-overlay.png`));
  await sharp(diff, { raw: { width: w, height: h, channels: 3 } }).png().toFile(path.join(comparisonsDir, `${job.slug}-pixel-diff.png`));

  const half = Math.round(w / 2);
  const gap = 24;
  await sharp({ create: { width: w + gap, height: h, channels: 3, background: "#101010" } })
    .composite([
      { input: await sharp(refCopy).resize(half, h, { fit: "fill" }).png().toBuffer(), left: 0, top: 0 },
      { input: await sharp(actual).resize(half, h, { fit: "fill" }).png().toBuffer(), left: half + gap, top: 0 },
    ])
    .png()
    .toFile(path.join(comparisonsDir, `${job.slug}-side-by-side.png`));

  const bands = [
    ["header", 0, Math.round(h * 0.12)],
    ["upper", Math.round(h * 0.12), Math.round(h * 0.45)],
    ["lower", Math.round(h * 0.45), h],
  ].map(([name, from, to]) => {
    const rows = to - from;
    const bandSum = colDiff.reduce((acc, value) => acc + value, 0) / (rows || 1);
    return { band: name, meanColumnDiff: Number((bandSum / w).toFixed(3)) };
  });

  return {
    metrics: {
      mean_absolute_channel_difference: Number((sum / (total * 3)).toFixed(3)),
      percent_pixels_over_24: Number(((over24 / total) * 100).toFixed(2)),
      percent_pixels_over_64: Number(((over64 / total) * 100).toFixed(2)),
      band_means: bands,
    },
    artifacts: {
      desktop_or_mobile_screenshot: `${group}/${job.slug}.png`,
      stitch_reference: `stitch-references/${group}/${job.slug}.png`,
      overlay: `comparisons/${group}/${job.slug}-overlay.png`,
      pixel_difference: `comparisons/${group}/${job.slug}-pixel-diff.png`,
      side_by_side: `comparisons/${group}/${job.slug}-side-by-side.png`,
    },
  };
}

async function main() {
  const browser = await chromium.launch();
  const results = [];
  for (const job of jobs) {
    const ref = BY_ID.get(job.reference);
    if (!ref || !ref.image) { console.error(`Missing reference for ${job.slug}`); continue; }
    const width = Math.round(ref.declared.w / 2);
    const height = Math.round(ref.declared.h / 2);
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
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
    await page.waitForTimeout(1200);
    const shotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath });
    const h1 = await page.locator("h1, h2").first().textContent().catch(() => null);
    const refImagePath = path.join(RECOVERY, ref.image.path);
    const result = await compare(job, shotPath, refImagePath, ref);
    fs.unlinkSync(shotPath);
    const verification = {
      slug: job.slug,
      group: job.group,
      route: job.route,
      stitch_screen_id: job.reference,
      stitch_title: ref.title,
      declared_dimensions: ref.declared,
      capture: { viewport_css: `${width}x${height}`, device_scale_factor: 2, data_source: "synthetic fixtures (intercepted /api/bff), unauthenticated backend", first_heading: h1 },
      console_errors: consoleErrors.slice(0, 10),
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", job.group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mean=${verification.metrics.mean_absolute_channel_difference} >24=${verification.metrics.percent_pixels_over_24}% errors=${consoleErrors.length}`);
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "verification", "batch-summary.json"), JSON.stringify(results, null, 2));
  console.log(`DONE ${results.length} screenshots`);
}

main().catch((err) => { console.error(err); process.exit(1); });
