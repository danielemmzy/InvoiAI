/**
 * Batch 2 — the interaction frames: the dialogs and drawers the principal screens own.
 *
 * The 30 principal frames photograph routes. Nine of the ten interaction surfaces only exist after
 * a decision (a "View Hold", a row click, a "Record receipt"), so they were implemented, reviewed
 * and shipped without ever being photographed. This script reaches each one the way a user does,
 * checks a marker that proves it is really open, and saves the frame at both compositions.
 *
 * Usage: node batch2/capture-dialogs.mjs <port> <outputDir>
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler, WORKSPACE_ID } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outDir = process.argv[3] || "visual-evidence/freepi2/batch2/after-canonical-shell/dialogs";
const BASE = `http://127.0.0.1:${port}`;
const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: "/tmp/freepi2" }).toString().trim();
const IMPL_DIRTY = execSync("git status --porcelain", { cwd: "/tmp/freepi2" }).toString().trim().length > 0;

fs.mkdirSync(path.join(outDir, "desktop"), { recursive: true });
fs.mkdirSync(path.join(outDir, "mobile"), { recursive: true });

/**
 * Each job: the route, the user action that opens the surface, and a marker proving it opened.
 * `open` receives the page and does the minimum a user would.
 */
const JOBS = [
  {
    slug: "supplier-inspection-panel",
    route: "/dashboard/vendors",
    open: async (page) => page.locator("tbody tr").first().click(),
    // The inspection surface is an inline panel beside the register, not an overlay.
    probe: "text=Governance & Match Rules",
    marker: /Governance & Match Rules/i,
  },
  {
    slug: "blocked-vendor-drawer",
    route: "/dashboard/vendors",
    probe: '[role="dialog"][aria-label="Supplier profile and compliance hold"]',
    open: async (page) => {
      const holds = page.getByRole("button", { name: "View Hold" });
      const count = await holds.count();
      for (let index = 0; index < count; index += 1) {
        await holds.nth(index).scrollIntoViewIfNeeded().catch(() => {});
        await holds.nth(index).click({ timeout: 4000 }).catch(async () => {
          await holds.nth(index).click({ force: true }).catch(() => {});
        });
        if (await page.locator('[role="dialog"][aria-label="Supplier profile and compliance hold"]').first().isVisible().catch(() => false)) return;
      }
    },
    marker: /Compliance hold|Payment hold|Hold active|Unblock/i,
  },
  {
    slug: "document-request-drawer",
    route: "/dashboard/vendors/v-apex?state=documents",
    open: async () => {},
    marker: /Vendor Document Requests/i,
  },
  {
    slug: "credit-create-dialog",
    route: "/dashboard/vendors/v-apex",
    open: async (page) => {
      const buttons = page.getByRole("button", { name: /Record (supplier )?credit/i });
      const count = await buttons.count();
      for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index);
        await button.scrollIntoViewIfNeeded().catch(() => {});
        await button.click({ timeout: 4000 }).catch(async () => {
          // The fixed mobile bottom navigation sits over the last page action; a capture only
          // needs the surface, so the click is forced rather than the frame abandoned.
          await button.click({ force: true }).catch(() => {});
        });
        if (await page.getByText(/Credit note number/i).first().isVisible().catch(() => false)) return;
      }
    },
    probe: "text=Credit note number",
    marker: /Credit note number|Record supplier credit|New supplier credit/i,
  },
  {
    slug: "credit-apply-dialog",
    route: "/dashboard/vendors/v-apex?state=apply-credit",
    open: async () => {},
    marker: /Apply credit|invoice/i,
  },
  {
    slug: "credit-cancel-dialog",
    route: "/dashboard/vendors/v-apex?state=cancel-credit",
    open: async () => {},
    marker: /Cancel credit|reason/i,
  },
  {
    slug: "credit-events-drawer",
    route: "/dashboard/vendors/v-apex?state=credit-events",
    open: async () => {},
    marker: /Credit Events/i,
  },
  {
    slug: "record-goods-receipt-modal",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    open: async (page) => page.getByRole("button", { name: /Record receipt/i }).first().click(),
    marker: /Record goods receipt|Quantity received|Receive/i,
  },
  {
    slug: "po-audit-dialog",
    route: "/dashboard/purchase-orders/po-99412?state=populated",
    probe: '[aria-label="Audit history"]',
    open: async (page) => {
      // The activity rows share one "View" action, so the row is identified by the dialog it opens.
      const views = page.getByRole("button", { name: "View", exact: true });
      const count = await views.count();
      for (let index = count - 1; index >= 0; index -= 1) {
        await views.nth(index).click({ timeout: 4000 }).catch(() => {});
        if (await page.locator('[aria-label="Audit history"]').first().isVisible().catch(() => false)) {
          return;
        }
      }
    },
    marker: /Audit history/i,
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

/**
 * Surfaces that a composition does not own. Recorded, never photographed: a frame of a screen
 * without the action would only prove the action is missing.
 */
const NOT_IN_COMPOSITION = [
  {
    slug: "mobile-credit-create-dialog",
    viewport: "390x844@2x",
    reason:
      "The narrow supplier-profile composition has no credit-creation action (measured: 0 buttons matching " +
      "'Record supplier credit' at 390x844), while the desktop composition has two. Creating a credit on a " +
      "phone is therefore unsupported, not merely uncaptured; adding the control would be inventing a mobile " +
      "design the Product Owner has not approved (B2-DESIGN-05).",
  },
];

for (const job of JOBS) {
  for (const [group, viewport] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    if (NOT_IN_COMPOSITION.some((entry) => entry.slug === `${group}-${job.slug}`)) {
      console.log(`SKIP ${group}-${job.slug} (not in this composition)`);
      continue;
    }
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce" });
    await signIn(context);
    const page = await context.newPage();
    await page.route("**/api/bff/**", makeHandler({}));
    const record = {
      slug: `${group}-${job.slug}`,
      route: job.route,
      viewport: `${viewport.width}x${viewport.height}@2x`,
      file: `${group}/${job.slug}.png`,
      open: false,
      marker: false,
      canonical_shell: false,
      h1: null,
      overflow_px: null,
    };
    try {
      await page.goto(`${BASE}${job.route}`, { waitUntil: "networkidle", timeout: 45000 });
      await page.addStyleTag({ content: "*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}" }).catch(() => {});
      await page.waitForTimeout(600);
      await job.open(page).catch(() => {});
      await page.waitForTimeout(900);
      const body = await page.locator("body").innerText();
      // The surface is open when its own copy is on screen — not when a click resolved.
      record.open = job.probe
        ? await page.locator(job.probe).first().isVisible().catch(() => false)
        : await page.locator('[role="dialog"], [role="menu"], .sp-overlay, .sp-drawer').first().isVisible().catch(() => false);
      record.marker = job.marker.test(body);
      record.h1 = (await page.locator("h1").first().textContent().catch(() => null))?.trim() ?? null;
      record.canonical_shell = await page.locator('aside[aria-label="Primary navigation"]').count() > 0;
      record.legacy_shell = await page.locator("aside.sidebar, .dash-sidebar").count() > 0;
      // The shell is measured, not assumed: the rail and the header are the two values that prove
      // this frame is the canonical application and not a page wearing a different chrome.
      record.rail_px = await page.locator('aside[aria-label="Primary navigation"]').first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().width)).catch(() => null);
      record.header_px = await page.locator("header.sk-topbar").first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().height)).catch(() => null);
      record.overflow_px = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      // A surface that exists below the fold is a frame of a table, not of the surface: bring the
      // thing being photographed into view before the shutter, for every job.
      const subject = job.probe
        ? page.locator(job.probe).first()
        : page.locator('[role="dialog"], .sp-overlay').first();
      await subject.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(outDir, group, `${job.slug}.png`) });
    } catch (error) {
      record.error = String(error?.message || error).slice(0, 300);
    } finally {
      await browser.close();
    }
    manifest.push(record);
    console.log(`${record.open && record.marker ? "OK  " : "MISS"} ${record.slug} ${record.h1 ?? ""} ${record.error ?? ""}`);
  }
}

fs.writeFileSync(path.join(outDir, "manifest-dialogs.json"), JSON.stringify({
  captured_at: new Date().toISOString(),
  base: BASE,
  implementation: IMPL_SHA,
  worktree_dirty: IMPL_DIRTY,
  frames: manifest,
  not_in_composition: NOT_IN_COMPOSITION,
}, null, 2));
console.log(`\n${manifest.filter((f) => f.open && f.marker).length}/${manifest.length} surfaces verified open`);
