/**
 * Batch 3 — the full customer-evidence frame set for the successor, bound to the build that
 * served it.
 *
 * The Batch 2/3 frames were captured into paths the repository ignores (`desktop/`, `mobile/`),
 * so a reviewer could read a manifest that pointed at files nobody could fetch, and the manifest
 * did not say which build answered. This script captures the same states again into a **tracked**
 * folder and records, for every frame:
 *
 *   implementation SHA · worktree clean state · on-disk production BUILD_ID · the BUILD_ID that
 *   the served HTML actually carries · route · fixture module SHA-256 · viewport · device pixel
 *   ratio · locale · timezone · reduced motion · browser version · OS · Node version · capture
 *   script SHA-256 · PNG SHA-256 · bytes · the state assertion that proves the frame is the state
 *   it claims.
 *
 * Before the first frame the script *proves* the server is serving this tree's build: it fetches a
 * route with the session cookie and the static manifest for the on-disk BUILD_ID. A 404 or a page
 * without the id aborts the run — evidence bound to the wrong build is worse than no evidence.
 *
 * Usage: node visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs <port> [outputDir]
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";
import { DIALOGS, MOBILE, DESKTOP, PO_STATES, REBOUND, ROUTES, STATES } from "./capture-batch3-jobs.mjs";

// The evidence set is captured from whichever worktree holds it, so the repo root is
// resolved from this file rather than a fixed worktree path.
const REPO = path.resolve(import.meta.dirname, "../../..");
const require = createRequire(path.join(REPO, "frontend/"));
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3131";
const outDir = process.argv[3] || path.join(import.meta.dirname, "evidence");
const framesDir = path.join(outDir, "frames");
const BASE = `http://127.0.0.1:${port}`;

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const fileSha = (file) => sha256(fs.readFileSync(file));

const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: REPO }).toString().trim();
// Tracked changes only: the evidence folder itself is the one untracked path at capture time.
const IMPL_DIRTY = execSync("git status --porcelain --untracked-files=no", { cwd: REPO }).toString().trim().length > 0;
const UNTRACKED_AT_CAPTURE = execSync("git status --porcelain", { cwd: REPO }).toString().split("\n").filter((l) => l.startsWith("??")).map((l) => l.slice(3));
const ON_DISK_BUILD_ID = fs.readFileSync(path.join(REPO, "frontend/.next/BUILD_ID"), "utf8").trim();
const FIXTURES_SHA = fileSha(path.join(REPO, "visual-evidence/freepi2/harness/fixtures.mjs"));
const SCRIPT_SHA = fileSha(new URL(import.meta.url).pathname);

/* ── served-build binding ─────────────────────────────────────────────────────────────────── */

const manifestProbe = await fetch(`${BASE}/_next/static/${ON_DISK_BUILD_ID}/_buildManifest.js`);
if (manifestProbe.status !== 200) {
  console.error(`FATAL: ${BASE} does not serve the on-disk build ${ON_DISK_BUILD_ID} (static probe ${manifestProbe.status}).`);
  process.exit(1);
}
const pageProbe = await fetch(`${BASE}/dashboard/vendors`, {
  headers: { Cookie: "invoiai_bff_session=local-only" },
});
const pageProbeHtml = await pageProbe.text();
if (!pageProbeHtml.includes(ON_DISK_BUILD_ID)) {
  console.error(`FATAL: the HTML that ${BASE}/dashboard/vendors served does not carry ${ON_DISK_BUILD_ID}.`);
  process.exit(1);
}
console.log(`build bound: on-disk BUILD_ID ${ON_DISK_BUILD_ID} is served and present in the rendered HTML`);

fs.mkdirSync(framesDir, { recursive: true });

const NO_MOTION = "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}";

async function signIn(context) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  return context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "owner@northwind.example" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });
}

const records = [];
let browserVersion = null;

async function shoot({ slug, group, viewport, route, fixture, referenceIds, overrides, handler = {}, open, expect, reject, probe, minHeight, scope, scrollTo, detail, detailCheck, waitUntil = "networkidle" }) {
  const browser = await chromium.launch();
  browserVersion = `Chromium ${browser.version()}`;
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  });
  await signIn(context);
  const page = await context.newPage();
  const fallback = makeHandler(handler);
  await page.route("**/api/bff/**", async (route_) => {
    const target = new URL(route_.request().url()).pathname;
    const override = (overrides ?? []).find((item) => target.includes(item.path) && route_.request().method() === "GET");
    if (override) {
      return route_.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(override.body) });
    }
    return fallback(route_);
  });
  const file = `frames/${group}-${slug}.png`;
  const record = {
    slug: `${group}-${slug}`,
    group,
    route,
    fixture,
    reference_ids: referenceIds ?? [],
    viewport: `${viewport.width}x${viewport.height}`,
    device_pixel_ratio: 2,
    locale: "en-US",
    timezone: "UTC",
    reduced_motion: "reduce",
    file,
    state_confirmed: null,
    normal_state_leaked: null,
    canonical_shell: false,
    legacy_shell: false,
    rail_px: null,
    header_px: null,
    h1: null,
    overflow_px: null,
  };
  try {
    await page.goto(`${BASE}${route}`, { waitUntil, timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: NO_MOTION }).catch(() => {});
    await page.waitForTimeout(900);
    if (minHeight) {
      await page.setViewportSize({ width: viewport.width, height: minHeight });
      await page.waitForTimeout(300);
    }
    if (open) {
      await open(page).catch(() => {});
      await page.waitForTimeout(700);
    }
    // A state is decided asynchronously (a 5xx retry, a readback): poll for the claimed state
    // instead of photographing whichever transient the clock happened to land on.
    if (expect) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        // `page.evaluate`, not `locator.innerText()`: the actionability wait made the read
        // block until a hanging request resolved, so the "loading" frame photographed the
        // failure state instead.
        const ms = await page.evaluate((sel) => document.querySelector(sel)?.innerText ?? "", scope ?? "body").catch(() => "");
        if (expect.test(ms)) break;
        await page.waitForTimeout(350);
      }
    }
    await page.waitForTimeout(500);
    const body = await page.evaluate((sel) => document.querySelector(sel)?.innerText ?? "", scope ?? "body").catch(() => "");
    if (expect) record.state_confirmed = expect.test(body);
    if (reject) record.normal_state_leaked = reject.test(body);
    if (detail) record.detail = await detail(page).catch((error) => ({ error: String(error).slice(0, 200) }));
    if (detailCheck) {
      const extra = Boolean(detailCheck(record.detail));
      record.detail_check = extra;
      record.state_confirmed = record.state_confirmed === null ? extra : record.state_confirmed && extra;
    }
    if (scrollTo) {
      const target = page.locator(scrollTo).first();
      record.scrolled_to = await target.isVisible().catch(() => false);
      if (record.scrolled_to) await target.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => {});
      await page.waitForTimeout(350);
    }
    record.canonical_shell = (await page.locator('aside[aria-label="Primary navigation"]').count()) > 0;
    record.legacy_shell = (await page.locator("aside.sidebar, .dash-sidebar").count()) > 0;
    record.rail_px = await page.evaluate(() => {
      const el = document.querySelector('aside[aria-label="Primary navigation"]');
      return el ? Math.round(el.getBoundingClientRect().width) : null;
    }).catch(() => null);
    record.header_px = await page.evaluate(() => {
      const el = document.querySelector("header.sk-topbar");
      return el ? Math.round(el.getBoundingClientRect().height) : null;
    }).catch(() => null);
    record.h1 = await page.evaluate(() => document.querySelector("h1")?.textContent?.trim() ?? null).catch(() => null);
    record.overflow_px = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (probe) {
      const subject = page.locator(probe).first();
      record.open = await subject.isVisible().catch(() => false);
      if (record.open) await subject.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    const target = path.join(outDir, file);
    await page.screenshot({ path: target, animations: "disabled" });
    const bytes = fs.readFileSync(target);
    record.sha256 = sha256(bytes);
    record.bytes = bytes.length;
  } catch (error) {
    record.error = String(error?.message || error).slice(0, 300);
  } finally {
    await browser.close();
  }
  records.push(record);
  const ok = record.state_confirmed !== false && record.normal_state_leaked !== true && record.overflow_px === 0;
  console.log(`${ok ? "OK  " : "MISS"} ${record.slug} overflow=${record.overflow_px}px sha256=${(record.sha256 || "").slice(0, 12)}…${record.error ? ` ERROR ${record.error}` : ""}`);
  return record;
}

/* ── run ─────────────────────────────────────────────────────────────────────────────────── */

const fixtureModuleSha = fileSha(path.join(REPO, "visual-evidence/freepi2/batch3/capture-batch3-jobs.mjs"));

for (const job of ROUTES) {
  for (const [group, viewport] of [["desktop", DESKTOP], ["mobile", MOBILE]]) {
    await shoot({ slug: job.slug, group, viewport, route: job.route, fixture: "harness default", referenceIds: job.refs, handler: {} });
  }
}

for (const job of STATES) {
  const groups = job.both ? [["desktop", DESKTOP], ["mobile", MOBILE]] : [["desktop", DESKTOP]];
  for (const [group, viewport] of groups) {
    await shoot({
      slug: job.slug,
      group,
      viewport,
      route: job.route,
      fixture: job.fixture ?? `handler ${JSON.stringify(job.handler ?? {})}`,
      handler: job.handler ?? {},
      open: job.open,
      expect: job.expect,
      reject: job.reject,
      scrollTo: job.scrollTo,
      detail: job.detail,
      detailCheck: job.detailCheck,
      waitUntil: job.waitUntil,
    });
  }
}

for (const job of PO_STATES) {
  await shoot({
    slug: job.slug,
    group: "desktop",
    viewport: DESKTOP,
    route: job.route,
    fixture: job.fixture,
    handler: job.handler ?? {},
    open: job.open,
    expect: job.expect,
    reject: job.reject,
    scrollTo: job.scrollTo,
    detail: job.detail,
    waitUntil: job.waitUntil,
  });
}

for (const job of DIALOGS) {
  for (const [group, viewport] of [["desktop", DESKTOP], ["mobile", MOBILE]]) {
    await shoot({
      slug: job.slug,
      group,
      viewport,
      route: job.route,
      fixture: "harness default",
      handler: {},
      open: job.open,
      probe: job.probe,
      expect: job.marker,
    });
  }
}

for (const job of REBOUND) {
  const groups = job.both ? [["desktop", DESKTOP], ["mobile", MOBILE]] : [["desktop", DESKTOP]];
  for (const [group, viewport] of groups) {
    await shoot({
      slug: job.slug,
      group,
      viewport,
      route: job.route,
      fixture: job.fixture,
      overrides: job.overrides,
      expect: job.expect,
      reject: job.reject,
      scope: job.scope,
      probe: job.scope,
      scrollTo: job.scrollTo,
      detail: job.detail,
    });
  }
}

const failed = records.filter((f) => f.state_confirmed === false || f.normal_state_leaked === true || f.overflow_px !== 0 || f.error);
const manifest = {
  schema: "freepi2-batch3-evidence/1",
  captured_at: new Date().toISOString(),
  implementation_sha: IMPL_SHA,
  worktree_dirty_at_capture: IMPL_DIRTY,
  untracked_at_capture: UNTRACKED_AT_CAPTURE,
  production_build_id: ON_DISK_BUILD_ID,
  served_build_id_verified: true,
  served_build_probe: `GET /dashboard/vendors HTML contains ${ON_DISK_BUILD_ID}; /_next/static/${ON_DISK_BUILD_ID}/_buildManifest.js → 200`,
  fixture_module_sha256: FIXTURES_SHA,
  jobs_module_sha256: fixtureModuleSha,
  capture_script: "visual-evidence/freepi2/batch3/capture-batch3-evidence.mjs",
  capture_script_sha256: SCRIPT_SHA,
  capture_environment: {
    node_version: process.version,
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    browser: browserVersion,
    locale: "en-US",
    timezone: "UTC",
    reduced_motion: "reduce",
    device_pixel_ratio: 2,
    server: BASE,
  },
  frame_count: records.length,
  failed_count: failed.length,
  frames: records,
};
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`\n${records.length - failed.length}/${records.length} frames confirmed; manifest bound to ${IMPL_SHA.slice(0, 12)} / build ${ON_DISK_BUILD_ID}`);
if (failed.length) {
  for (const f of failed) console.log(`  FAILED ${f.slug}: confirmed=${f.state_confirmed} leaked=${f.normal_state_leaked} overflow=${f.overflow_px} ${f.error ?? ""}`);
  process.exitCode = 1;
}

