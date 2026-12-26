#!/usr/bin/env node
/**
 * Batch 1 capture + exact-pixel comparison.
 *
 * Captures the Batch 1 foundation routes from the production build, reads the
 * heading and URL back (so an MFA screen or an error boundary can never be
 * photographed as a board), measures the shell geometry, and compares each
 * capture to its approved reference board at the 1440x900 reference viewport.
 *
 * Similarity is measured two ways, both reported:
 *   - exact-pixel share: pixels with identical RGB
 *   - normalized RGB similarity: 1 - mean|dRGB|/255 over CONTENT pixels only
 *     (near-white background excluded, so a shared background cannot inflate it)
 *
 * Usage: node scripts/v3/capture-batch1.mjs [base=http://localhost:3141]
 */
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";
import fs from "node:fs";
import path from "node:path";
import { loginSynthetic } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

const BASE = process.argv[2] ?? "http://localhost:3141";
const OUT = "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";
const SCREENS = path.join(OUT, "screens");
const COMPARE = path.join(OUT, "comparisons");
const REFDIR = "/home/developer/invoiai-v3-freepi1/frontend/.scratch/refboards";

fs.mkdirSync(SCREENS, { recursive: true });
fs.mkdirSync(COMPARE, { recursive: true });

/** Batch 1 foundation routes, each paired with the approved board it proves. */
const FRAMES = [
  { slug: "overview", route: "/dashboard", board: "HOME-01", heading: "Finance overview" },
  { slug: "work-queue", route: "/dashboard/work-queue", board: "AP-01", heading: "Work Queue · Invoices" },
  { slug: "approvals", route: "/dashboard/approvals", board: "AP-03", heading: "Work Queue · Approvals" },
  { slug: "suppliers", route: "/dashboard/vendors", board: "PR-01", heading: "Supplier directory" },
  { slug: "purchase-orders", route: "/dashboard/purchase-orders", board: "PR-06", heading: "Purchase order hub" },
  { slug: "recon-overview", route: "/dashboard/ap/reconciliation", board: "SRI-01", heading: "Supplier reconciliation overview" },
  { slug: "recon-cases", route: "/dashboard/ap/reconciliation/cases", board: "SRI-01Q", heading: "All reconciliation cases" },
  { slug: "settings-company", route: "/dashboard/settings/organization", board: "SET-04", heading: "Company details" },
  { slug: "settings-access", route: "/dashboard/settings/organization-access", board: "SET-05", heading: "Team and access" },
  { slug: "design", route: "/dashboard/design", board: null, heading: "Component reference" },
];

const MOBILE_ROUTES = [
  { slug: "overview", route: "/dashboard" },
  { slug: "work-queue", route: "/dashboard/work-queue" },
  { slug: "settings-access", route: "/dashboard/settings/organization-access" },
  { slug: "design", route: "/dashboard/design" },
];

const browser = await chromium.launch();
const version = browser.version();

async function authenticate(context) {
  const page = await context.newPage();
  await loginSynthetic(page, { tenant: "A", base: BASE });
  await page.close();
}

const buildId = fs.readFileSync("/home/developer/invoiai-v3-freepi1/frontend/.next/BUILD_ID", "utf8").trim();
let sourceSha = "unknown";
try {
  sourceSha = (await import("node:child_process")).execSync("git rev-parse HEAD", { cwd: "/home/developer/invoiai-v3-freepi1/frontend" }).toString().trim();
} catch {}
const results = { capturedAt: new Date().toISOString(), base: BASE, browser: version, buildId, sourceSha, desktop: [], mobile: [], errors: [] };

// ── desktop, 1440x900 DPR 1 ───────────────────────────────────
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London" });
  await authenticate(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  for (const frame of FRAMES) {
    const before = pageErrors.length;
    await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1800);
    const h1 = (await page.locator("h1").first().textContent().catch(() => ""))?.trim() ?? "";
    const url = page.url();
    const geometry = await page.evaluate(() => {
      const rail = document.querySelector("aside, nav[aria-label='Primary'], .sk-rail, .v3-rail");
      const header = document.querySelector("header, .sk-header, .v3-header");
      const canvas = document.querySelector(".sk-canvas, .v3-page");
      const r = (el) => (el ? Math.round(el.getBoundingClientRect().width * 100) / 100 : null);
      const h = (el) => (el ? Math.round(el.getBoundingClientRect().height * 100) / 100 : null);
      const cs = canvas ? getComputedStyle(canvas) : null;
      return {
        railWidth: r(rail) ?? (rail ? Math.round(rail.getBoundingClientRect().right) : null),
        railRight: rail ? Math.round(rail.getBoundingClientRect().right) : null,
        headerHeight: h(header) ?? (header ? Math.round(header.getBoundingClientRect().bottom) : null),
        headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : null,
        contentPadLeft: cs ? parseInt(cs.paddingLeft, 10) : null,
        contentPadRight: cs ? parseInt(cs.paddingRight, 10) : null,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    const file = path.join(SCREENS, `batch1-desktop-${frame.slug}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 1440, height: 900 } });
    results.desktop.push({
      ...frame,
      capturedHeading: h1,
      headingMatches: h1 === frame.heading,
      url,
      routeCorrect: url.endsWith(frame.route),
      geometry,
      screenshot: file,
      pageErrors: pageErrors.slice(before),
    });
  }
  await context.close();
}

// ── mobile ────────────────────────────────────────────────────
for (const vp of [{ w: 390, h: 844, name: "390" }, { w: 320, h: 640, name: "320" }]) {
  const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
  await authenticate(context);
  const page = await context.newPage();
  for (const frame of MOBILE_ROUTES) {
    await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const file = path.join(SCREENS, `batch1-mobile${vp.name}-${frame.slug}.png`);
    await page.screenshot({ path: file, fullPage: false });
    results.mobile.push({ ...frame, viewport: `${vp.w}x${vp.h}`, overflow, screenshot: file });
  }
  await context.close();
}

// ── exact-pixel comparison against the approved reference board ──
{
  const context = await browser.newContext();
  const page = await context.newPage();
  const compare = async (liveFile, refFile, outDiff) => {
    return page.evaluate(
      async ([live, ref, diffOut]) => {
        const load = (src) =>
          new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = src;
          });
        const [a, b] = await Promise.all([load(live), load(ref)]);
        const W = 1440, H = 900;
        const draw = (img) => {
          const c = document.createElement("canvas");
          c.width = W; c.height = H;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, W, H);
          return ctx.getImageData(0, 0, W, H);
        };
        const A = draw(a), B = draw(b);
        let exact = 0, contentPixels = 0, contentExact = 0, sumAbs = 0;
        const diff = document.createElement("canvas");
        diff.width = W; diff.height = H;
        const dctx = diff.getContext("2d");
        const out = dctx.createImageData(W, H);
        const nearWhite = (r, g, bl) => r > 235 && g > 235 && bl > 235;
        for (let i = 0; i < A.data.length; i += 4) {
          const da = Math.abs(A.data[i] - B.data[i]);
          const db = Math.abs(A.data[i + 1] - B.data[i + 1]);
          const dc = Math.abs(A.data[i + 2] - B.data[i + 2]);
          const isExact = da === 0 && db === 0 && dc === 0;
          if (isExact) exact++;
          const blankA = nearWhite(A.data[i], A.data[i + 1], A.data[i + 2]);
          const blankB = nearWhite(B.data[i], B.data[i + 1], B.data[i + 2]);
          if (!blankA || !blankB) {
            contentPixels++;
            if (isExact) contentExact++;
            sumAbs += (da + db + dc) / 3;
          }
          const m = (da + db + dc) / 3;
          out.data[i] = Math.min(255, m * 3);
          out.data[i + 1] = isExact ? 0 : 0;
          out.data[i + 2] = isExact ? 0 : 24;
          out.data[i + 3] = 255;
        }
        dctx.putImageData(out, 0, 0);
        const diffUrl = diff.toDataURL("image/png");
        return {
          exactShare: +(exact / (W * H)).toFixed(4),
          contentShare: +(contentPixels / (W * H)).toFixed(4),
          contentExactShare: +(contentExact / Math.max(1, contentPixels)).toFixed(4),
          normalizedRgb: +(1 - sumAbs / Math.max(1, contentPixels) / 255).toFixed(4),
          diffUrl,
        };
      },
      [
        `data:image/png;base64,${fs.readFileSync(liveFile).toString("base64")}`,
        `data:image/png;base64,${fs.readFileSync(refFile).toString("base64")}`,
        outDiff,
      ],
    );
  };

  for (const r of results.desktop) {
    if (!r.board) continue;
    const refFile = path.join(REFDIR, `${r.board}.png`);
    if (!fs.existsSync(refFile)) {
      results.errors.push({ board: r.board, error: "reference crop missing" });
      continue;
    }
    const stats = await compare(r.screenshot, refFile, null);
    const diffFile = path.join(COMPARE, `diff-${r.board}.png`);
    fs.writeFileSync(diffFile, Buffer.from(stats.diffUrl.split(",")[1], "base64"));
    r.comparison = {
      referenceBoard: r.board,
      referenceFile: refFile,
      exactPixelShare: stats.exactShare,
      contentPixelShare: stats.contentShare,
      contentExactShare: stats.contentExactShare,
      normalizedRgbSimilarity: stats.normalizedRgb,
      diffImage: diffFile,
    };
  }
  await context.close();
}

fs.writeFileSync(path.join(OUT, "batch1-capture-report.json"), JSON.stringify(results, null, 2));
await browser.close();

console.log("desktop frames:", results.desktop.length, "mobile frames:", results.mobile.length);
for (const r of results.desktop) {
  console.log(
    `${r.board ?? "—"}\t${r.route}\th1="${r.capturedHeading}"${r.headingMatches ? "" : "  ← HEADING MISMATCH"}` +
      `\trail=${r.geometry.railRight}\theader=${r.geometry.headerBottom}\tpad=${r.geometry.contentPadLeft}/${r.geometry.contentPadRight}` +
      `\toverflow=${r.geometry.overflow}` +
      (r.comparison ? `\texact=${r.comparison.exactPixelShare}\tcontentExact=${r.comparison.contentExactShare}\trgb=${r.comparison.normalizedRgbSimilarity}` : ""),
  );
}
console.log("mobile overflow:", results.mobile.map((m) => `${m.viewport}${m.route}=${m.overflow}`).join(" "));
if (results.errors.length) console.log("errors:", JSON.stringify(results.errors));
