/**
 * Batch 1 evidence captures — purchase order detail, receipt evidence and the
 * record-goods-receipt outcomes.
 *
 * Renders the real production build with intercepted BFF answers (the same
 * pattern as `tests/e2e/po-receipt-integrity.spec.ts`), at the desktop and
 * mobile viewports used by the approved references, and writes PNGs plus a
 * machine-readable capture receipt.
 *
 * Usage: node visual-evidence/freepi2/batch1/capture-states.mjs [baseUrl]
 */
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const BASE = process.argv[2] || "http://127.0.0.1:3100";
const OUT = "/tmp/freepi2/visual-evidence/freepi2/batch1/captures";
const WORKSPACE = "local-ws-batch1";
const PO_ID = "po-batch1";

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const purchaseOrder = {
  id: PO_ID,
  org_id: WORKSPACE,
  vendor_id: "v-1",
  po_number: "PO-2026-10432",
  description: "Cloud infrastructure commitment",
  amount: 45000,
  matched_amount: 0,
  currency: "USD",
  is_open: true,
  issued_date: "2026-10-12",
  expiry_date: "2026-11-30",
  status: "partially_matched",
  metadata: { supplier_code: "SUP-4082", payment_terms: "Net 30", cost_center: "CC-840 · Cloud Ops", requester: "Marcus Chen" },
  lines: [
    { id: "line-1", line_number: 1, description: "Enterprise GPU Compute Cluster — Annual Reserved", sku: "ACI-GPU-R12", quantity_ordered: 2, quantity_received: 2, unit_price: 12500, line_total: 25000 },
    { id: "line-2", line_number: 2, description: "High-Throughput NVMe Storage Array (50 TB)", sku: "ACI-NVME-50T", quantity_ordered: 10, quantity_received: 5, unit_price: 1000, line_total: 10000 },
    { id: "line-3", line_number: 3, description: "24/7 Dedicated Cloud Architecture & SLA Support", sku: "ACI-SUP-ENT", quantity_ordered: 4, quantity_received: 0, unit_price: 2500, line_total: 10000 },
  ],
};

const line = (id, poLineId, description, sku, ordered, received, unitPrice, accepted) => ({
  id,
  purchase_order_line_id: poLineId,
  description,
  sku,
  quantity_ordered: ordered,
  quantity_received: received,
  quantity_accepted: accepted ?? null,
  quantity_rejected: 0,
  unit_price: unitPrice,
});

const receiptConfirmed = {
  id: "grn-4410",
  receipt_number: "GRN-2026-4410",
  purchase_order_id: PO_ID,
  status: "confirmed",
  received_at: "2026-10-14T14:30:00Z",
  lines: [
    line("rl-1", "line-1", "Enterprise GPU Compute Cluster — Annual Reserved", "ACI-GPU-R12", 2, 2, 12500, 2),
    line("rl-2", "line-2", "High-Throughput NVMe Storage Array (50 TB)", "ACI-NVME-50T", 10, 5, 1000, 5),
  ],
};

const receiptVoided = {
  id: "grn-4382",
  receipt_number: "GRN-2026-4382",
  purchase_order_id: PO_ID,
  status: "voided",
  received_at: "2026-10-11T09:15:00Z",
  lines: [line("rl-3", "line-3", "24/7 Dedicated Cloud Architecture & SLA Support", "ACI-SUP-ENT", 4, 4, 2500, 4)],
};

const permissions = ["vendors:view", "finance:view", "finance:manage"];

async function newPage(browser, { viewport, receipts, permissions: perms = permissions, loseAnswer = false }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC" });
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: new URL(BASE).origin }]);
  await context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Batch 1 evidence workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: WORKSPACE });
  const page = await context.newPage();
  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const p = url.pathname;
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p.endsWith("/workspaces")) return json(200, [{ id: WORKSPACE, name: "Batch 1 evidence workspace", type: "business", role: "owner" }]);
    if (p.endsWith("/ap/action-access")) return json(200, { permissions: perms });
    if (/\/vendors\/[^/]+$/.test(p)) return json(200, { id: "v-1", name: "Apex Cloud Infrastructure Inc.", risk_score: 18, risk_level: "low", fraud_flags: 0, anomaly_count: 0 });
    if (p.endsWith("/goods-receipts") && request.method() === "POST") {
      if (loseAnswer) {
        await route.abort("failed");
        return;
      }
      return json(200, { id: "grn-new", receipt_number: "GRN-2026-AB12CD34", status: "confirmed", purchase_order_id: PO_ID });
    }
    if (p.includes("/ap/matching/receipts/")) return json(200, receipts);
    if (/\/purchase-orders\/[^/]+$/.test(p)) return json(200, purchaseOrder);
    if (/\/documents\/history|\/documents\?/.test(p) || p.endsWith("/documents")) return json(200, { documents: [], total: 0 });
    if (p.includes("/ap/invoices")) return json(200, []);
    return json(200, []);
  });
  return { page, context };
}

async function shoot(page, name, receipt) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(600);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  const bytes = fs.readFileSync(file);
  receipt.push({
    name,
    file: path.relative("/tmp/freepi2", file),
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    width: DESKTOP.width,
    height: DESKTOP.height,
    captured_at: new Date().toISOString(),
  });
}

const PLAN = [
  {
    name: "desktop-po-detail-populated",
    viewport: DESKTOP,
    receipts: [receiptConfirmed, receiptVoided],
    route: `/dashboard/purchase-orders/${PO_ID}`,
  },
  {
    name: "desktop-receipt-evidence-confirmed",
    viewport: DESKTOP,
    receipts: [receiptConfirmed, receiptVoided],
    route: `/dashboard/purchase-orders/${PO_ID}?evidence=grn-4410`,
  },
  {
    name: "desktop-receipt-evidence-voided",
    viewport: DESKTOP,
    receipts: [receiptConfirmed, receiptVoided],
    route: `/dashboard/purchase-orders/${PO_ID}?evidence=grn-4382`,
  },
  {
    name: "desktop-no-receipts-recorded",
    viewport: DESKTOP,
    receipts: [],
    route: `/dashboard/purchase-orders/${PO_ID}?state=no-receipts`,
  },
  {
    name: "desktop-record-goods-receipt",
    viewport: DESKTOP,
    receipts: [receiptConfirmed, receiptVoided],
    route: `/dashboard/purchase-orders/${PO_ID}?state=form`,
  },
  {
    name: "desktop-record-goods-receipt-unconfirmed",
    viewport: DESKTOP,
    receipts: [receiptConfirmed, receiptVoided],
    loseAnswer: true,
    route: `/dashboard/purchase-orders/${PO_ID}?state=form`,
    after: async (page) => {
      await page.getByRole("dialog").getByRole("button", { name: /^Record receipt$/ }).click();
      await page.getByText(/We could not confirm whether this receipt was saved/i).waitFor({ timeout: 20_000 });
    },
  },
  {
    name: "desktop-permission-denied-record-action",
    viewport: DESKTOP,
    receipts: [receiptConfirmed],
    permissions: ["vendors:view", "finance:view"],
    route: `/dashboard/purchase-orders/${PO_ID}`,
  },
  {
    name: "mobile-po-detail-receipt-evidence",
    viewport: MOBILE,
    receipts: [receiptConfirmed, receiptVoided],
    route: `/dashboard/purchase-orders/${PO_ID}`,
  },
];

const browser = await chromium.launch();
fs.mkdirSync(OUT, { recursive: true });
const receiptRows = [];
for (const job of PLAN) {
  const { page, context } = await newPage(browser, job);
  await page.goto(`${BASE}${job.route}`, { waitUntil: "domcontentloaded" });
  if (job.after) await job.after(page);
  const row = [];
  await shoot(page, job.name, row);
  if (job.viewport === MOBILE) {
    row[0].width = MOBILE.width;
    row[0].height = MOBILE.height;
  }
  receiptRows.push(...row);
  await context.close();
  process.stdout.write(`captured ${job.name}\n`);
}
await browser.close();

const receiptFile = path.join(OUT, "capture-receipt.json");
const SHELL_NOTE = "frontend/src/components/stitch (pinned 7c105495a5d0f9416a65a476a1dfbf47824ae12b)";
fs.writeFileSync(receiptFile, JSON.stringify({
  candidate: process.env.CANDIDATE_SHA || "unknown",
  shared_shell: process.env.SHARED_SHELL_SHA || "unknown",
  shared_shell_adoption: "fc4df1b",
  shared_shell_pin: SHELL_NOTE,
  base_url: BASE,
  viewports: { desktop: DESKTOP, mobile: MOBILE },
  devicePixelRatio: 1,
  browser: `chromium ${browser.version?.() ?? ""}`.trim(),
  locale: "en-US",
  timezone: "UTC",
  shots: receiptRows,
}, null, 2));
process.stdout.write(`wrote ${receiptFile}\n`);
