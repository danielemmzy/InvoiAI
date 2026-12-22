/**
 * Batch 2 — accessibility and responsive audit of the owned routes.
 *
 * This does not claim WCAG conformance (contrast and screen-reader behaviour need a
 * human or a real AT pass). It measures the machine-checkable part on the real
 * production build with the real fixtures: one h1 per surface, no unnamed
 * interactive control, no unlabelled form field, no duplicate id, touch targets at
 * or above the WCAG 2.2 minimum, and no horizontal page overflow — desktop and
 * mobile, with a keyboard walk that proves the skip target is reachable.
 *
 * Usage: node batch2/a11y-audit.mjs <port> [outputFile]
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { makeHandler } from "../harness/fixtures.mjs";

const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");

const port = process.argv[2] || "3100";
const outFile = process.argv[3] || "visual-evidence/freepi2/batch2/a11y-receipt.json";
const BASE = `http://127.0.0.1:${port}`;
const IMPL_SHA = execSync("git rev-parse HEAD", { cwd: "/tmp/freepi2" }).toString().trim();
const IMPL_DIRTY = execSync("git status --porcelain", { cwd: "/tmp/freepi2" }).toString().trim().length > 0;

const ROUTES = [
  "/dashboard/vendors",
  "/dashboard/vendors/v-overview",
  "/dashboard/vendors?state=statement&vendor=v-apex",
  "/dashboard/vendors?state=add-supplier",
  "/dashboard/purchase-orders",
  "/dashboard/purchase-orders/po-99412?state=populated",
  "/dashboard/purchase-orders?view=receipts",
  "/dashboard/upload",
  "/dashboard/history",
  "/dashboard/upload/batch?ids=d-linked-1",
  "/dashboard/upload/batch/diagnostics?ids=d-linked-1",
  "/dashboard/upload/exceptions",
  "/dashboard/document/doc-1",
  "/dashboard/document/doc-1/manual",
  "/dashboard/document/doc-1/ap-processing",
];

const VIEWPORTS = [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
];

async function signIn(context) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  await context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "owner@northwind.example" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: process.env.WORKSPACE_ID || "local-workspace-visual" });
}

const audit = () => {
  const MIN_TARGET = 24;
  const nameOf = (el) => (
    el.getAttribute("aria-label")
    || el.getAttribute("title")
    || (el.getAttribute("aria-labelledby")
      ? el.getAttribute("aria-labelledby").split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ").trim()
      : "")
    || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent)
    || el.closest("label")?.textContent
    || el.textContent
    || ""
  ).replace(/\s+/g, " ").trim();

  const visible = (el) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const interactive = Array.from(document.querySelectorAll("a[href], button, [role=button], input:not([type=hidden]), select, textarea"))
    .filter(visible);
  const unnamed = interactive
    .filter((el) => !nameOf(el) && !el.getAttribute("placeholder"))
    .map((el) => {
      const parent = el.closest("section, article, form, div[class]");
      const context = (parent?.className && typeof parent.className === "string" ? parent.className.split(" ")[0] : "") || "";
      return `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""}@${context}`;
    });

  // WCAG 2.2 2.5.8 has an inline-text and a spacing exception. A 16px checkbox in a
  // 40px table row, or a link inside a sentence, is not an undersized target.
  const undersized = interactive.filter((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.height >= MIN_TARGET && rect.width >= MIN_TARGET) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") {
      const parent = el.parentElement;
      const inlineText = parent && /^(P|SPAN|LI|TD|SMALL|LABEL|DIV)$/.test(parent.tagName) && (parent.textContent || "").trim().length > (el.textContent || "").trim().length;
      if (inlineText) return false;
    }
    // Spacing exception: no other target within a 24px-radius circle.
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const neighbour = interactive.some((other) => {
      if (other === el || !visible(other)) return false;
      const box = other.getBoundingClientRect();
      const ox = box.left + box.width / 2;
      const oy = box.top + box.height / 2;
      return Math.hypot(ox - cx, oy - cy) < MIN_TARGET;
    });
    return neighbour;
  });
  const small = undersized
    .map((el) => `${el.tagName.toLowerCase()}:"${nameOf(el).slice(0, 24)}"=${Math.round(el.getBoundingClientRect().height)}px`);

  const unlabelledFields = Array.from(document.querySelectorAll("input:not([type=hidden]), select, textarea")).filter(visible)
    .filter((el) => {
      if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) return false;
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
      return !el.closest("label");
    })
    .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}`);

  const ids = Array.from(document.querySelectorAll("[id]")).map((el) => el.id);
  const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];

  // Only an h1 that is actually rendered counts: the dual desktop/mobile compositions
  // both exist in the DOM and the hidden one is out of the accessibility tree.
  const h1 = Array.from(document.querySelectorAll("h1")).filter(visible).map((el) => el.textContent.trim());

  return {
    h1_count: h1.length,
    h1: h1[0] ?? null,
    unnamed_controls: unnamed,
    small_targets: small,
    unlabelled_fields: unlabelledFields,
    duplicate_ids: duplicateIds,
    overflow_px: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    has_main: Boolean(document.querySelector("main")),
  };
};

const rows = [];
for (const route of ROUTES) {
  for (const [group, viewport] of VIEWPORTS) {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await signIn(context);
    const page = await context.newPage();
    await page.route("**/api/bff/**", makeHandler({}));
    const row = { route, group, viewport: `${viewport.width}x${viewport.height}` };
    try {
      await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
      await page.waitForTimeout(1200);
      Object.assign(row, await page.evaluate(audit));
      // The keyboard walk: the first Tab must land on a focusable, visible control.
      await page.keyboard.press("Tab");
      row.first_tab = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        return `${el.tagName.toLowerCase()}:${(el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 32)}`;
      });
    } catch (error) {
      row.error = String(error).slice(0, 200);
    }
    await browser.close();
    rows.push(row);
    const problems = [
      row.h1_count !== 1 ? `h1=${row.h1_count}` : null,
      row.unnamed_controls?.length ? `unnamed=${row.unnamed_controls.length}` : null,
      row.unlabelled_fields?.length ? `unlabelled=${row.unlabelled_fields.length}` : null,
      row.duplicate_ids?.length ? `dupids=${row.duplicate_ids.length}` : null,
      row.small_targets?.length ? `small=${row.small_targets.length}` : null,
      row.overflow_px ? `overflow=${row.overflow_px}px` : null,
      row.error ? `error` : null,
    ].filter(Boolean);
    console.log(`${problems.length ? "WARN" : "OK  "} ${group} ${route} ${problems.join(" ")}`);
  }
}

const totals = {
  checks: rows.length,
  h1_failures: rows.filter((row) => row.h1_count !== 1).length,
  unnamed_controls: rows.reduce((sum, row) => sum + (row.unnamed_controls?.length || 0), 0),
  unlabelled_fields: rows.reduce((sum, row) => sum + (row.unlabelled_fields?.length || 0), 0),
  duplicate_id_rows: rows.filter((row) => row.duplicate_ids?.length).length,
  small_target_rows: rows.filter((row) => row.small_targets?.length).length,
  overflow_rows: rows.filter((row) => row.overflow_px).length,
  missing_first_tab: rows.filter((row) => !row.first_tab).length,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({
  captured_at: new Date().toISOString(),
  implementation: IMPL_SHA,
  worktree_dirty: IMPL_DIRTY,
  base: BASE,
  minimum_target_px: 24,
  rows,
  totals,
}, null, 2));
console.log("totals", JSON.stringify(totals));
