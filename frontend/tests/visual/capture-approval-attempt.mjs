/**
 * AP approval decision — immutable-attempt captures.
 *
 * Three states of the same decision board at 1440×900, 390×844 and 320×720:
 *
 *   confirm  the confirmation is open with the exact draft comment bound to it
 *   locked   a failed readback left the controls locked
 *   missing  a requested step is no longer in the queue and no other invoice
 *            has taken its place
 *
 * Fixture-backed: every `/api/bff/**` request is intercepted with a dedicated
 * synthetic workspace and invoice (`SYN-INV-B-7301`). No live provider, no
 * staging backend, no money, and never the owner's `SYN-INV-A-1002`.
 *
 * Usage: node tests/visual/capture-approval-attempt.mjs [baseUrl]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const repoRoot = path.resolve(frontendRoot, "..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3100";
const out = path.join(repoRoot, "docs/product-audit/visual-evidence/particle1-v3/ap-attempt-20261231");
fs.mkdirSync(out, { recursive: true });

const WORKSPACE = { id: "syn-ws-7301", name: "Synthetic AP Co", type: "business", role: "owner" };
const STEP_ID = "syn-step-7301";
const DOC_ID = "syn-doc-7301";
const DOC_NUMBER = "SYN-INV-B-7301";
const DRAFT = "Missing PO number — return to the supplier for a corrected invoice.";

const stepRow = (overrides = {}) => ({
  org_id: WORKSPACE.id,
  workflow_id: "syn-wf-7301",
  step_id: STEP_ID,
  step_name: "Finance manager approval",
  step_number: 1,
  due_date: "2026-12-31T00:00:00Z",
  document_id: DOC_ID,
  document_number: DOC_NUMBER,
  vendor_name: "Synthetic Supply Ltd",
  total_amount: 1840,
  currency: "USD",
  document_type: "invoice",
  health_score: 91,
  risk_level: "low",
  recommendation: "review",
  is_urgent: false,
  initiated_at: "2026-12-02T09:00:00Z",
  ...overrides,
});

const readiness = (over = {}) => ({
  currency: "USD",
  can_approve: true,
  can_manage_approval_setup: true,
  approval_ready: true,
  mfa_step_up_required: false,
  rules_configured: false,
  invoice: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "no_authority",
    caller_authorities: [],
  },
  payment: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "ready",
    caller_authorities: [],
  },
  ...over,
});

/** A caller whose own limit covers this invoice. */
const readyReadiness = () =>
  readiness({
    rules_configured: true,
    invoice: {
      configuration_status: "configured",
      workspace_authority_count: 1,
      caller_status: "ready",
      caller_authorities: [{ currency: "USD", limit_amount: "5000.00" }],
    },
  });

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900, mobile: false },
  { name: "390", width: 390, height: 844, mobile: true },
  { name: "320", width: 320, height: 720, mobile: true },
];

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function routeBff(page, options) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/workspaces")) return send([WORKSPACE]);
    if (p.endsWith("/approvals/readiness")) return send(options.readiness ?? readiness());
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals") && route.request().method() === "GET") return send(options.queue ?? [stepRow()]);
    if (/\/approvals\/document\/[^/]+\/history$/.test(p)) return send(options.history ?? { status: 503, body: { detail: "unavailable" } }, options.history ? 200 : 503);
    if (/\/approvals\/[^/]+\/decide$/.test(p)) {
      return send({ detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE", message: "Approval service is unavailable." } }, 503);
    }
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "approvals:view"] });
    if (p.endsWith("/auth/mfa/factors")) return send({ factors: [{ id: "syn-factor-1", friendly_name: "Synthetic authenticator", type: "totp", status: "verified" }], aal: "aal2", step_up_fresh: true });
    if (p.endsWith("/ap/dashboard/summary")) return send({ currency: "USD" });
    return send([]);
  });
}

async function session(context, viewport) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
  await context.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: `syn-user-${ws.id}`, user_id: `syn-user-${ws.id}`, email: "syn.approver@example.test" },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      }),
    );
  }, WORKSPACE);
  return viewport;
}

const browser = await chromium.launch();
const receipts = [];

for (const viewport of VIEWPORTS) {
  const states = [
    {
      slug: "setup",
      route: `/dashboard/approvals?approvalStep=${STEP_ID}`,
      prepare: async (page) => {
        await page.getByRole("link", { name: "Configure approval rules" }).waitFor();
      },
    },
    {
      slug: "confirm",
      route: `/dashboard/approvals?approvalStep=${STEP_ID}`,
      options: { readiness: readyReadiness() },
      prepare: async (page) => {
        await page.getByLabel("Decision note").fill(DRAFT);
        await page.locator("button:visible", { hasText: /^Approve$/ }).first().click();
        await page.getByRole("group", { name: "Confirm approval decision" }).waitFor();
      },
    },
    {
      slug: "locked",
      route: `/dashboard/approvals?approvalStep=${STEP_ID}`,
      // A caller whose limit covers this invoice, so the lock shown is the
      // failed readback and not a missing authority.
      options: { readiness: readyReadiness() },
      prepare: async (page) => {
        await page.getByLabel("Decision note").fill(DRAFT);
        await page.locator("button:visible", { hasText: /^Approve$/ }).first().click();
        await page.locator("button:visible", { hasText: /^Confirm approval$/ }).first().click();
        await page.getByText(/could not confirm the current state of this step/i).waitFor();
      },
    },
    {
      slug: "missing",
      route: `/dashboard/approvals?approvalStep=${STEP_ID}`,
      prepare: async (page) => {
        await page.getByText(/no longer in your queue/).waitFor();
      },
      options: {
        queue: [stepRow({ step_id: "syn-step-9999", document_id: "syn-doc-9999", document_number: "SYN-INV-B-9999" })],
      },
    },
  ];

  for (const state of states) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.mobile ? 2 : 1,
      isMobile: viewport.mobile,
      hasTouch: viewport.mobile,
      locale: "en-GB",
      timezoneId: "Europe/London",
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    await session(context, viewport);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
    await routeBff(page, state.options ?? {});
    await page.goto(`${base}${state.route}`, { waitUntil: "networkidle" }).catch(() => {});
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    await state.prepare(page);
    await page.waitForTimeout(400);

    const diagnostics = await page.evaluate(() => ({
      heading: document.querySelector("h1")?.textContent?.trim() ?? null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      docHeight: document.documentElement.scrollHeight,
      approveDisabled: Boolean(document.querySelector('button[type="submit"][disabled], button[disabled]')),
    }));

    const file = path.join(out, `approval-${state.slug}-${viewport.name}.png`);
    const buffer = await page.screenshot({ path: file, fullPage: false });
    receipts.push({
      slug: state.slug,
      viewport: `${viewport.width}x${viewport.height}`,
      route: state.route,
      fixture: DOC_NUMBER,
      file: path.relative(repoRoot, file),
      sha256: sha256(buffer),
      heading: diagnostics.heading,
      horizontal_overflow_px: diagnostics.overflow,
      document_height: diagnostics.docHeight,
      page_errors: errors,
    });
    console.log(JSON.stringify({ slug: state.slug, viewport: viewport.name, overflow: diagnostics.overflow, errors: errors.length }));
    await context.close();
  }
}

fs.writeFileSync(path.join(out, "capture-receipts.json"), `${JSON.stringify({ base, captured_at: new Date().toISOString(), receipts }, null, 2)}\n`);
await browser.close();
console.log(`wrote ${receipts.length} frames to ${path.relative(repoRoot, out)}`);
