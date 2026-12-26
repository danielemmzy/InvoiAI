#!/usr/bin/env node
/**
 * V3 BATCH 1 — EVIDENCE CAPTURE WITH INTEGRITY GATES
 *
 * Every capture must prove, in the same record:
 *   board code · actual route · expected heading · settled state ·
 *   source SHA · build identity · viewport + DPR · exact reference panel ·
 *   fixture designation (authenticated runtime, synthetic tenant A)
 *
 * A capture is REJECTED (never written as evidence) when the screen is the
 * login form, an MFA step, an error boundary, a loading skeleton, a different
 * route, or a duplicate of an earlier capture. Similarity alone is never
 * acceptance: the reference panel is compared per board and the numbers are
 * reported, not decided by them.
 *
 * Usage: node scripts/v3/capture-batch1.mjs [base] [outDir]
 */
import { chromium } from "/home/developer/invoiai-v3-freepi1/frontend/node_modules/playwright/index.mjs";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loginSynthetic } from "/home/developer/invoiai-v3-handoff/runtime-auth/login.mjs";

const BASE = process.argv[2] ?? "http://localhost:3141";
const OUT = process.argv[3] ?? "/home/developer/invoiai-v3-handoff/exports/batch1-freepi1-evidence";
const SCREENS = path.join(OUT, "screens");
const COMPARE = path.join(OUT, "comparisons");
const REFDESK = "/home/developer/invoiai-v3-freepi1/frontend/.scratch/refboards";
const REFMOB = "/tmp/ref-mobile";

fs.mkdirSync(SCREENS, { recursive: true });
fs.mkdirSync(COMPARE, { recursive: true });

const FRONTEND = "/home/developer/invoiai-v3-freepi1/frontend";
const BUILD_ID = fs.readFileSync(path.join(FRONTEND, ".next/BUILD_ID"), "utf8").trim();
const SOURCE_SHA = execSync("git rev-parse HEAD", { cwd: "/home/developer/invoiai-v3-freepi1" }).toString().trim();
const DIRTY = execSync("git status --porcelain", { cwd: "/home/developer/invoiai-v3-freepi1" }).toString().trim().length > 0;
const AUTHORITY_SHA = "1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7";
const FIXTURE = "authenticated runtime · synthetic tenant A (login + real TOTP)";

/** Board code → route → the heading the approved board prints. */
const FRAMES = [
  { board: "HOME-01", route: "/dashboard", heading: "Finance overview" },
  { board: "AP-01", route: "/dashboard/work-queue", heading: "Work Queue · Invoices" },
  { board: "AP-02", route: "/dashboard/work-queue?view=exceptions", heading: "Work Queue · Exceptions" },
  { board: "AP-03", route: "/dashboard/approvals", heading: "Work Queue · Approvals" },
  { board: "SET-04", route: "/dashboard/settings/organization", heading: "Company details" },
  { board: "SET-05", route: "/dashboard/settings/organization-access", heading: "Team and access" },
];

const REJECT_HEADINGS = [/welcome back/i, /verify it/i, /authenticator/i, /sign in/i, /session expired/i, /error/i];

const browser = await chromium.launch();
const browserVersion = browser.version();
const manifest = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  buildId: BUILD_ID,
  sourceSha: SOURCE_SHA,
  implementationTreeDirty: DIRTY,
  browser: browserVersion,
  authority: { file: "InvoiAI_V3_Premium_Screen_Review.pdf", sha256: AUTHORITY_SHA, pages: 51 },
  fixture: FIXTURE,
  desktop: [],
  mobile: [],
  rejected: [],
};

/** Wait until no skeleton is on screen (bounded), so a slow read is not photographed mid-load. */
async function waitForSettled(page, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const count = await page.locator(".sk-skeleton, [aria-busy='true']").count().catch(() => 0);
    // Settings screens carry their own loading block (sr-only role=status).
    const loadingStatus = await page.locator("[role='status']", { hasText: /loading/i }).count().catch(() => 0);
    if (count === 0 && loadingStatus === 0) return;
    await page.waitForTimeout(250);
  }
}

/** A settled screen: heading matches, route matches, no skeleton is on screen. */
async function inspect(page, frame, route) {
  const h1 = (await page.locator("h1").first().textContent().catch(() => ""))?.trim() ?? "";
  const url = page.url();
  const skeleton = await page.locator(".sk-skeleton, [aria-busy='true']").count();
  const isLogin = /\/(login|mfa|signup|verify-email|reset-password)/.test(url);
  const rejects = [];
  if (isLogin) rejects.push("login-or-mfa-screen");
  if (!url.startsWith(`${BASE}${route}`)) rejects.push(`wrong-route:${url}`);
  if (h1 !== frame.heading) rejects.push(`heading:${JSON.stringify(h1)}`);
  if (REJECT_HEADINGS.some((re) => re.test(h1))) rejects.push("reject-heading");
  if (skeleton > 0) rejects.push("not-settled:skeleton-visible");
  return { h1, url, skeleton, ok: rejects.length === 0, rejects };
}

async function capture(viewport, dpr, kind) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: dpr,
    locale: "en-GB",
    timezoneId: "Europe/London",
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await loginSynthetic(page, { tenant: "A", base: BASE });

  for (const frame of FRAMES) {
    let state = { ok: false, rejects: ["not-attempted"], h1: "", url: "" };
    const errorsBefore = pageErrors.length;
    for (let attempt = 0; attempt < 3 && !state.ok; attempt += 1) {
      await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(800);
      await waitForSettled(page);
      state = await inspect(page, frame, frame.route);
      if (!state.ok) {
        // Re-establish the session and try once more; a rejected capture is
        // never written, so a transient MFA grace expiry cannot slip in.
        // Clearing the cookie first makes the /login page render the form
        // instead of bouncing an authenticated context to the dashboard.
        await context.clearCookies().catch(() => {});
        await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }).catch(() => {});
        await page.waitForTimeout(500);
        await loginSynthetic(page, { tenant: "A", base: BASE }).catch(() => {});
      }
    }

    const slug = frame.board.toLowerCase();
    const file = path.join(SCREENS, `batch1-${kind}${viewport.width}-${slug}.png`);
    if (!state.ok) {
      manifest.rejected.push({ ...frame, viewport: `${viewport.width}x${viewport.height}`, dpr, rejects: state.rejects, heading: state.h1, url: state.url });
      console.log(`REJECT ${kind} ${frame.board}: ${state.rejects.join(", ")}`);
      continue;
    }
    await page.screenshot({
      path: file,
      ...(kind === "desktop" ? { clip: { x: 0, y: 0, width: 1440, height: 900 } } : {}),
    });
    // Measured shell geometry: the rail right edge, header bottom, content
    // gutters and horizontal overflow, read back from the live DOM.
    const geometry = await page.evaluate(() => {
      const rail = document.querySelector("aside, nav[aria-label='Primary'], .sk-rail, .v3-rail");
      const header = document.querySelector("header, .sk-header, .v3-header");
      const canvas = document.querySelector(".sk-canvas, .v3-page");
      const cs = canvas ? getComputedStyle(canvas) : null;
      return {
        railRight: rail ? Math.round(rail.getBoundingClientRect().right) : null,
        headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : null,
        contentPadLeft: cs ? parseInt(cs.paddingLeft, 10) : null,
        contentPadRight: cs ? parseInt(cs.paddingRight, 10) : null,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    const record = {
      board: frame.board,
      route: frame.route,
      heading: frame.heading,
      capturedHeading: state.h1,
      headingMatches: state.h1 === frame.heading,
      routeCorrect: state.url.startsWith(`${BASE}${frame.route}`),
      url: state.url,
      viewport: `${viewport.width}x${viewport.height}`,
      dpr,
      geometry,
      pageErrors: pageErrors.slice(errorsBefore),
      buildId: BUILD_ID,
      sourceSha: SOURCE_SHA,
      authoritySha: AUTHORITY_SHA,
      fixture: FIXTURE,
      settled: state.skeleton === 0,
      screenshot: file,
    };
    (kind === "desktop" ? manifest.desktop : manifest.mobile).push(record);
    console.log(`OK ${kind} ${frame.board} -> ${path.basename(file)} h1="${state.h1}"`);
  }
  await context.close();
}

await capture({ width: 1440, height: 900 }, 1, "desktop");
await capture({ width: 390, height: 844 }, 1, "mobile");

/* ── 320px overflow proof (no horizontal scroll on the narrowest phone) ── */
manifest.overflow320 = [];
{
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 },
    deviceScaleFactor: 1,
    locale: "en-GB",
    timezoneId: "Europe/London",
  });
  const page = await context.newPage();
  await loginSynthetic(page, { tenant: "A", base: BASE });
  for (const frame of FRAMES) {
    let overflow = null;
    for (let attempt = 0; attempt < 3 && overflow === null; attempt += 1) {
      await page.goto(`${BASE}${frame.route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(800);
      await waitForSettled(page);
      const state = await inspect(page, frame, frame.route);
      if (!state.ok) {
        await context.clearCookies().catch(() => {});
        await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }).catch(() => {});
        await page.waitForTimeout(500);
        await loginSynthetic(page, { tenant: "A", base: BASE }).catch(() => {});
        continue;
      }
      const m = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }));
      overflow = m.sw - m.iw;
      manifest.overflow320.push({
        board: frame.board,
        route: frame.route,
        viewport: "320x640",
        scrollWidth: m.sw,
        innerWidth: m.iw,
        overflow,
        heading: state.h1,
      });
    }
    if (overflow === null) {
      manifest.rejected.push({ board: frame.board, kind: "320", reason: "not captured at 320px" });
      console.log(`320 ${frame.board} NOT CAPTURED`);
    } else {
      if (overflow > 1) manifest.rejected.push({ board: frame.board, kind: "320", reason: `horizontal overflow ${overflow}px` });
      console.log(`320 ${frame.board} overflow=${overflow}`);
    }
  }
  await context.close();
}

/* ── exact comparison against the board's OWN approved panel ──────────── */
{
  const context = await browser.newContext();
  const page = await context.newPage();

  const compare = async (liveFile, refFile, outDiff) => {
    return page.evaluate(
      async ([live, ref]) => {
        const load = (src) =>
          new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = src;
          });
        const [a, b] = await Promise.all([load(live), load(ref)]);
        const W = a.naturalWidth, H = a.naturalHeight;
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
          out.data[i + 1] = 0;
          out.data[i + 2] = isExact ? 0 : 24;
          out.data[i + 3] = 255;
        }
        dctx.putImageData(out, 0, 0);
        return {
          width: W,
          height: H,
          exactShare: +(exact / (W * H)).toFixed(4),
          contentShare: +(contentPixels / (W * H)).toFixed(4),
          contentExactShare: +(contentExact / Math.max(1, contentPixels)).toFixed(4),
          normalizedRgb: +(1 - sumAbs / Math.max(1, contentPixels) / 255).toFixed(4),
          diffUrl: diff.toDataURL("image/png"),
        };
      },
      [
        `data:image/png;base64,${fs.readFileSync(liveFile).toString("base64")}`,
        `data:image/png;base64,${fs.readFileSync(refFile).toString("base64")}`,
      ],
    );
  };

  const b64 = (f) => `data:image/png;base64,${fs.readFileSync(f).toString("base64")}`;

  const sideBySide = async (liveFile, refFile, outFile) => {
    await page.setContent(
      `<body style="margin:0;background:#0b1220;display:flex;gap:12px">
         <img src="${b64(refFile)}" style="display:block"/>
         <img src="${b64(liveFile)}" style="display:block"/>
       </body>`,
    );
    await page.waitForTimeout(200);
    await page.screenshot({ path: outFile, fullPage: true });
  };

  try {
    for (const rec of manifest.desktop) {
      const refFile = path.join(REFDESK, `${rec.board}.png`);
      if (!fs.existsSync(refFile)) {
        manifest.rejected.push({ board: rec.board, reason: "desktop reference crop missing" });
        continue;
      }
      const stats = await compare(rec.screenshot, refFile);
      const diffFile = path.join(COMPARE, `diff-desktop-${rec.board}.png`);
      fs.writeFileSync(diffFile, Buffer.from(stats.diffUrl.split(",")[1], "base64"));
      const sbs = path.join(COMPARE, `side-by-side-desktop-${rec.board}.png`);
      await sideBySide(rec.screenshot, refFile, sbs);
      rec.comparison = {
        referencePanel: refFile,
        referencePanelKind: "approved desktop board crop (1440×900)",
        exactPixelShare: stats.exactShare,
        contentPixelShare: stats.contentShare,
        contentExactShare: stats.contentExactShare,
        normalizedRgbSimilarity: stats.normalizedRgb,
        diffImage: diffFile,
        sideBySide: sbs,
      };
    }

    for (const rec of manifest.mobile) {
      // 390 panel rendered from the same page raster as the desktop board, so
      // the mobile proof always compares against its own board's panel.
      const refFile = path.join(REFMOB, `${rec.board}-mobile.png`);
      if (!fs.existsSync(refFile)) {
        // No approved mobile proof panel exists for this board — a note, not a
        // rejected capture (the mobile screenshot itself is still written).
        manifest.notes = manifest.notes ?? [];
        manifest.notes.push({ board: rec.board, kind: "mobile", note: "no approved mobile proof panel for this board" });
        rec.comparison = null;
        continue;
      }
      const stats = await compare(rec.screenshot, refFile);
      const diffFile = path.join(COMPARE, `diff-mobile-${rec.board}.png`);
      fs.writeFileSync(diffFile, Buffer.from(stats.diffUrl.split(",")[1], "base64"));
      const sbs = path.join(COMPARE, `side-by-side-mobile-${rec.board}.png`);
      await sideBySide(rec.screenshot, refFile, sbs);
      rec.comparison = {
        referencePanel: refFile,
        referencePanelKind: "approved 390px mobile proof panel",
        exactPixelShare: stats.exactShare,
        contentPixelShare: stats.contentShare,
        contentExactShare: stats.contentExactShare,
        normalizedRgbSimilarity: stats.normalizedRgb,
        diffImage: diffFile,
        sideBySide: sbs,
      };
    }
  } catch (error) {
    manifest.rejected.push({ reason: `comparison error: ${String(error).slice(0, 200)}` });
  }
  await context.close();
}

/* ── duplicate gate: two boards may never share one screenshot ─────────── */
{
  const seen = new Map();
  for (const rec of [...manifest.desktop, ...manifest.mobile]) {
    const hash = fs.statSync(rec.screenshot).size + ":" + rec.board;
    const key = fs.readFileSync(rec.screenshot).subarray(0, 4096).toString("base64");
    if (seen.has(key) && seen.get(key) !== rec.board) {
      manifest.rejected.push({ board: rec.board, reason: `duplicate capture of ${seen.get(key)}` });
      rec.duplicateOf = seen.get(key);
    } else {
      seen.set(key, rec.board);
    }
    void hash;
  }
}

fs.writeFileSync(path.join(OUT, "batch1-capture-report.json"), JSON.stringify(manifest, null, 2));
await browser.close();

console.log(`\ndesktop ${manifest.desktop.length} · mobile ${manifest.mobile.length} · rejected ${manifest.rejected.length}`);
for (const r of [...manifest.desktop, ...manifest.mobile]) {
  if (r.comparison) {
    console.log(
      `${r.board}\t${r.viewport}\texact=${r.comparison.exactPixelShare}\tcontentExact=${r.comparison.contentExactShare}\trgb=${r.comparison.normalizedRgbSimilarity}`,
    );
  }
}
if (manifest.rejected.length) console.log("rejected:", JSON.stringify(manifest.rejected));
process.exitCode = manifest.rejected.length ? 1 : 0;
