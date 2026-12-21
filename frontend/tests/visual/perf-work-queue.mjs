/**
 * Work Queue — measured performance signals (LCP, CLS, long-task / INP proxy).
 *
 * Drives the production build against the same fixture set the visual suite uses
 * and reports the browser's own PerformanceObserver numbers. It measures the
 * built application in headless Chromium on this machine only: it is not a field
 * measurement and not a substitute for production RUM.
 *
 * Usage: node tests/visual/perf-work-queue.mjs [baseUrl]
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] ?? "http://127.0.0.1:3167";

const WORKSPACE = {
  id: "ws-1",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

const INVOICES = Array.from({ length: 25 }).map((_, i) => ({
  id: `inv-${i + 1}`,
  vendor_name: `Vendor ${i + 1} Logistics Corp`,
  invoice_number: `INV-2026-${9000 + i}`,
  amount: 1000 + i * 37,
  currency: "USD",
  status: i % 5 === 0 ? "overdue" : "open",
  ap_status: i % 3 === 0 ? "awaiting_approval" : "matching",
  priority: i % 4 === 0 ? "urgent" : "medium",
  tags: ["Freight"],
  issue_date: "2026-10-13T00:00:00Z",
  due_date: "2026-11-12T00:00:00Z",
  document_id: `doc-${i + 1}`,
  reporting_amount: 1000 + i * 37,
  reporting_currency: "USD",
}));

const EXCEPTIONS = Array.from({ length: 8 }).map((_, i) => ({
  id: `exc-${i + 1}`,
  document_id: `doc-${i + 1}`,
  exception_type: "match_exception",
  severity: "high",
  status: "open",
  message: "Variance detected",
  created_at: "2026-11-04T00:00:00Z",
  document: { id: `doc-${i + 1}`, document_number: `INV-2026-90${i}`, vendor_name: `Vendor ${i + 1}`, total_amount: 1000 + i, currency: "USD" },
}));

const APPROVALS = Array.from({ length: 6 }).map((_, i) => ({
  org_id: "org-1",
  workflow_id: `wf-${i}`,
  step_id: `step-${i}`,
  step_name: "AP approval",
  step_number: 1,
  due_date: "2026-12-24T00:00:00Z",
  document_id: `doc-${i + 1}`,
  document_number: `INV-2026-91${i}`,
  vendor_name: `Approval Vendor ${i + 1}`,
  total_amount: 5000 + i,
  currency: "USD",
  document_type: "invoice",
  health_score: 88,
  risk_level: "low",
  recommendation: "approve",
  is_urgent: i === 0,
  initiated_at: "2026-12-01T09:00:00Z",
}));

async function measure(page, url, viewport, scale) {
  await page.setViewportSize(viewport);
  await page.route("**/api/bff/**", async (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname;
    const send = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (p.endsWith("/ap/dashboard/invoices")) return send({ items: INVOICES, total: 1248, limit: 50, offset: 0 });
    if (p.endsWith("/ap/dashboard/summary"))
      return send({
        total_vendors: 84, open_vendors: 46, total_invoices: 1248, open_invoices: 186,
        total_amount: 4829150, total_paid: 3986539.55, open_amount: 842610.45, overdue_amount: 94320,
        currency: "USD", payables_by_month: [], payable_turnover_days: 27.4, payable_turnover_trend: [], by_currency: [],
      });
    if (p.includes("/ap/exceptions/queue")) return send({ items: EXCEPTIONS, page: { limit: 20, total: 14, next_cursor: null, has_more: false } });
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "approvals:approve"] });
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals")) return send(APPROVALS);
    if (p.endsWith("/vendors")) return send([{ id: "vendor-1", name: "Apex Logistics Corp", risk_level: "low" }]);
    if (p.endsWith("/integrations")) return send([{ id: "int-1", provider: "quickbooks", is_active: true }]);
    return send({});
  });

  const requests = [];
  const started = Date.now();
  page.on("request", (r) => {
    if (r.url().includes("/api/bff/")) requests.push({ url: r.url(), at: Date.now() - started });
  });

  await page.goto(BASE + url, { waitUntil: "load" });
  await page.waitForTimeout(2500);

  const result = await page.evaluate(() => window.__perf ?? null);
  return { url, viewport: `${viewport.width}x${viewport.height}`, dpr: scale, ...result, bffRequests: requests.length };
}

const browser = await chromium.launch();
const context = await browser.newContext({ deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London" });
const page = await context.newPage();

await context.addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
await page.addInitScript((ws) => {
  localStorage.setItem(
    "invoiai-store",
    JSON.stringify({
      state: {
        user: { user_id: "u-1", email: "sarah.jenkins@acme.co", plan: "business", usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false } },
        isAuthenticated: true,
        activeWorkspace: ws,
      },
      version: 3,
    })
  );
  // Observers must be installed before first paint, so they live in the init script.
  window.__perf = { lcp: null, cls: 0, longTasks: 0, longTaskMs: 0, inpProxy: null };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__perf.lcp = Math.round(entry.startTime);
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__perf.cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__perf.longTasks += 1;
      window.__perf.longTaskMs += Math.round(entry.duration);
    }
  }).observe({ type: "longtask", buffered: true });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.interactionId) continue;
        const cur = window.__perf.inpProxy ?? 0;
        if (entry.duration > cur) window.__perf.inpProxy = Math.round(entry.duration);
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  } catch {}
}, WORKSPACE);

const out = [];
for (const url of ["/dashboard/work-queue?view=invoices", "/dashboard/work-queue?view=exceptions", "/dashboard/work-queue?view=approvals"]) {
  out.push(await measure(page, url, { width: 1280, height: 900 }, 1));
}
out.push(await measure(page, "/dashboard/work-queue?view=invoices", { width: 390, height: 844 }, 2));

console.log(JSON.stringify(out, null, 2));
await browser.close();
