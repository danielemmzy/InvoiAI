/**
 * Batch 2 — AP, Payments and Reporting capture harness.
 *
 * Captures Kevin's Consistent Customer Desktop Batch 2 compositions plus the
 * supported interaction states on the production build, with deterministic
 * synthetic fixtures (the BFF is intercepted in the browser; no backend is
 * contacted). Every frame asserts its visible page heading, that the content
 * region is not blank and is not the error boundary, and that nothing paints
 * past the viewport edge.
 *
 * These are structural design-conformance captures, not exact pixel receipts:
 * the owner-approved native PNGs for this design generation are not supplied
 * (B1-NATIVE-01).
 *
 * Usage: node tests/visual/capture-batch2.mjs [baseUrl]
 */
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import path from "node:path";
import { APPROVALS, EXCEPTIONS, INVOICES, SUMMARY, WORKSPACE, seedBatch1 } from "./batch1-fixtures.mjs";
import { PAYMENT_PERMISSIONS, paymentInstructionEvents, paymentInstructions, paymentQueueRows } from "./payments-fixtures.mjs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3167";
const OUT = path.resolve(process.cwd(), "..", "docs/product-audit/visual-evidence/batch-2/captures");
await mkdir(OUT, { recursive: true });

const DESKTOP = { width: 1140, height: 720 };
const MOBILE = { width: 390, height: 844 };

const PAYMENT_QUEUE = paymentQueueRows("frame");
const TOP_VENDORS = [
  { vendor_id: "v-1", vendor_name: "Apex Logistics", current_balance: 55200, overdue_balance: 14000, currency: "USD", risk_score: 22, risk_level: "low" },
  { vendor_id: "v-2", vendor_name: "Continental Cloud AG", current_balance: 42150, overdue_balance: 0, currency: "EUR", risk_score: 18, risk_level: "low" },
  { vendor_id: "v-3", vendor_name: "Zenith Watchlist Holdings", current_balance: 89200, overdue_balance: 89200, currency: "EUR", risk_score: 81, risk_level: "high" },
];
const AGING = {
  buckets: [
    { bucket: "current", label: "Current", amount: 748300, invoice_count: 120 },
    { bucket: "1_30", label: "1–30 days", amount: 61500, invoice_count: 32 },
    { bucket: "31_60", label: "31–60 days", amount: 25100, invoice_count: 18 },
    { bucket: "61_90", label: "61–90 days", amount: 5200, invoice_count: 8 },
    { bucket: "90_plus", label: "90+ days", amount: 2500, invoice_count: 8 },
  ],
  rows: [
    { vendor_id: "v-1", vendor_name: "Apex Logistics", current: 41200, d1_30: 12000, d31_60: 2000, d61_90: 0, d90_plus: 0, total: 55200 },
    { vendor_id: "v-2", vendor_name: "Continental Cloud AG", current: 31150, d1_30: 6000, d31_60: 5000, d61_90: 0, d90_plus: 0, total: 42150 },
  ],
  currency: "USD",
};
const RECONCILIATION = {
  status: "partial",
  organization: WORKSPACE.id,
  limit: 100,
  observed_at: "2026-12-20T09:00:00Z",
  lanes: [
    {
      lane: "ap_payments",
      status: "ok",
      coverage: "organization",
      source_available: true,
      provider_coverage: "unknown",
      observed_at: "2026-12-20T09:00:00Z",
      page_complete: true,
      has_more: false,
      counts_status: "exact",
      items: 1,
      counts: { verified: 0, missing_evidence: 1, conflicting: 0, unresolved_effect: 0, held_reservation: 0 },
    },
    {
      lane: "stripe_billing",
      status: "unavailable",
      items: 0,
      counts: {},
      reason: "source_timeout",
    },
  ],
  items: [
    {
      lane: "ap_payments",
      item_id: "local-instruction-1",
      kind: "missing_evidence",
      status: "awaiting_bank_status",
      amount: "842610.45",
      currency: "USD",
      provider_account: "acct_local",
      evidence_digest: "deadbeefdeadbeefdeadbeef",
      freshness_seconds: 120,
      observed_at: "2026-12-20T09:00:00Z",
      detail: {},
      discrepancy_key: "sha256-local-discrepancy-key",
    },
  ],
  coverage_complete: false,
  provider_coverage: "unknown",
  auto_resolution: false,
};
const INTELLIGENCE = {
  document: {
    id: "doc-1",
    document_type: "invoice",
    file_name: "INV-1041.pdf",
    status: "processed",
    total_amount: 2460,
    currency: "USD",
    vendor_id: "v-1",
    vendor_name: "Apex Logistics",
  },
  ocr: null,
  analysis: null,
  embedding: null,
  vendor: { name: "Apex Logistics", risk_score: 22, risk_level: "low" },
  vendor_embedding_ready: false,
  source_document: {
    url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='400' height='520'><rect width='400' height='520' fill='white'/><rect x='18' y='18' width='364' height='484' fill='none' stroke='%23dce3f7'/><text x='36' y='70' font-size='22' fill='%23151a32'>INV-1041</text><text x='36' y='104' font-size='14' fill='%235d6886'>Apex Logistics</text><text x='36' y='470' font-size='18' fill='%23151a32'>USD 2,460.00</text></svg>",
    file_name: "INV-1041.png",
    file_type: "image/png",
  },
  line_items: [
    { id: "line-1", description: "Freight services", quantity: 1, unit_price: 2460, amount: 2460 },
  ],
};
const AP_STATUS_EXCEPTION = {
  id: "doc-1",
  ap_enabled: true,
  ap_status: "match_exception",
  ap_match_mode: "two_way",
  match_status: "exception",
  two_way_match_passed: false,
  three_way_match_passed: null,
  gl_coding_status: "complete",
  processing_step: "match_exception",
  processing_message: "Two-way match needs review before approval.",
  processing_progress: 60,
  updated_at: "2026-12-20T09:00:00Z",
};
const AP_APPROVAL_IDENTITY = [
  {
    org_id: "org-1",
    workflow_id: "wf-doc-1",
    step_id: "step-1",
    step_name: "AP approval",
    step_number: 1,
    due_date: "2026-12-20T00:00:00Z",
    document_id: "doc-1",
    document_number: "INV-1041",
    vendor_name: "Apex Logistics",
    total_amount: 2460,
    currency: "USD",
    document_type: "invoice",
    health_score: 88,
    risk_level: "low",
    recommendation: "approve",
    is_urgent: false,
    initiated_at: "2026-12-01T09:00:00Z",
  },
];
const AP_STATUS_APPROVAL = {
  ...AP_STATUS_EXCEPTION,
  ap_status: "awaiting_approval",
  match_status: "matched",
  two_way_match_passed: true,
  processing_step: "awaiting_approval",
  processing_message: "Awaiting human approval.",
  processing_progress: 82,
};

// ── frame list: 19 desktop + 19 mobile compositions ─────────────────────────
// `heading` is checked visible before a capture is accepted. `action` runs a
// supported interaction (no fabricated state). `scenario` selects the fixture
// variant the screen actually supports.
const FRAMES = [
  { slug: "ap-overview", route: "/dashboard/ap?view=overview", heading: "AP Overview", ref: "Consistent Customer Desktop p5" },
  { slug: "ap-invoices", route: "/dashboard/ap?view=invoices", heading: "AP control center", ref: "Consistent Customer Desktop p7" },
  { slug: "ap-invoices-overdue", route: "/dashboard/ap?view=invoices&status=overdue", heading: "AP control center", ref: "Consistent Customer Desktop p7 (overdue deep link)" },
  { slug: "approvals", route: "/dashboard/approvals", heading: "Approvals", ref: "Consistent Customer Desktop p8" },
  { slug: "ap-exceptions", route: "/dashboard/ap/exceptions", heading: "Exceptions", ref: "Consistent Customer Desktop p9" },
  { slug: "ap-exceptions-waiver", route: "/dashboard/ap/exceptions", heading: "Exceptions", action: "open-waiver", ref: "Consistent Customer Desktop p11 / p23" },
  { slug: "ap-aging", route: "/dashboard/ap/aging", heading: "Aging", ref: "Consistent Customer Desktop p10" },
  { slug: "ap-payments", route: "/dashboard/ap/payments", heading: "Payment Instructions", ref: "Consistent Customer Desktop p12" },
  { slug: "ap-payment-exceptions", route: "/dashboard/ap/payments/exceptions", heading: "Payment exceptions", ref: "Consistent Customer Desktop p13" },
  { slug: "ap-payments-confirm", route: "/dashboard/ap/payments", heading: "Payment Instructions", action: "open-payment-confirm", ref: "Consistent Customer Desktop p14 (confirmation)" },
  { slug: "ap-payments-handoff", route: "/dashboard/ap/payments", heading: "INV-EU-9481", action: "submit-payment-status", ref: "Consistent Customer Desktop p14" },
  { slug: "ap-payments-batches", route: "/dashboard/ap/payments", heading: "Payment Instructions", action: "open-batches", ref: "Consistent Customer Desktop p20" },
  { slug: "ap-payments-history", route: "/dashboard/ap/payments", heading: "Payment Instructions", action: "open-history", ref: "Consistent Customer Desktop p21" },
  { slug: "ap-reconciliation", route: "/dashboard/ap/reconciliation", heading: "Reconciliation inbox", ref: "Consistent Customer Desktop p15" },
  { slug: "ap-insights", route: "/dashboard/insights", heading: "AP Insights", ref: "Consistent Customer Desktop p16" },
  { slug: "workspace-overview", route: "/dashboard", heading: "Workspace overview", ref: "Consistent Customer Desktop p17" },
  { slug: "invoice-history", route: "/dashboard/history", heading: "Invoice History", ref: "Consistent Customer Desktop p18" },
  { slug: "ap-processing", route: "/dashboard/document/doc-1/ap-processing", heading: "Apex Logistics", scenario: "exception", ref: "Consistent Customer Desktop p22" },
  { slug: "ap-processing-approval", route: "/dashboard/document/doc-1/ap-processing?approvalStep=step-1", heading: "Apex Logistics", scenario: "approval", action: "open-approval-confirm", ref: "Consistent Customer Desktop p19" },
];

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function installFixtures(page, scenario) {
  const send = (route, body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();

    if (p.endsWith("/workspaces")) return send(route, [WORKSPACE]);
    if (p.endsWith("/ap/dashboard/summary")) return send(route, SUMMARY);
    if (p.endsWith("/ap/dashboard/aging")) return send(route, AGING);
    if (p.endsWith("/ap/dashboard/top-vendors")) return send(route, TOP_VENDORS);
    if (p.endsWith("/ap/dashboard/invoices")) {
      if (url.searchParams.get("status") === "overdue") {
        return send(route, { items: [INVOICES[0]], total: 1, limit: 25, offset: 0 });
      }
      return send(route, { items: INVOICES, total: INVOICES.length, limit: 50, offset: 0 });
    }
    if (p.endsWith("/ap/exceptions/queue")) {
      return send(route, { items: EXCEPTIONS, page: { limit: 8, total: EXCEPTIONS.length, next_cursor: null, has_more: false } });
    }
    if (p.endsWith("/ap/exceptions/doc-1")) return send(route, EXCEPTIONS);
    if (p.endsWith("/ap/exceptions")) return send(route, EXCEPTIONS);
    if (p.endsWith("/ap/payments/queue")) return send(route, PAYMENT_QUEUE);
    if (method === "POST" && /\/ap\/payments\/[^/]+\/instructions$/.test(p)) {
      return send(route, paymentInstructions()[0]);
    }
    if (/\/ap\/payments\/[^/]+\/instructions$/.test(p)) return send(route, paymentInstructions());
    if (/\/ap\/payments\/instructions\/[^/]+\/events$/.test(p)) return send(route, paymentInstructionEvents());
    if (p.endsWith("/ap/action-access")) {
      return send(route, { permissions: ["finance:view", "approvals:approve", ...PAYMENT_PERMISSIONS] });
    }
    if (p.endsWith("/approvals/overdue")) return send(route, []);
    if (p.endsWith("/approvals")) return send(route, scenario === "approval" ? AP_APPROVAL_IDENTITY : APPROVALS);
    if (p.endsWith("/approvals/document/doc-1/history")) return send(route, []);
    if (p.endsWith("/documents/doc-1/intelligence")) return send(route, INTELLIGENCE);
    if (p.endsWith("/ap/documents/doc-1/status")) {
      return send(route, scenario === "approval" ? AP_STATUS_APPROVAL : AP_STATUS_EXCEPTION);
    }
    if (p.includes("/ap/matching/receipts/")) return send(route, []);
    if (p.endsWith("/ap/reconciliation")) return send(route, RECONCILIATION);
    if (p.endsWith("/insights")) return send(route, []);
    if (p.endsWith("/documents/summary")) return send(route, { total: 214, accepted: 180, completed: 150, needs_attention: 11, processing: 3 });
    if (p.endsWith("/documents")) return send(route, { documents: [], items: [], total: 0, page: 1, page_size: 20 });
    if (p.endsWith("/vendors")) return send(route, [{ id: "v-1", name: "Apex Logistics", risk_level: "low" }]);
    if (p.endsWith("/integrations")) return send(route, [{ id: "int-1", provider: "quickbooks", is_active: true }]);
    return send(route, {});
  });
}

async function performAction(page, action) {
  if (action === "open-waiver") {
    const summary = page.locator("details summary").first();
    await summary.scrollIntoViewIfNeeded();
    await summary.click();
    await page.waitForTimeout(250);
  }
  if (action === "open-payment-confirm") {
    const button = page.locator('[data-anchor="record-status"]').first();
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await page.getByRole("dialog").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(250);
  }
  if (action === "submit-payment-status") {
    const button = page.locator('[data-anchor="record-status"]').first();
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await page.getByRole("dialog").waitFor({ timeout: 10_000 });
    await page.locator('[data-anchor="confirm-status"]').click();
    await page.waitForFunction(() => document.body.innerText.includes("Record External Banking Status Handoff"), undefined, { timeout: 10_000 });
    await page.waitForTimeout(400);
  }
  if (action === "open-batches") {
    await page.getByRole("tab", { name: /Generated Payment Batches/i }).click();
    await page.waitForTimeout(300);
  }
  if (action === "open-history") {
    await page.getByRole("tab", { name: /Remittance History & Audit/i }).click();
    await page.waitForTimeout(600);
  }
  if (action === "open-approval-confirm") {
    const approve = page.getByRole("button", { name: /^Approve$/ }).first();
    await approve.scrollIntoViewIfNeeded();
    await approve.click();
    await page.waitForFunction(() => document.body.innerText.includes("Confirm approval for this invoice?"), undefined, { timeout: 10_000 });
    await page.waitForTimeout(250);
  }
}

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const version = browser.version();
const out = [];

for (const viewportName of ["desktop", "mobile"]) {
  const viewport = viewportName === "desktop" ? DESKTOP : MOBILE;
  const scale = 2;
  for (const frame of FRAMES) {
    const slug = `${frame.slug}-${viewportName}`;
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      locale: "en-GB",
      timezoneId: "Europe/London",
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 300)));
    await seedBatch1(page, { state: "default", pinDate: false });
    await installFixtures(page, frame.scenario);
    await page.goto(BASE + frame.route, { waitUntil: "load" });
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.fonts.ready);
    if (frame.action) await performAction(page, frame.action);
    else {
      // A normal-state capture must have settled before the heading check.
      await page.waitForTimeout(600);
    }

    // ── preconditions ──────────────────────────────────────────────────────
    // A capture is only a normal-state capture when the expected heading is on
    // screen, the page is not the route error boundary, no access-denied state
    // is shown and it is not still loading. Anything else fails the run instead
    // of publishing a blank, error or wrong frame as the screen.
    try {
      await page.waitForFunction(
        (heading) => {
          const body = document.body.innerText || "";
          const visible = Array.from(document.querySelectorAll("h1")).some((h) => {
            if (!h.textContent?.includes(heading)) return false;
            const r = h.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
          return visible && body.length > 400;
        },
        frame.heading,
        { timeout: 15_000 },
      );
    } catch {
      const visible = await page.evaluate(() =>
        Array.from(document.querySelectorAll("h1")).filter((h) => h.getBoundingClientRect().width > 0).map((h) => h.textContent?.trim()),
      );
      await context.close();
      throw new Error(`${slug} heading "${frame.heading}" not found; visible h1: ${JSON.stringify(visible)}; pageErrors: ${JSON.stringify(pageErrors)}`);
    }
    const defects = await page.evaluate(() => {
      const text = document.body.innerText || "";
      const problems = [];
      for (const phrase of [
        "This page could not be displayed",
        "Application error",
        "Access denied",
        "You don't have access",
        "Something went wrong",
      ]) {
        if (text.includes(phrase)) problems.push(`unexpected state: ${phrase}`);
      }
      const region = document.querySelector(".sk-canvas, .sf-frame, main");
      if (!region || (region.textContent || "").trim().length < 200) problems.push("blank page content");
      return problems;
    });
    if (defects.length || pageErrors.length) {
      await context.close();
      throw new Error(`${slug} failed its capture preconditions: ${[...defects, ...pageErrors].join("; ")}`);
    }
    await page.waitForTimeout(400);

    const buffer = await page.screenshot({ path: path.join(OUT, `${slug}.png`), fullPage: false });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const overflowNodes = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth;
      const contained = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll") return true;
        }
        return false;
      };
      return Array.from(document.querySelectorAll("body *"))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.right > limit + 1 && !contained(el);
        })
        .slice(0, 8)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
    });
    const fontsLoaded = await page.evaluate(() => ({
      dm: document.fonts.check('12px "DM Sans"'),
      manrope: document.fonts.check("12px Manrope"),
      ibmPlex: document.fonts.check('12px "IBM Plex Sans"'),
      material: document.fonts.check('20px "Material Symbols Outlined"'),
    }));
    const imagePixels = `${viewport.width * scale}x${viewport.height * scale}`;
    out.push({
      slug,
      file: `${slug}.png`,
      sha256: sha256(buffer),
      route: frame.route,
      heading: frame.heading,
      uiState: frame.action ?? "default",
      designReference: frame.ref,
      viewport: `${viewport.width}x${viewport.height}`,
      dpr: scale,
      imagePixels,
      browser: `Chromium ${version}`,
      locale: "en-GB",
      timezone: "Europe/London",
      theme: "light",
      reducedMotion: "reduce",
      fontsLoaded,
      overflowPx: overflow,
      overflowingNodes: overflowNodes,
      nativePixelReference: "BLOCKED — no owner-approved native PNG (B1-NATIVE-01)",
    });
    await context.close();
    if (overflow !== 0 || overflowNodes.length) {
      throw new Error(`${slug} overflows the viewport by ${overflow}px: ${overflowNodes.join(", ")}`);
    }
    console.log("captured", slug, "overflow", overflow);
  }
}

await writeFile(
  path.join(OUT, "capture-manifest.json"),
  JSON.stringify({
    generatedAt: new Date().toISOString(),
    candidateSha: execSync("git rev-parse HEAD", { cwd: process.cwd() }).toString().trim(),
    // Evidence files written by this harness are committed separately, so the
    // dirty check covers the implementation paths only.
    implementationTreeDirty: execSync("git status --porcelain -- src package.json tests", { cwd: process.cwd() }).toString().trim().length > 0,
    fixture: "tests/visual/batch1-fixtures.mjs + payments-fixtures.mjs + inline Batch 2 fixtures in capture-batch2.mjs",
    frames: out,
  }, null, 2),
);
await browser.close();
console.log(`wrote ${out.length} captures to ${OUT}`);
