/**
 * Batch 1 — Work Queue capture harness (production build, synthetic fixtures).
 *
 * Captures the six principal frames plus the supported interaction states and
 * writes a machine-readable manifest next to the images. Every capture records
 * the route, UI state, viewport, DPR, browser, locale, timezone, theme and the
 * exact pixel dimensions, so a reviewer can reproduce it.
 *
 * Usage: node tests/visual/capture-batch1.mjs [baseUrl]
 */
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import path from "node:path";
import { seedBatch1 } from "./batch1-fixtures.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3167";
const OUT = path.resolve(process.cwd(), "..", "docs/product-audit/visual-evidence/batch-1");

const DESKTOP = { width: 1140, height: 720 };
const MOBILE = { width: 390, height: 844 };

/** Kevin's artboard geometry: 1140×720 desktop, 390 mobile, DPR 2 artwork. */
const FRAMES = [
  { slug: "wq-invoices-desktop", route: "/dashboard/work-queue?view=invoices", state: "default", viewport: DESKTOP, scale: 2, pdf: "Consistent Customer Desktop p2" },
  { slug: "wq-exceptions-desktop", route: "/dashboard/work-queue?view=exceptions", state: "default", viewport: DESKTOP, scale: 2, pdf: "Consistent Customer Desktop p3" },
  { slug: "wq-approvals-desktop", route: "/dashboard/work-queue?view=approvals", state: "default", viewport: DESKTOP, scale: 2, pdf: "Consistent Customer Desktop p4" },
  { slug: "wq-invoices-mobile", route: "/dashboard/work-queue?view=invoices", state: "default", viewport: MOBILE, scale: 2, pdf: "Consistent Customer Desktop p2 (MOBILE / UNCHANGED)" },
  { slug: "wq-exceptions-mobile", route: "/dashboard/work-queue?view=exceptions", state: "default", viewport: MOBILE, scale: 2, pdf: "Consistent Customer Desktop p3 (MOBILE / UNCHANGED)" },
  { slug: "wq-approvals-mobile", route: "/dashboard/work-queue?view=approvals", state: "default", viewport: MOBILE, scale: 2, pdf: "Consistent Customer Desktop p4 (MOBILE / UNCHANGED)" },
];

const STATES = [
  { slug: "wq-invoices-desktop-loading", route: "/dashboard/work-queue?view=invoices", state: "loading", viewport: DESKTOP, scale: 2 },
  { slug: "wq-invoices-desktop-empty", route: "/dashboard/work-queue?view=invoices", state: "empty", viewport: DESKTOP, scale: 2 },
  { slug: "wq-invoices-desktop-error", route: "/dashboard/work-queue?view=invoices", state: "error", viewport: DESKTOP, scale: 2 },
  { slug: "wq-invoices-desktop-denied", route: "/dashboard/work-queue?view=invoices", state: "denied", viewport: DESKTOP, scale: 2 },
  { slug: "wq-exceptions-desktop-empty", route: "/dashboard/work-queue?view=exceptions", state: "empty", viewport: DESKTOP, scale: 2 },
  { slug: "wq-approvals-desktop-empty", route: "/dashboard/work-queue?view=approvals", state: "empty", viewport: DESKTOP, scale: 2 },
  { slug: "wq-invoices-mobile-empty", route: "/dashboard/work-queue?view=invoices", state: "empty", viewport: MOBILE, scale: 2 },
  { slug: "wq-invoices-mobile-error", route: "/dashboard/work-queue?view=invoices", state: "error", viewport: MOBILE, scale: 2 },
];

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function candidateSha() {
  try {
    return execSync("git rev-parse HEAD", { cwd: process.cwd() }).toString().trim();
  } catch {
    return "unknown";
  }
}

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const version = browser.version();
const declarations = [];

for (const frame of [...FRAMES, ...STATES]) {
  const context = await browser.newContext({
    viewport: frame.viewport,
    deviceScaleFactor: frame.scale,
    locale: "en-GB",
    timezoneId: "Europe/London",
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await seedBatch1(page, { state: frame.state });

  await page.goto(BASE + frame.route, { waitUntil: "load" });
  if (frame.state === "loading") {
    await page.waitForTimeout(1500);
  } else {
    await page.waitForTimeout(2500);
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);

  const file = path.join(OUT, `${frame.slug}.png`);
  const buffer = await page.screenshot({ path: file, fullPage: false });
  // Desktop frames are taller than the 720px artboard once the work list is
  // included, so the same frame is also written full-page for review.
  let full = null;
  if (frame.viewport === DESKTOP) {
    full = await page.screenshot({ path: path.join(OUT, `${frame.slug}-full.png`), fullPage: true });
  }
  const fontsLoaded = await page.evaluate(() => ({
    dm: document.fonts.check('12px "DM Sans"'),
    manrope: document.fonts.check("12px Manrope"),
    ibmPlex: document.fonts.check('12px "IBM Plex Sans"'),
    material: document.fonts.check('20px "Material Symbols Outlined"'),
  }));
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );

  declarations.push({
    slug: frame.slug,
    file: `${frame.slug}.png`,
    sha256: sha256(buffer),
    route: frame.route,
    uiState: frame.state,
    candidateSha: candidateSha(),
    fixture: "tests/visual/batch1-fixtures.mjs",
    viewport: `${frame.viewport.width}x${frame.viewport.height}`,
    dpr: frame.scale,
    imagePixels: `${frame.viewport.width * frame.scale}x${frame.viewport.height * frame.scale}`,
    browser: `Chromium ${version} (Playwright)`,
    os: "Linux",
    locale: "en-GB",
    timezone: "Europe/London",
    theme: "light",
    reducedMotion: "reduce",
    fontsLoaded,
    horizontalOverflowPx: overflow,
    designReference: frame.pdf ?? null,
    nativePixelReference: "BLOCKED — no owner-approved native PNG for this frame",
    fullPageFile: full ? `${frame.slug}-full.png` : null,
    fullPageSha256: full ? sha256(full) : null,
    fullPagePixels: full ? `${full.readUInt32BE(16)}x${full.readUInt32BE(20)}` : null,
  });

  await context.close();
  console.log("captured", frame.slug);
}

await writeFile(path.join(OUT, "capture-manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, frames: declarations }, null, 2));
await browser.close();
console.log(`wrote ${declarations.length} captures to ${OUT}`);
