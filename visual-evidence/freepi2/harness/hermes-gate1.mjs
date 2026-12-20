/**
 * Hermes Gate 1 native-pixel evidence.
 *
 * Captures the two approved Gate 1 frames with the real Next.js application:
 *   82e5c4c9cfa4488390118514a8332000 — Invoice Upload & Intake Hub (desktop)
 *   032358c241c843fd8ba4058c57725655 — Mobile Document Intelligence — Capture Review
 *
 * It imports the metric implementation from run.mjs, so "matching pixel", MAD,
 * the 8/16/32 thresholds and the unmatched-pixel accounting have exactly one
 * definition across every FreePi 2 evidence package.
 *
 * Fixtures are intercepted at the network boundary (/api/bff/**) by Playwright.
 * Nothing here is reachable from production code.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { compare, stageDirs, sha256File } from "./run.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");

const BASE = process.env.CAPTURE_BASE || "http://127.0.0.1:3100"; // production build used for published evidence
const OUT = "/tmp/freepi2/visual-evidence/freepi2";
const WORKSPACE = { id: "gate1-synthetic", name: "Northwind Trading Ltd", type: "business", role: "owner" };
const USER = { user_id: "synthetic-owner", id: "synthetic-owner", email: "ap@northwind.example", plan: "business", is_verified: true, onboarding_complete: true };
const PLAYWRIGHT_VERSION = JSON.parse(fs.readFileSync("/home/developer/invoiai-frontend-launch/frontend/node_modules/@playwright/test/package.json", "utf8")).version;

/* Reference-equivalent fixture data.
   The two queue rows reproduce the file name, size, page count, channel,
   timestamp, uploader, supplier, invoice number, status and amount that the
   approved reference frame shows. They are synthetic, not imported data. */
const now = new Date();
const todayAt = (hours, minutes) => {
  const value = new Date(now);
  value.setHours(hours, minutes, 0, 0);
  return value.toISOString();
};

const queueRows = [
  {
    id: "doc-9482",
    file_name: "continental_cloud_q4_inv9482.pdf",
    file_type: "pdf",
    industry: "general",
    document_type: "invoice",
    status: "ready",
    pipeline_stage: "review",
    validation_warnings: [],
    created_at: todayAt(10, 42),
    vendor_name: "Continental Cloud AG",
    document_number: "INV-EU-9482",
    currency: "EUR",
    total_amount: "18250.00",
    capture_status: "complete",
    human_review_status: "pending",
    file_size_bytes: 1887436,
    page_count: 3,
    source_channel: "Web Direct",
    uploader_name: "Sarah Jenkins",
  },
  {
    id: "doc-88910",
    file_name: "zeiss_optical_sensors_batch_01.pdf",
    file_type: "pdf",
    industry: "general",
    document_type: "invoice",
    status: "processing",
    pipeline_stage: "extract",
    validation_warnings: [],
    created_at: todayAt(10, 39),
    vendor_name: "Zeiss Optronics",
    document_number: "ZE-88910",
    currency: "EUR",
    total_amount: "4260.00",
    capture_status: "processing",
    capture_progress: 74,
    human_review_status: "pending",
    file_size_bytes: 4404019,
    page_count: 1,
    source_channel: "Email Ingestion",
    uploader_name: "Inbound Gateway",
  },
  {
    id: "doc-00312",
    file_name: "nordic_logistics_bol_invoice.pdf",
    file_type: "pdf",
    industry: "general",
    document_type: "invoice",
    status: "pending",
    pipeline_stage: "queued",
    validation_warnings: [],
    created_at: todayAt(10, 35),
    vendor_name: "Nordic Freight Solutions",
    document_number: null,
    currency: "EUR",
    total_amount: null,
    capture_status: "pending",
    human_review_status: "pending",
    file_size_bytes: 910336,
    page_count: 2,
    source_channel: "Web Direct",
    uploader_name: "Sarah Jenkins",
  },
  {
    id: "doc-20981",
    file_name: "datacenter_rack_cooling_now.pdf",
    file_type: "pdf",
    industry: "general",
    document_type: "invoice",
    status: "duplicate",
    pipeline_stage: "validation",
    validation_warnings: ["duplicate_document_hash"],
    created_at: todayAt(10, 34),
    vendor_name: "CoolTech Infra",
    document_number: "CT-2099-081",
    currency: "EUR",
    total_amount: "42000.00",
    capture_status: "complete",
    is_duplicate: true,
    duplicate_hash: "INV-2026-081",
    human_review_status: "pending",
    file_size_bytes: 22020096,
    page_count: 1,
    source_channel: "Email Ingestion",
    uploader_name: "Inbound Gateway",
  },
  {
    id: "doc-14223",
    file_name: "meridian_consulting_retainer.pdf",
    file_type: "pdf",
    industry: "general",
    document_type: "invoice",
    status: "ready",
    pipeline_stage: "review",
    validation_warnings: [],
    created_at: todayAt(9, 50),
    vendor_name: "Meridian Advisory",
    document_number: "MRA-44223",
    currency: "USD",
    total_amount: "12500.00",
    capture_status: "complete",
    human_review_status: "pending",
    file_size_bytes: 655360,
    page_count: 1,
    source_channel: "Web Direct",
    uploader_name: "Sarah Jenkins",
  },
];

const captureFields = {
  vendor_name: "Acme Corp",
  document_number: "INV-1048",
  document_date: "2026-04-30",
  due_date: "2026-05-30",
  currency: "USD",
  subtotal: "11500.00",
  tax_amount: "1000.00",
  total_amount: "12500.00",
};

const captureFixture = {
  document: {
    id: "doc-1048",
    ...captureFields,
    document_type: "invoice",
    file_name: "Acme_INV_1048.pdf",
    status: "ready",
    capture_status: "complete",
    human_review_status: "pending",
    intelligence_status: "not_requested",
    created_at: "2026-04-30T12:00:00Z",
  },
  structured_data: { sections: { document: captureFields }, raw_totals: captureFields, extraction_confidence: "high" },
  ocr: { confidence_score: "0.986", page_count: 1, key_value_pairs: captureFields },
  line_items: [
    { id: "line-1", description: "Enterprise Cloud Infrastructure (Q2)", quantity: "1", unit_price: "6500.00", amount: "6500.00" },
    { id: "line-2", description: "API Gateway & Throughput Tier", quantity: "1", unit_price: "3500.00", amount: "3500.00" },
    { id: "line-3", description: "Dedicated SLA Support Retainer", quantity: "1", unit_price: "1500.00", amount: "1500.00" },
  ],
  source_document: null,
  analysis: null,
  vendor: null,
  ready: true,
  actions: ["run_ap", "run_ai_analysis"],
};

const plans = [
  { id: "free", name: "Free", max_batch_upload: 1 },
  { id: "business", name: "Business", max_batch_upload: 10 },
];

function handlerFor(kind) {
  return async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api\/bff/, "");
    let body = [];
    let status = 200;
    if (pathname === "/workspaces") body = [WORKSPACE];
    else if (pathname === "/workspaces/active") body = WORKSPACE;
    else if (pathname === "/auth/me") body = USER;
    else if (pathname === "/billing/plans") body = plans;
    else if (pathname === "/ap/email-address") body = { email_address: "northwind-ap@inbox.invoiai.app", is_active: true };
    else if (pathname === "/integrations") body = [];
    else if (pathname === "/documents" && request.method() === "GET") body = kind === "hub" ? queueRows : [];
    else if (pathname === "/documents/doc-1048/intelligence") body = captureFixture;
    else if (pathname === "/documents/doc-1048") body = captureFixture.document;
    else if (/^\/ap\/[^/]+\/status$/.test(pathname)) body = { document_id: "doc-1048", ap_status: "not_started" };
    else if (pathname.startsWith("/ap/")) body = {};
    const headers = pathname === "/documents" ? { "x-total-count": String(kind === "hub" ? queueRows.length : 0) } : {};
    await route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
  };
}

const jobs = [
  {
    slug: "hermes-intake-hub",
    group: "desktop",
    route: "/dashboard/upload",
    reference: "82e5c4c9cfa4488390118514a8332000",
    kind: "hub",
    contentSelectors: [".hi-hub", ".sp-root"],
  },
  {
    slug: "hermes-capture-review",
    group: "mobile",
    route: "/dashboard/document/doc-1048",
    reference: "032358c241c843fd8ba4058c57725655",
    kind: "capture",
    contentSelectors: [".hc-mobile-capture", ".hc-workbench", ".sp-root"],
  },
];

async function main() {
  stageDirs();
  const browser = await chromium.launch();
  const browserVersion = browser.version();
  let candidateCommit = "unknown";
  let dirty = null;
  try {
    candidateCommit = execFileSync("git", ["-C", "/tmp/freepi2", "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    // Dirty means the measured source is mid-edit. The harness writes its own
    // outputs under visual-evidence/, so that directory is excluded.
    dirty = execFileSync("git", ["-C", "/tmp/freepi2", "status", "--porcelain", "--", ".", ":(exclude)visual-evidence/"], { encoding: "utf8" }).trim().length > 0;
  } catch { /* provenance stays unknown */ }
  const results = [];
  for (const job of jobs) {
    const ref = { screen_id: job.reference };
    const manifest = JSON.parse(fs.readFileSync("/home/developer/stitch-recovery/manifest.json", "utf8"));
    const entry = manifest.screens.find((screen) => screen.screen_id === job.reference);
    Object.assign(ref, entry);
    const cssWidth = entry.declared.w <= 900 ? 390 : 1280;
    const scale = entry.image.w / cssWidth;
    const cssHeight = Math.round(entry.image.h / scale);
    const context = await browser.newContext({
      viewport: { width: cssWidth, height: cssHeight },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-US",
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    await context.addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: BASE }]);
    await page.addInitScript(({ workspace, user }) => {
      localStorage.setItem("active_workspace_id", workspace.id);
      localStorage.setItem("invoiai-store", JSON.stringify({
        state: { isAuthenticated: true, user, activeWorkspace: workspace },
        version: 3,
      }));
    }, { workspace: WORKSPACE, user: USER });
    await page.route("**/api/bff/**", handlerFor(job.kind));
    await page.goto(`${BASE}${job.route}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(1200);
    job.actualDomBox = await page.evaluate((selectors) => {
      for (const selector of selectors) {
        const node = document.querySelector(selector);
        if (node) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, selector };
        }
      }
      return null;
    }, job.contentSelectors).catch(() => null);
    const shotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
    let fullShotPath = null;
    if (group(job) === "mobile") {
      fullShotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture-full.png`);
      await page.screenshot({ path: fullShotPath, fullPage: true, animations: "disabled" });
    }
    const heading = await page.locator("h1").first().textContent().catch(() => null);
    const result = await compare(job, shotPath, ref, fullShotPath);
    fs.unlinkSync(shotPath);
    if (fullShotPath && fs.existsSync(fullShotPath)) fs.unlinkSync(fullShotPath);
    const verification = {
      slug: job.slug,
      group: job.group,
      route: job.route,
      stitch_screen_id: job.reference,
      stitch_title: entry.title,
      model_status: "PENDING_INDEPENDENT_REVIEW",
      provenance: {
        candidate_source_commit: candidateCommit,
        candidate_worktree_dirty_at_capture: dirty,
        dirty_check_scope: "git status excluding visual-evidence/ harness output",
        reference_manifest_path: "/home/developer/stitch-recovery/manifest.json",
        recovered_manifest_sha256: sha256File("/home/developer/stitch-recovery/manifest.json"),
        reference_image_path: entry.image.path,
        reference_original_sha256: entry.image.sha256,
        fixture_path: "visual-evidence/freepi2/harness/hermes-gate1.mjs",
        fixture_sha256: sha256File(new URL(import.meta.url).pathname),
        fixture_data_source: "synthetic intercepted /api/bff responses; not authenticated staging E2E",
      },
      capture: {
        viewport_css: `${cssWidth}x${cssHeight}`,
        device_scale_factor: 2,
        reference_scale_from_original: Number(scale.toFixed(4)),
        locale: "en-US",
        timezone: "UTC",
        reduced_motion: "reduce",
        fonts_ready: true,
        animations: "disabled",
        post_load_wait_ms: 1200,
        first_heading: heading,
        content_selector_used: job.actualDomBox?.selector || null,
        chromium_version: browserVersion,
        playwright_version: PLAYWRIGHT_VERSION,
        captured_at_utc: new Date().toISOString(),
      },
      console_errors: consoleErrors.slice(0, 10),
      discrepancies: [
        "Full-frame metrics include the FreePi 1-owned shared shell, which differs from the reference shell; owned page-content metrics are reported separately.",
      ],
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", job.group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mad=${result.metrics.mean_absolute_channel_difference} match32=${result.metrics.matching_pixel_percent.threshold_32}% content_mad=${result.page_content_metrics?.mean_absolute_channel_difference ?? "n/a"} errors=${consoleErrors.length}`);
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "verification", "hermes-gate1.json"), JSON.stringify(results, null, 2));
  console.log(`DONE ${results.length} captures`);
}

function group(job) { return job.group; }

main().catch((error) => { console.error(error); process.exit(1); });
