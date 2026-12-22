/**
 * Batch 2 — the states that are decided, not merely rendered.
 *
 * The 30 route frames are all normal states. Pass 2 fixed a whole class of defect where an unreadable
 * answer became a financially confident zero ("0 suppliers", "$0.00 committed", "0 GRNs"); that fix
 * has unit and lane cover but no photographs, so a reviewer cannot see what "counts unavailable"
 * actually looks like. This script photographs each of those states on its real route, with the
 * failure injected at the API boundary.
 *
 * Every frame is checked for the thing it claims: a state frame that renders the *normal* screen is
 * a failure here, not a pass.
 *
 * Usage: node batch2/capture-states.mjs <port> <outputDir>
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outDir = process.argv[3] || "visual-evidence/freepi2/batch2/after-canonical-shell/states";
const BASE = `http://127.0.0.1:${port}`;
const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: "/tmp/freepi2" }).toString().trim();
const IMPL_DIRTY = execSync("git status --porcelain", { cwd: "/tmp/freepi2" }).toString().trim().length > 0;

fs.mkdirSync(path.join(outDir, "desktop"), { recursive: true });
fs.mkdirSync(path.join(outDir, "mobile"), { recursive: true });

/**
 * `handler` options go to the fixture factory; `expect` is the copy that proves the state, and
 * `reject` is copy that would prove the screen lied (it rendered the normal state anyway).
 */
const JOBS = [
  {
    slug: "supplier-directory-unreadable",
    route: "/dashboard/vendors",
    handler: { failPaths: [{ path: "/vendors", method: "GET" }] },
    expect: /Supplier counts unavailable|Unable to load suppliers/i,
    reject: /0 Active Vendors/i,
    both: true,
  },
  {
    slug: "po-hub-unreadable",
    route: "/dashboard/purchase-orders",
    handler: { failPaths: [{ path: "/purchase-orders", method: "GET" }] },
    expect: /totals unavailable|Unable to load purchase orders/i,
    reject: /\$0\.00 Committed Value/i,
    both: true,
  },
  {
    slug: "goods-receipt-register-unreadable",
    route: "/dashboard/purchase-orders?view=receipts",
    handler: { failPaths: [{ path: "/ap/matching/receipts/", method: "GET" }] },
    expect: /not a confirmation that no receipts exist|could not be read/i,
    reject: /^0 Total GRNs$/m,
    both: true,
  },
  {
    slug: "po-detail-permission-denied",
    route: "/dashboard/purchase-orders/denied",
    expect: /not authorized|permission|denied/i,
    both: true,
  },
  {
    slug: "po-detail-unreadable",
    route: "/dashboard/purchase-orders/failure",
    expect: /Unable to load purchase order|unavailable|could not be read/i,
  },
  {
    slug: "supplier-profile-not-found",
    route: "/dashboard/vendors/missing",
    expect: /not found|no longer|unavailable/i,
  },
  {
    slug: "supplier-profile-denied",
    route: "/dashboard/vendors/denied",
    expect: /not authorized|permission|denied/i,
  },
  {
    slug: "documents-history-unreadable",
    route: "/dashboard/history",
    handler: { failPaths: [{ path: "/ap/dashboard/invoices", method: "GET" }] },
    expect: /Unable to load invoices|could not be read/i,
  },
  {
    slug: "document-intake-plan-limits-unreadable",
    route: "/dashboard/upload",
    handler: { failPaths: [{ path: "/billing/plans", method: "GET" }] },
    expect: /plan limits unavailable|Unable to load/i,
  },
  {
    slug: "document-ap-processing-status-unreadable",
    route: "/dashboard/document/doc-1/ap-processing",
    handler: { failPaths: [{ path: "/ap/documents/", method: "GET" }] },
    expect: /Status refresh failed|could not be read|unavailable/i,
  },
  {
    slug: "goods-receipt-submission-failed",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    job: "receipt",
    handler: { variant: "receipt-fail" },
    expect: /not confirmed|failed|could not|retry/i,
  },
  // The recovery surface Kevin's finding is about: an unresolved attempt must offer a
  // read and no second financial mutation, and the frame must prove that by the
  // absence of a replay control.
  {
    slug: "goods-receipt-unresolved-held",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    job: "receipt",
    handler: { variant: "receipt-uncertain" },
    expect: /could not confirm whether this receipt was saved|still unresolved/i,
    reject: /Record again|Record receipt$|Goods receipt .* recorded/i,
    both: true,
  },
  // The source document: the real invoice PDF, or the honest "open the file" state when
  // the browser has no inline PDF viewer. Never a blank frame and never JSON.
  {
    slug: "document-review-source-preview",
    route: "/dashboard/document/doc-1",
    job: "preview",
    handler: {},
    expect: /Open the invoice document|Open invoice PDF|INV-2025-8841/i,
    reject: /Preview is not a document|\[\]/,
    both: true,
  },
  {
    slug: "document-manual-keying-preview",
    route: "/dashboard/document/doc-1/manual",
    handler: {},
    expect: /Open the invoice document|Open invoice PDF|Authorized source document/i,
    reject: /Preview is not a document/,
    both: true,
  },
];

async function signIn(context, { refuseStorage = false } = {}) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  return context.addInitScript(({ workspace, refuse }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "owner@northwind.example" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" },
      },
      version: 3,
    }));
    if (refuse) {
      // A browser that cannot persist the receipt attempt must refuse to send it.
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (String(key).includes("receipt") || String(key).includes("attempt")) throw new Error("storage refused");
        return original.call(this, key, value);
      };
    }
  }, { workspace: WORKSPACE_ID, refuse: refuseStorage });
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
    await page.route("**/api/bff/**", makeHandler(job.handler ?? {}));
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
      await page.waitForTimeout(1400);
      if (job.job === "preview") {
        await page.getByRole("button", { name: /View source document/i }).first().click().catch(() => {});
        await page.waitForTimeout(2500);
      }
      if (job.job === "receipt") {
        await page.getByRole("button", { name: /Record receipt/i }).first().click().catch(() => {});
        await page.waitForTimeout(700);
        await page.getByRole("button", { name: /^Record receipt$/ }).last().click().catch(() => {});
        await page.waitForTimeout(1600);
      }
      const body = await page.locator("body").innerText();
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
    console.log(`${verdict} ${record.slug} h1="${record.h1 ?? ""}" ${record.error ?? ""}`);
  }
}

fs.writeFileSync(path.join(outDir, "manifest-states.json"), JSON.stringify({
  captured_at: new Date().toISOString(),
  implementation: IMPL_SHA,
  worktree_dirty: IMPL_DIRTY,
  base: BASE,
  frames: manifest,
}, null, 2));
console.log(`\n${manifest.filter((f) => f.state_confirmed && !f.normal_state_leaked).length}/${manifest.length} state frames confirmed`);
