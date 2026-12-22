/**
 * Batch 2 pass 7 — frames for the three corrected surfaces.
 *
 * Each frame proves the state it claims: the copy that must be present, and the copy that
 * would prove the screen lied (a fabricated USD 0.00, a repeated ledger figure, the error
 * boundary). Usage: node batch2/capture-pass7.mjs <port> <outputDir>
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outDir = process.argv[3] || "visual-evidence/freepi2/batch2/pass7";
const BASE = `http://127.0.0.1:${port}`;
const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: "/tmp/freepi2" }).toString().trim();
const IMPL_DIRTY = execSync("git status --porcelain", { cwd: "/tmp/freepi2" }).toString().trim().length > 0;

fs.mkdirSync(path.join(outDir, "desktop"), { recursive: true });
fs.mkdirSync(path.join(outDir, "mobile"), { recursive: true });

const statementNoFigures = {
  vendor_id: "v-apex",
  vendor_name: "Apex Industrial Supply Co.",
  currency: null,
  total_purchases: null,
  total_payments: null,
  total_balance: null,
  open_invoices: 0,
  avg_overdue_days: 0,
  risk_score: 0,
  risk_level: "low",
  fraud_flags: 0,
  trend: [],
  balance_by_status: [],
  recent_invoices: [],
};

const malformedHistory = [
  {
    workflow: { id: "wf-good", status: "in_progress", workflow_type: "invoice_approval" },
    steps: [
      { id: "step-good", step_name: "AP approval", approver_role: "finance_manager", decision: null },
      { id: "step-broken" },
    ],
    history: [
      { id: "ev-good", action: "step_created", old_status: "pending", new_status: "open", created_at: "2026-11-01T10:00:00Z" },
      { id: "ev-broken" },
    ],
  },
  { workflow: { id: "wf-broken", status: "in_progress" }, steps: [], history: [] },
];

const JOBS = [
  {
    slug: "statement-modal-no-currency",
    route: "/dashboard/vendors?state=statement",
    overrides: [{ path: "/statement", body: statementNoFigures }],
    scope: '[role="dialog"]',
    expect: /Currency not returned/i,
    reject: /Currency: USD|\$0\.00/,
    both: true,
  },
  {
    slug: "statement-modal-subledger-gap",
    route: "/dashboard/vendors?state=statement",
    overrides: [],
    expect: /Not returned by this contract/i,
    reject: /£1,234\.57.*£1,234\.57/,
  },
  {
    slug: "ap-processing-approval-history-partial",
    route: "/dashboard/document/doc-1/ap-processing",
    overrides: [{ path: "/approvals/document/", body: malformedHistory }],
    expect: /could not be read and are not shown|could not be read and is not shown/i,
    reject: /Approval history is unavailable for this user/i,
    both: true,
  },
];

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

const manifest = [];

for (const job of JOBS) {
  const groups = job.both
    ? [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]
    : [["desktop", { width: 1440, height: 900 }]];
  for (const [group, viewport] of groups) {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce" });
    await signIn(context);
    const page = await context.newPage();
    const fallback = makeHandler({});
    await page.route("**/api/bff/**", async (route) => {
      const target = new URL(route.request().url()).pathname;
      const override = (job.overrides ?? []).find((item) => target.includes(item.path) && route.request().method() === "GET");
      if (override) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(override.body) });
      }
      return fallback(route);
    });
    const record = {
      slug: `${group}-${job.slug}`,
      route: job.route,
      viewport: `${viewport.width}x${viewport.height}@2x`,
      file: `${group}/${job.slug}.png`,
      state_confirmed: false,
      normal_state_leaked: false,
      canonical_shell: false,
      h1: null,
      overflow_px: null,
    };
    try {
      await page.goto(`${BASE}${job.route}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
      await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
      await page.waitForTimeout(1600);
      const body = await page.locator(job.scope ?? "body").first().innerText();
      record.state_confirmed = job.expect.test(body);
      record.normal_state_leaked = Boolean(job.reject && job.reject.test(body));
      record.canonical_shell = await page.locator('aside[aria-label="Primary navigation"]').count() > 0;
      record.h1 = (await page.locator("h1").first().textContent().catch(() => null))?.trim() ?? null;
      record.overflow_px = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      await page.screenshot({ path: path.join(outDir, group, `${job.slug}.png`) });
    } catch (error) {
      record.error = String(error?.message || error).slice(0, 300);
    } finally {
      await browser.close();
    }
    manifest.push(record);
    const verdict = record.state_confirmed && !record.normal_state_leaked ? "OK  " : "MISS";
    console.log(`${verdict} ${record.slug} h1="${record.h1 ?? ""}" overflow=${record.overflow_px}px ${record.error ?? ""}`);
  }
}

fs.writeFileSync(path.join(outDir, "manifest-pass7.json"), JSON.stringify({
  captured_at: new Date().toISOString(),
  implementation: IMPL_SHA,
  worktree_dirty: IMPL_DIRTY,
  base: BASE,
  frames: manifest,
}, null, 2));
console.log(`\n${manifest.filter((f) => f.state_confirmed && !f.normal_state_leaked).length}/${manifest.length} frames confirmed`);
