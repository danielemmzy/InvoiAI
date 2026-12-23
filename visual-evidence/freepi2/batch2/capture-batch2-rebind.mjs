/**
 * B2-C04 — rebind the five affected Batch 2 frames to an accessible, hashed manifest.
 *
 * The pass 7 frames were captured into paths the repository ignores, so a committed
 * manifest pointed at files nobody else could fetch. This script captures the same five
 * states again into a tracked evidence folder and records, for every frame:
 *
 *   implementation SHA · worktree clean state · production BUILD_ID · route · fixture
 *   identity (fixtures.mjs SHA-256) · viewport · device pixel ratio · browser version ·
 *   OS · locale · timezone · capture script SHA-256 · Node version · PNG SHA-256 · bytes
 *
 * Usage: node visual-evidence/freepi2/batch2/capture-batch2-rebind.mjs <port> <outputDir>
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2-batch3/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outDir = process.argv[3] || "visual-evidence/freepi2/batch2/evidence";
const BASE = `http://127.0.0.1:${port}`;
const REPO = "/tmp/freepi2-batch3";

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const fileSha = (file) => sha256(fs.readFileSync(file));

const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: REPO }).toString().trim();
const IMPL_DIRTY = execSync("git status --porcelain", { cwd: REPO }).toString().trim().length > 0;
const BUILD_ID = fs.existsSync(path.join(REPO, "frontend/.next/BUILD_ID"))
  ? fs.readFileSync(path.join(REPO, "frontend/.next/BUILD_ID"), "utf8").trim()
  : null;
const FIXTURES_SHA = fileSha(path.join(REPO, "visual-evidence/freepi2/harness/fixtures.mjs"));
const SCRIPT_SHA = fileSha(new URL(import.meta.url).pathname);

fs.mkdirSync(path.join(outDir, "frames"), { recursive: true });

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
    fixture: "statement with null currency and null totals",
    scope: '[role="dialog"]',
    expect: /Currency not returned/i,
    reject: /Currency: USD|\$0\.00/,
    both: true,
  },
  {
    slug: "statement-modal-subledger-gap",
    route: "/dashboard/vendors?state=statement",
    overrides: [],
    fixture: "harness statement fixture (GBP, one recent invoice)",
    expect: /Not returned by this contract/i,
    reject: /£1,234\.57[\s\S]*£1,234\.57/,
  },
  {
    slug: "ap-processing-approval-history-partial",
    route: "/dashboard/document/doc-1/ap-processing",
    overrides: [{ path: "/approvals/document/", body: malformedHistory }],
    fixture: "approval history with one readable and one malformed workflow",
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

const frames = [];

for (const job of JOBS) {
  const groups = job.both
    ? [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]
    : [["desktop", { width: 1440, height: 900 }]];
  for (const [group, viewport] of groups) {
    const browser = await chromium.launch();
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      locale: "en-US",
      timezoneId: "UTC",
    });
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
    const file = `frames/${group}-${job.slug}.png`;
    const record = {
      slug: `${group}-${job.slug}`,
      route: job.route,
      fixture: job.fixture,
      viewport: `${viewport.width}x${viewport.height}`,
      device_pixel_ratio: 2,
      locale: "en-US",
      timezone: "UTC",
      reduced_motion: "reduce",
      file,
      state_confirmed: false,
      normal_state_leaked: false,
      canonical_shell: false,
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
      record.overflow_px = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      const target = path.join(outDir, file);
      await page.screenshot({ path: target });
      const bytes = fs.readFileSync(target);
      record.sha256 = sha256(bytes);
      record.bytes = bytes.length;
      record.browser = `Chromium ${browser.version()}`;
    } catch (error) {
      record.error = String(error?.message || error).slice(0, 300);
    } finally {
      await browser.close();
    }
    frames.push(record);
    const verdict = record.state_confirmed && !record.normal_state_leaked && record.overflow_px === 0 ? "OK  " : "MISS";
    console.log(`${verdict} ${record.slug} overflow=${record.overflow_px}px sha256=${(record.sha256 || "").slice(0, 12)}…`);
  }
}

fs.writeFileSync(path.join(outDir, "batch2-rebound-manifest.json"), JSON.stringify({
  captured_at: new Date().toISOString(),
  implementation_sha: IMPL_SHA,
  worktree_dirty_at_capture: IMPL_DIRTY,
  production_build_id: BUILD_ID,
  fixture_module_sha256: FIXTURES_SHA,
  capture_script: "visual-evidence/freepi2/batch2/capture-batch2-rebind.mjs",
  capture_script_sha256: SCRIPT_SHA,
  node_version: process.version,
  os: `${os.platform()} ${os.release()} ${os.arch()}`,
  server: BASE,
  frames,
}, null, 2));
console.log(`\n${frames.filter((f) => f.state_confirmed && !f.normal_state_leaked).length}/${frames.length} frames confirmed`);
