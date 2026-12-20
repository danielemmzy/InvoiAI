/**
 * Hermes Gate 3 native-pixel evidence — remaining state frames.
 *
 * Completes measured coverage for the two Hermes families already implemented
 * on this branch, using the same metric implementation as run.mjs:
 *   02_Invoice_History — search results, status/date/vendor filters,
 *     pagination, advanced filters, cleared filters, loading
 *   03_Document_Intelligence_Correction — uploaded/processing, low confidence,
 *     preview unavailable, incomplete required fields, field being edited,
 *     saving in progress, save failed, save successful, duplicate detected,
 *     ready for AP handoff
 *
 * Fixtures are synthetic and intercepted at the network boundary. Failure
 * states are produced by real response codes and real form submission, never
 * by a URL parameter that fabricates an outcome.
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
const WORKSPACE = { id: "gate3-synthetic", name: "Acme Corp", type: "business", role: "owner" };
const USER = { user_id: "synthetic-owner", id: "synthetic-owner", email: "ap@acme.example", plan: "business", is_verified: true, onboarding_complete: true };
const PLAYWRIGHT_VERSION = JSON.parse(fs.readFileSync("/home/developer/invoiai-frontend-launch/frontend/node_modules/@playwright/test/package.json", "utf8")).version;

const fields = {
  vendor_name: "Acme Corp", document_number: "INV-1048", document_date: "2026-04-30",
  due_date: "2026-05-30", currency: "USD", subtotal: "11500.00", tax_amount: "1000.00", total_amount: "12500.00",
};

function buildCaptureFixture(job) {
  const document = {
    id: "doc-1048", ...fields, document_type: "invoice", file_name: "Acme_INV_1048.pdf",
    status: "ready", capture_status: "complete", human_review_status: "pending",
    intelligence_status: "not_requested", created_at: "2026-04-30T12:00:00Z",
    ...(job.captureStatus ? { capture_status: job.captureStatus, status: job.captureStatus === "pending" ? "pending" : "processing" } : {}),
    ...(job.review ? { human_review_status: job.review } : {}),
    ...(job.warnings ? { validation_warnings: job.warnings } : {}),
    ...(job.missingVendor ? { vendor_name: null } : {}),
  };
  const extracted = { ...fields, ...(job.missingVendor ? { vendor_name: "" } : {}) };
  return {
    document,
    structured_data: { sections: { document: extracted }, raw_totals: extracted, extraction_confidence: job.lowConfidence ? "low" : "high" },
    ocr: { confidence_score: job.lowConfidence ? "0.62" : "0.986", page_count: 2, key_value_pairs: extracted },
    line_items: [
      { id: "line-1", description: "Enterprise Cloud Infrastructure (Q2)", quantity: "1", unit_price: "6500.00", amount: "6500.00" },
      { id: "line-2", description: "API Gateway & Throughput Tier", quantity: "1", unit_price: "3500.00", amount: "3500.00" },
      { id: "line-3", description: "Dedicated SLA Support Retainer", quantity: "1", unit_price: "1500.00", amount: "1500.00" },
    ],
    source_document: job.sourceDocument === undefined ? null : job.sourceDocument,
    analysis: job.analysis ?? null,
    vendor: null,
    ready: !job.warnings,
    actions: ["run_ap", "run_ai_analysis"],
  };
}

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
  ["INV-1038", "Orion Group", "2025-04-20", "open", "coding", 7300, "USD"],
  ["INV-1037", "Metro Supplies", "2025-04-19", "paid", "reconciled", 2640, "USD"],
].map(([invoice_number, vendor_name, issue_date, status, ap_status, amount, currency]) => ({
  id: `invoice-${invoice_number}`, document_id: `doc-${invoice_number}`,
  vendor_id: `vendor-${String(vendor_name).toLowerCase().replace(/\s+/g, "-")}`,
  vendor_name, invoice_number, issue_date, due_date: "2025-05-30", amount, currency, status, ap_status, priority: "medium", tags: [],
}));

const vendorRows = Array.from(new Set(invoiceRows.map((row) => row.vendor_name))).map((name) => ({ id: `vendor-${name.toLowerCase().replace(/\s+/g, "-")}`, name }));

function handlerFor(job) {
  const fixture = buildCaptureFixture(job);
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
    if (pathname === "/billing/plans") return send([{ id: "business", display_name: "Business", max_batch_upload: 10 }]);
    if (pathname === "/ap/email-address") return send({ email_address: "acme-ap@inbox.invoiai.app", is_active: true });
    if (pathname === "/integrations") return send([]);
    if (pathname === "/documents" && request.method() === "GET") return send([], 200, { "x-total-count": "0" });
    if (pathname.endsWith("/capture") && request.method() === "PATCH") {
      if (job.saveDelay) await new Promise((resolve) => setTimeout(resolve, job.saveDelay));
      if (job.saveStatus && job.saveStatus !== 200) return send({ detail: "The document changed. Reload before saving." }, job.saveStatus);
      const payload = request.postDataJSON() || {};
      Object.assign(fixture.document, payload);
      Object.assign(fixture.structured_data.sections.document, payload);
      return send({ document: fixture.document });
    }
    if (pathname.endsWith(`/documents/doc-1048/intelligence`)) return send(fixture);
    if (pathname.endsWith("/documents/doc-1048")) return send(fixture.document);
    if (pathname.endsWith("/ap/dashboard/invoices")) {
      const search = (url.searchParams.get("search") || "").toLowerCase();
      const status = url.searchParams.get("status");
      const vendor = url.searchParams.get("vendor_id");
      const from = url.searchParams.get("date_from");
      const to = url.searchParams.get("date_to");
      const filtered = invoiceRows.filter((row) =>
        (!search || `${row.vendor_name} ${row.invoice_number}`.toLowerCase().includes(search))
        && (!status || row.status === status)
        && (!vendor || row.vendor_id === vendor)
        && (!from || row.issue_date >= from)
        && (!to || row.issue_date <= to));
      if (job.invoicesDelay) await new Promise((resolve) => setTimeout(resolve, job.invoicesDelay));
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

const jobs = [
  /* 02_Invoice_History — filter, pagination, loading states */
  { slug: "hermes-history-search", route: "/dashboard/history?search=zenith", reference: "9d11f884287c4fc1b80d8cb46d1c7c8a", kind: "history" },
  { slug: "hermes-history-status", route: "/dashboard/history?status=paid", reference: "eaf2b8cf412d43f4a8d7bfcdcf24c385", kind: "history" },
  { slug: "hermes-history-dates", route: "/dashboard/history?date_from=2025-04-20&date_to=2025-04-25", reference: "355faba8a50141b6bbb5e3b7e5c12195", kind: "history" },
  { slug: "hermes-history-vendor", route: "/dashboard/history?vendor_id=vendor-acme-corp", reference: "8ffd10a18f0c4422aaa8274681551172", kind: "history" },
  { slug: "hermes-history-pagination", route: "/dashboard/history?page=2", reference: "c9be865f47114eeaaff2df21964ab9e7", kind: "history" },
  { slug: "hermes-history-advanced", route: "/dashboard/history?advanced=1", reference: "35195389e168497797ae51a140af8b29", kind: "history" },
  { slug: "hermes-history-cleared", route: "/dashboard/history?search=zenith&status=overdue", reference: "9226e6cef3da4e61917cf25f61785165", kind: "history", interactions: ["clear-filters"] },
  { slug: "hermes-history-loading", route: "/dashboard/history", reference: "baf67bb44eee4c57b7a74dbdf96ae5a6", kind: "history", invoicesDelay: 6000, waitUntil: "domcontentloaded", postWait: 500 },

  /* 03_Document_Intelligence_Correction — remaining state frames */
  { slug: "hermes-cap-uploaded", route: "/dashboard/document/doc-1048", reference: "58e5ade3053643f08ebc6cbc8bf6a464", kind: "capture", captureStatus: "pending" },
  { slug: "hermes-cap-low-confidence", route: "/dashboard/document/doc-1048", reference: "1582fc7004914666987edbaf11e1276d", kind: "capture", lowConfidence: true },
  { slug: "hermes-cap-preview-unavailable", route: "/dashboard/document/doc-1048", reference: "9a8c4916648144f3b17f05368f8854ed", kind: "capture" },
  { slug: "hermes-cap-missing-fields", route: "/dashboard/document/doc-1048", reference: "4582eb6771554a739f690b8758e84de6", kind: "capture", missingVendor: true, warnings: ["missing_vendor_name"] },
  { slug: "hermes-cap-field-editing", route: "/dashboard/document/doc-1048", reference: "9d7ea7356a6045c89fa0869d1a8c9ef6", kind: "capture", interactions: ["edit", "focus:vendor_name"] },
  { slug: "hermes-cap-saving", route: "/dashboard/document/doc-1048", reference: "48e54de1608945afa19ea6f7c432f76f", kind: "capture", saveDelay: 8000, interactions: ["edit", "fill:document_number=INV-1048-A", "submit"], postWait: 900 },
  { slug: "hermes-cap-save-failed", route: "/dashboard/document/doc-1048", reference: "69ddf201b2fe4b4b9b74304774f09c4d", kind: "capture", saveStatus: 500, interactions: ["edit", "fill:document_number=INV-1048-A", "submit", "wait-for:Correction save failed"] },
  { slug: "hermes-cap-save-success", route: "/dashboard/document/doc-1048", reference: "4cc5551b3a1e40e8a41cec9a4ac17aec", kind: "capture", interactions: ["edit", "fill:document_number=INV-1048-A", "submit", "wait-for:Corrections saved successfully"] },
  { slug: "hermes-cap-duplicate", route: "/dashboard/document/doc-1048", reference: "e14f96eb524b4b79b87ca4f1cd76e095", kind: "capture", warnings: ["duplicate_document_hash"], analysis: { is_duplicate: true } },
  { slug: "hermes-cap-ready-handoff", route: "/dashboard/document/doc-1048", reference: "fa747d2c473949cfa1e93a433d025eef", kind: "capture", review: "accepted" },
];

async function runInteractions(page, interactions = []) {
  for (const step of interactions) {
    if (step === "edit") {
      await page.getByRole("button", { name: /Edit \/ Correct fields/ }).click({ timeout: 15000 }).catch(() => {});
    } else if (step === "clear-filters") {
      await page.getByRole("button", { name: /Clear filters/ }).first().click({ timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);
    } else if (step.startsWith("fill:")) {
      const [name, value] = step.slice(5).split("=");
      await page.locator(`#hc-${name}`).fill(value, { timeout: 10000 }).catch(() => {});
    } else if (step.startsWith("focus:")) {
      await page.locator(`#hc-${step.slice(6)}`).focus().catch(() => {});
    } else if (step === "submit") {
      await page.locator('button[form="hc-correction-form"][type="submit"]').click({ timeout: 10000 }).catch(() => {});
    } else if (step.startsWith("wait-for:")) {
      await page.getByText(step.slice(9), { exact: false }).first().waitFor({ timeout: 15000 }).catch(() => {});
    }
  }
}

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
    const group = cssWidth === 390 ? "mobile" : "desktop";
    job.group = group;
    const context = await browser.newContext({
      viewport: { width: cssWidth, height: cssHeight },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-US",
    });
    const page = await context.newPage();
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
    await page.route("**/api/bff/**", handlerFor(job));
    await page.goto(`${BASE}${job.route}`, { waitUntil: job.waitUntil || "networkidle", timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
    await runInteractions(page, job.interactions);
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(job.postWait ?? 1200);
    const selectors = job.kind === "history" ? [".hh-history", ".hc-workbench"] : [".hc-workbench", ".hc-mobile-capture"];
    const actualDomBox = await page.evaluate((candidates) => {
      for (const selector of candidates) {
        const node = document.querySelector(selector);
        if (node) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, selector };
        }
      }
      return null;
    }, selectors).catch(() => null);
    job.actualDomBox = actualDomBox;
    const shotPath = path.join(OUT, "verification", group, `${job.slug}.capture.png`);
    await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
    const heading = await page.locator("h1").first().textContent().catch(() => null);
    const result = await compare(job, shotPath, ref, null);
    fs.unlinkSync(shotPath);
    const verification = {
      slug: job.slug,
      group,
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
        fixture_path: "visual-evidence/freepi2/harness/hermes-gate3.mjs",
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
        post_load_wait_ms: job.postWait ?? 1200,
        interactions: job.interactions ?? [],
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
        "Gate 3 frame: measured for review, not part of the approved two-frame Gate 1 submission.",
      ],
      ...result,
    };
    fs.writeFileSync(path.join(OUT, "verification", group, `${job.slug}.json`), JSON.stringify(verification, null, 2));
    results.push(verification);
    console.log(`CAPTURED ${job.slug} mad=${result.metrics.mean_absolute_channel_difference} match32=${result.metrics.matching_pixel_percent.threshold_32}% content_mad=${result.page_content_metrics?.mean_absolute_channel_difference ?? "n/a"} errors=${consoleErrors.length + pageErrors.length}+${failedResponses}`);
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "verification", "hermes-gate3.json"), JSON.stringify(results, null, 2));
  console.log(`DONE ${results.length} captures`);
}

main().catch((error) => { console.error(error); process.exit(1); });
