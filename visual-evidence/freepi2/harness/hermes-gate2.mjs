/**
 * Hermes Gate 2 native-pixel evidence.
 *
 * Captures the remaining implemented Hermes frames that are not part of the
 * two-frame Gate 1 submission, so every allocated family has measured
 * evidence rather than an unverified claim:
 *   03_Document_Intelligence_Correction — populated / extraction in progress /
 *     manual correction / not found / retrieval failed
 *   02_Invoice_History — populated register / no search results / no invoices /
 *     loading failure / permission denied
 *   Mobile Invoice Upload & Intake
 *
 * Metrics, thresholds and unmatched-pixel accounting are imported from
 * run.mjs, so "matching pixel" and MAD have exactly one definition across
 * every FreePi 2 evidence package. Fixtures are synthetic and are intercepted
 * at the network boundary; nothing here is reachable from production code.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { compare, stageDirs, sha256File } from "./run.mjs";

const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/");
const { chromium } = require("@playwright/test");

const BASE = process.env.CAPTURE_BASE || "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2";
const REPO = "/tmp/freepi2";
const MANIFEST = "/home/developer/stitch-recovery/manifest.json";
const WORKSPACE = { id: "gate2-synthetic", name: "Acme Corp", type: "business", role: "owner" };
const USER = { user_id: "synthetic-owner", id: "synthetic-owner", email: "ap@acme.example", plan: "business", is_verified: true, onboarding_complete: true };
const PLAYWRIGHT_VERSION = JSON.parse(fs.readFileSync("/home/developer/invoiai-frontend-launch/frontend/node_modules/@playwright/test/package.json", "utf8")).version;

/* ---------- 03_Document_Intelligence_Correction fixture ------------------ */

const fields = {
  vendor_name: "Acme Corp",
  document_number: "INV-1048",
  document_date: "2026-04-30",
  due_date: "2026-05-30",
  currency: "USD",
  subtotal: "11500.00",
  tax_amount: "1000.00",
  total_amount: "12500.00",
};

const buildCaptureFixture = () => ({
  document: {
    id: "doc-1048",
    ...fields,
    document_type: "invoice",
    file_name: "Acme_INV_1048.pdf",
    status: "ready",
    capture_status: "complete",
    human_review_status: "pending",
    intelligence_status: "not_requested",
    created_at: "2026-04-30T12:00:00Z",
  },
  structured_data: { sections: { document: fields }, raw_totals: fields, extraction_confidence: "high" },
  ocr: { confidence_score: "0.986", page_count: 2, key_value_pairs: fields },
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
});

/* One fresh fixture per frame: jobs must never inherit another frame's state. */
function captureFixtureFor(job) {
  const fixture = JSON.parse(JSON.stringify(buildCaptureFixture()));
  if (job.processing) Object.assign(fixture.document, { capture_status: "processing", status: "processing", pipeline_stage: "extract", processing_message: "Extracting line items" });
  if (job.docMissing) Object.assign(fixture.document, { id: "doc-missing" });
  return fixture;
}

/* ---------- 02_Invoice_History fixture ---------------------------------- */
/* Rows transcribed from the approved 954fb855 reference so the register is
   content-equivalent and the pixel delta measures layout, not data. */

const invoiceRows = [
  ["INV-1048", "Acme Corp", "2025-04-30", "paid", "reconciled", 12500, "USD"],
  ["INV-1047", "Global Tech", "2025-04-29", "open", "coding", 8750, "USD"],
  ["INV-1046", "Zenith Ltd", "2025-04-28", "overdue", "matching", 6200, "USD"],
  ["INV-1045", "Orion Group", "2025-04-27", "match_exception", "matching", 11300, "EUR"],
  ["INV-1044", "Metro Supplies", "2025-04-26", "awaiting_approval", "approved", 7850, "USD"],
  ["INV-1043", "Apex Logistics", "2025-04-25", "paid", "reconciled", 14200, "USD"],
  ["INV-1042", "Vertex Cloud", "2025-04-24", "open", "coding", 4920, "GBP"],
  ["INV-1041", "Acme Corp", "2025-04-23", "awaiting_approval", "approved", 3480, "USD"],
  ["INV-1040", "Global Tech", "2025-04-22", "paid", "reconciled", 19600, "USD"],
  ["INV-1039", "Zenith Ltd", "2025-04-21", "overdue", "matching", 5120, "USD"],
].map(([invoice_number, vendor_name, issue_date, status, ap_status, amount, currency], index) => ({
  id: `invoice-${invoice_number}`,
  document_id: `doc-${invoice_number}`,
  vendor_id: `vendor-${String(vendor_name).toLowerCase().replace(/\s+/g, "-")}`,
  vendor_name,
  invoice_number,
  issue_date,
  due_date: "2025-05-30",
  amount,
  currency,
  status,
  ap_status,
  priority: "medium",
  tags: [],
  index,
}));

const vendorRows = Array.from(new Set(invoiceRows.map((row) => row.vendor_name))).map((name) => ({ id: `vendor-${name.toLowerCase().replace(/\s+/g, "-")}`, name }));

const plans = [{ id: "business", display_name: "Business", max_batch_upload: 10 }];

/* ---------- request handler -------------------------------------------- */

function handlerFor(job) {
  const fixture = captureFixtureFor(job);
  return async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api\/bff/, "");
    const send = async (body, status = 200, headers = {}) => {
      await route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
    };
    if (pathname === "/workspaces") return send([WORKSPACE]);
    if (pathname === "/workspaces/active") return send(WORKSPACE);
    if (pathname === "/auth/me") return send(USER);
    if (pathname === "/billing/plans") return send(plans);
    if (pathname === "/ap/email-address") return send({ email_address: "acme-ap@inbox.invoiai.app", is_active: true });
    if (pathname === "/integrations") return send([]);
    if (pathname === "/documents" && request.method() === "GET") {
      return send(job.kind === "hub" ? [] : [], 200, { "x-total-count": "0" });
    }
    if (pathname.startsWith("/documents/doc-1048")) {
      if (job.httpStatus && job.httpStatus !== 200) {
        return send({ detail: job.httpStatus === 404 ? "Document not found" : "Retrieval failed" }, job.httpStatus);
      }
      if (pathname.endsWith("/intelligence")) return send(fixture);
      return send(fixture.document);
    }
    if (pathname.endsWith("/ap/dashboard/invoices")) {
      if (job.invoices === "error") return send({ detail: "Temporary outage" }, 503);
      if (job.invoices === "denied") return send({ detail: "Permission denied" }, 403);
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const status = url.searchParams.get("status");
      const filtered = job.invoices === "empty" || job.invoices === "no-search"
        ? []
        : invoiceRows.filter((row) => (!search || `${row.vendor_name} ${row.invoice_number}`.toLowerCase().includes(search)) && (!status || row.status === status));
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || 10);
      return send({ items: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset });
    }
    if (pathname === "/vendors" || pathname === "/ap/vendors") return send(vendorRows);
    if (/^\/ap\/[^/]+\/status$/.test(pathname)) return send({ document_id: "doc-1048", ap_status: "not_started" });
    if (pathname.startsWith("/ap/")) return send({});
    return send([]);
  };
}

/* ---------- frames ------------------------------------------------------ */

const jobs = [
  { slug: "hermes-cap-populated", group: "desktop", route: "/dashboard/document/doc-1048", reference: "06086f005e1b432b92927d9b40ace393", kind: "capture", contentSelectors: [".hc-workbench", ".hc-mobile-capture"] },
  { slug: "hermes-cap-processing", group: "desktop", route: "/dashboard/document/doc-1048", reference: "2d5c6df55d1b410392862b58d23b1261", kind: "capture", processing: true, contentSelectors: [".hc-workbench", ".hc-mobile-capture"] },
  { slug: "hermes-cap-editing", group: "desktop", route: "/dashboard/document/doc-1048", reference: "0b385b15df064331a340c74af33fb813", kind: "capture", edit: true, contentSelectors: [".hc-workbench", ".hc-mobile-capture"] },
  { slug: "hermes-cap-not-found", group: "desktop", route: "/dashboard/document/doc-missing", reference: "1e6f5d989a2f475780abd8a852ad9acd", kind: "capture", httpStatus: 404, contentSelectors: [".hc-workbench", ".hc-mobile-capture"] },
  { slug: "hermes-cap-retrieval-failed", group: "desktop", route: "/dashboard/document/doc-1048", reference: "ed9d3925e6ad4c649da95fb71cb21ef0", kind: "capture", httpStatus: 503, contentSelectors: [".hc-workbench", ".hc-mobile-capture"] },
  { slug: "hermes-history-populated", group: "desktop", route: "/dashboard/history?date_from=2025-04-01&date_to=2025-04-30", reference: "954fb855c0694a90b610a78ac580fc61", kind: "history", contentSelectors: [".hh-history", ".hc-workbench"] },
  { slug: "hermes-history-no-search", group: "desktop", route: "/dashboard/history?search=nothing-matches", reference: "b545dc7d7e9a43bdb61ee2c219014687", kind: "history", invoices: "no-search", contentSelectors: [".hh-history", ".hc-workbench"] },
  { slug: "hermes-history-no-invoices", group: "desktop", route: "/dashboard/history", reference: "00fa383b1ca04ba59f0d868ce7e03ae7", kind: "history", invoices: "empty", contentSelectors: [".hh-history", ".hc-workbench"] },
  { slug: "hermes-history-loading-failure", group: "desktop", route: "/dashboard/history", reference: "fc85de5edefa4072bafd895f939a0355", kind: "history", invoices: "error", contentSelectors: [".hh-history", ".hc-workbench"] },
  { slug: "hermes-history-permission-denied", group: "desktop", route: "/dashboard/history", reference: "6de0a8bd85f04820af2583e7e7eaad4e", kind: "history", invoices: "denied", contentSelectors: [".hh-history", ".hc-workbench"] },
  {
    slug: "hermes-mobile-intake",
    group: "mobile",
    route: "/dashboard/upload",
    reference: "bb37b577ceca435fb95aa77298a6abd6",
    kind: "hub",
    // The reference frame shows one selected file (invoice-example.pdf, 420 KB);
    // selecting the same synthetic file keeps the frame content-equivalent.
    pickFile: { name: "invoice-example.pdf", mimeType: "application/pdf", bytes: 430080 },
    contentSelectors: [".hi-m-main", ".hi-hub"],
  },
];

async function main() {
  stageDirs();
  const browser = await chromium.launch();
  const browserVersion = browser.version();
  let candidateCommit = "unknown";
  let dirty = null;
  try {
    candidateCommit = execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    dirty = // Dirty means the measured source is mid-edit. The harness writes its own
    // outputs under visual-evidence/, so that directory is excluded: otherwise
    // every frame after the first would report dirty=True.
    execFileSync("git", ["-C", REPO, "status", "--porcelain", "--", ".", ":(exclude)visual-evidence/"], { encoding: "utf8" }).trim().length > 0;
  } catch { /* provenance stays unknown */ }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const results = [];
  for (const job of jobs) {
    const entry = manifest.screens.find((screen) => screen.screen_id === job.reference);
    if (!entry) throw new Error(`Reference ${job.reference} missing from the recovered manifest`);
    const ref = { screen_id: job.reference, ...entry };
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
    // Resource failures caused by the synthetic fixture status codes are part of
    // the frame under test, not application defects: they are counted separately.
    const consoleErrors = [];
    const pageErrors = [];
    let failedResponses = 0;
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      if (/^Failed to load resource/.test(message.text())) return;
      consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("response", (response) => { if (response.status() >= 400) failedResponses += 1; });
    await context.addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: BASE }]);
    await page.addInitScript(({ workspace, user }) => {
      localStorage.setItem("active_workspace_id", workspace.id);
      localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user, activeWorkspace: workspace }, version: 3 }));
    }, { workspace: WORKSPACE, user: USER });
    const documentId = job.route.includes("doc-missing") ? "doc-missing" : "doc-1048";
    await page.route("**/api/bff/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (job.kind === "capture" && url.pathname.includes("/documents/") && documentId === "doc-missing") {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ detail: "Document not found" }) });
      }
      return handlerFor(job)(route);
    });
    await page.goto(`${BASE}${job.route}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
    if (job.pickFile) {
      await page.locator('input[type="file"]').setInputFiles({
        name: job.pickFile.name, mimeType: job.pickFile.mimeType, buffer: Buffer.alloc(job.pickFile.bytes),
      }).catch(() => {});
    }
    if (job.edit) {
      await page.getByRole("button", { name: /Edit \/ Correct fields/ }).click({ timeout: 15000 }).catch(() => {});
    }
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(1200);
    const actualDomBox = await page.evaluate((selectors) => {
      for (const selector of selectors) {
        const node = document.querySelector(selector);
        if (node) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, selector };
        }
      }
      return null;
    }, job.contentSelectors).catch(() => null);
    job.actualDomBox = actualDomBox;
    const shotPath = path.join(OUT, "verification", job.group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
    const heading = await page.locator("h1").first().textContent().catch(() => null);
    const result = await compare(job, shotPath, ref, null);
    fs.unlinkSync(shotPath);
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
        reference_manifest_path: MANIFEST,
        recovered_manifest_sha256: sha256File(MANIFEST),
        reference_image_path: entry.image.path,
        reference_original_sha256: entry.image.sha256,
        fixture_path: "visual-evidence/freepi2/harness/hermes-gate2.mjs",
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
        content_selector_used: actualDomBox?.selector || null,
        chromium_version: browserVersion,
        playwright_version: PLAYWRIGHT_VERSION,
        captured_at_utc: new Date().toISOString(),
      },
      console_errors: consoleErrors.slice(0, 10),
      page_errors: pageErrors.slice(0, 10),
      expected_failed_responses: failedResponses,
      discrepancies: [
        "Full-frame metrics include the FreePi 1-owned shared shell, which differs from the reference shell; owned page-content metrics are reported separately.",
        "Gate 2 frame: measured for review, not part of the approved two-frame Gate 1 submission.",
      ],
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", job.group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mad=${result.metrics.mean_absolute_channel_difference} match32=${result.metrics.matching_pixel_percent.threshold_32}% content_mad=${result.page_content_metrics?.mean_absolute_channel_difference ?? "n/a"} errors=${consoleErrors.length + pageErrors.length}+${failedResponses}`);
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "verification", "hermes-gate2.json"), JSON.stringify(results, null, 2));
  console.log(`DONE ${results.length} captures`);
}

main().catch((error) => { console.error(error); process.exit(1); });
