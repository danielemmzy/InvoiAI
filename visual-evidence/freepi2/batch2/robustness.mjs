/**
 * Batch 2 — malformed-payload robustness sweep for FreePi 2's owned routes.
 *
 * Break-UI principle: the worst case is not ugly data, it is a payload of the
 * wrong shape. Each route is rendered while the BFF answers nonsense, and the
 * only acceptable outcomes are "renders" or "reports unreadable" — never a
 * TypeError in the error boundary. Deterministic; no backend, no providers.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire("/tmp/freepi2/frontend/");
const { chromium } = require("@playwright/test");
const { WORKSPACE_ID } = await import("/tmp/freepi2/visual-evidence/freepi2/harness/fixtures.mjs");

const BASE = "http://127.0.0.1:3100";
const ROUTES = [
  ["suppliers-directory", "/dashboard/vendors"],
  ["supplier-profile", "/dashboard/vendors/v-overview"],
  ["po-hub", "/dashboard/purchase-orders"],
  ["po-detail", "/dashboard/purchase-orders/po-99412"],
  ["goods-receipt-register", "/dashboard/purchase-orders?view=receipts"],
  ["document-intake", "/dashboard/upload"],
  ["documents-history", "/dashboard/history"],
  ["batch-upload", "/dashboard/upload/batch"],
  ["batch-diagnostics", "/dashboard/upload/batch/diagnostics"],
  ["document-workbench", "/dashboard/document/doc-1"],
  ["document-ap-processing", "/dashboard/document/doc-1/ap-processing"],
];

/** Payloads a real contract violation can actually produce. */
const SHAPES = {
  empty: () => null,
  strings_not_objects: () => "unexpected",
  objects_missing_every_field: () => ({}),
  list_of_nulls: () => [null, null],
  wrong_types: () => ({ items: "nope", total: "many", data: 7, page: null }),
};

async function signIn(context) {
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: BASE }]);
  return context.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: { user: { id: "local-user", email: "owner@northwind.example" }, isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Northwind Trading Ltd", type: "business" } },
      version: 3,
    }));
  }, { workspace: WORKSPACE_ID });
}

const browser = await chromium.launch();
const results = [];
for (const [slug, route] of ROUTES) {
  for (const [shapeName, body] of Object.entries(SHAPES)) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await signIn(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    page.on("console", (m) => { if (m.type() === "error" && /TypeError|Cannot read/.test(m.text())) errors.push(m.text().slice(0, 160)); });
    await page.route("**/api/bff/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) }));
    await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2600); // let query retries settle so the state we classify is the settled one
    const { h1, url, text, rows } = await page.evaluate(() => ({
      h1: (document.querySelector("h1")?.textContent || "").trim().slice(0, 48),
      url: location.pathname,
      text: (document.querySelector("main")?.innerText || "").replace(/\s+/g, " ").slice(0, 4000),
      rows: document.querySelectorAll("main tbody tr, main [role=row], main li").length,
    }));
    // "No crash" is not the standard. A wrong-shaped answer may only end as an
    // *unreadable* state; it must never be presented as the customer's lucky day
    // ("no suppliers yet") or as confirmed data. Classify what was rendered.
    const outcome = /could not be displayed/i.test(h1)
      ? "error-boundary"
      : /permission denied|no permission|not permitted/i.test(text)
        ? "denied"
        : /could not be read|cannot be read|unreadable|unable to load|could not be loaded|failed to load|unsupported format|could not be retrieved|could not load|retrieval failed|failed to retrieve|unavailable/i.test(text)
          ? "unreadable"
          : /loading/i.test(text) && rows === 0
            ? "loading"
            : rows > 0
              ? "populated"
              : /\bno\b[^.]{0,40}\b(available|yet|found|match)/i.test(text)
                ? "empty-claim"
                : "neutral";
    // Authentication must actually hold, otherwise "no crash" would only mean
    // 55 renders of the login page and would prove nothing.
    const unauthenticated = url.startsWith("/login");
    const crashed = /could not be displayed/i.test(h1) || errors.length > 0;
    results.push({ slug, route, shape: shapeName, h1, url, unauthenticated, crashed, outcome, renderedRows: rows, errors });
    await context.close();
  }
}
await browser.close();

const unauthenticated = results.filter((r) => r.unauthenticated);
const out = "/tmp/freepi2/visual-evidence/freepi2/batch2/robustness-receipt.json";
fs.writeFileSync(out, JSON.stringify({
  base: BASE,
  total: results.length,
  unauthenticated: unauthenticated.length,
  failures: results.filter((r) => r.crashed),
  outcomes: results.reduce((acc, r) => ({ ...acc, [r.outcome]: (acc[r.outcome] ?? 0) + 1 }), {}),
  rows: results,
}, null, 2));
console.log(`checked ${results.length} route x shape combinations`);
console.log(`unauthenticated (login redirect): ${unauthenticated.length}`);
for (const r of unauthenticated.slice(0, 3)) console.log(`  ! ${r.slug} ${r.shape} -> ${r.url}`);
const byOutcome = results.reduce((acc, r) => {
  (acc[r.outcome] ??= []).push(`${r.slug}/${r.shape}`);
  return acc;
}, {});
console.log("outcomes:");
for (const [outcome, entries] of Object.entries(byOutcome).sort()) {
  console.log(`  ${outcome.padEnd(15)} ${String(entries.length).padStart(2)}`);
}
const bad = results.filter((r) => r.crashed);
console.log(`crashes: ${bad.length}`);
for (const r of bad) console.log(`  ${r.shape.padEnd(26)} ${r.slug}  ${r.h1}  ${r.errors[0] ?? ""}`);
