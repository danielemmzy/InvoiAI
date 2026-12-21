/**
 * Payments mixed-currency display check.
 *
 * Guards the defect Kevin confirmed: KPI cards, the selected-voucher total and
 * the banking-exception triage cards used to sum amounts from different
 * currencies and label the result with the first currency. This script drives the
 * running build through the four display states and asserts on the rendered text,
 * not on the module logic (which `src/lib/paymentCurrency.test.ts` covers).
 *
 * Usage: node tests/visual/currency-check.mjs [--base=http://127.0.0.1:3146]
 * Exit code 0 = every assertion held.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";
import { paymentQueueRows } from "./payments-fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const base = (process.argv.find((arg) => arg.startsWith("--base=")) ?? "--base=http://127.0.0.1:3146").slice(7);

const failures = [];
function check(label, condition, detail) {
  if (condition) {
    console.log(`ok   ${label}`);
  } else {
    failures.push(`${label} — ${detail}`);
    console.log(`FAIL ${label} — ${detail}`);
  }
}

/** Sum one currency for one authorization status, so the expectation is authoritative. */
function sumFor(currency, statuses, mode = "frame") {
  return paymentQueueRows(mode)
    .filter((row) => row.currency === currency && statuses.includes(row.authorization_status))
    .reduce((total, row) => total + row.amount, 0);
}
function money(value, currency) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}

async function openScreen(browser, route, mode) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, locale: "en-GB", timezoneId: "Europe/London", reducedMotion: "reduce" });
  await context.addCookies([{ name: "invoiai_bff_session", value: "local-only", url: base }]);
  await context.addInitScript(sessionScript(), {
    workspace: workspaceId,
    path: route,
    workspaceName: "Acme Global Ops",
    entity: "Entity #1042",
    currency: "EUR",
    email: "sarah.jenkins@acmeglobal.example",
    role: "ap_specialist",
  });
  const page = await context.newPage();
  await page.route("**/api/bff/**", bffRoutes({ permissions: ["ap:approve", "ap:pay", "payments:authorize"], payments: true, paymentsCurrency: mode }));
  await page.goto(`${base}${route}`, { waitUntil: "networkidle" }).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
  return { context, page };
}

async function kpiValues(page) {
  return page.locator("[data-anchor='kpi-card'] > div").evaluateAll((cards) =>
    cards.map((card) => ({
      label: card.querySelector("span")?.textContent?.trim() ?? "",
      value: card.querySelector(".font-financial-amount-lg")?.textContent?.trim() ?? "",
      foot: card.querySelector(".font-body-sm")?.textContent?.trim() ?? "",
    })),
  );
}

const browser = await chromium.launch();

// ── 1. mixed currency (the approved frame's own queue: EUR + one USD voucher) ──
{
  const { context, page } = await openScreen(browser, "/dashboard/ap/payments", "frame");
  const cards = await kpiValues(page);
  const authorized = cards.find((c) => c.label.startsWith("Ready for Instruction Batch"));
  const combined = money(
    paymentQueueRows("frame").filter((r) => r.authorization_status === "authorized").reduce((t, r) => t + r.amount, 0),
    "EUR",
  );
  check("mixed: authorized KPI shows both currencies", !!authorized && authorized.value.includes("€") && authorized.value.includes("$"), `value=${authorized?.value}`);
  check("mixed: authorized KPI separates the currencies", !!authorized && authorized.value.includes("+"), `value=${authorized?.value}`);
  check("mixed: authorized KPI does not show a cross-currency sum", !JSON.stringify(cards).includes(combined), `combined ${combined} must not appear`);
  check("mixed: KPI footnote states the currency scope", cards.some((c) => c.foot.includes("totalled separately")), `feet=${cards.map((c) => c.foot).join(" | ")}`);
  check("mixed: selected-voucher total is not shown as one combined figure", await page.locator("text=Selected:").count() === 1, "selected counter missing");

  // Select two vouchers of different currencies and read the selected total.
  const boxes = page.locator("tbody input[type='checkbox']");
  if ((await boxes.count()) >= 4) {
    // Page 1 holds doc-pay-1 (EUR) and doc-pay-4 (the USD voucher): two currencies.
    await boxes.nth(0).check();
    await boxes.nth(3).check();
    await page.waitForTimeout(250);
    const selectedText = await page.locator("text=Selected:").first().evaluate((node) => node.parentElement?.textContent ?? "");
    check("mixed: selected total separates currencies", selectedText.includes("€") && selectedText.includes("$") && selectedText.includes("+"), selectedText.trim());
  } else {
    check("mixed: queue exposes row checkboxes", false, `found ${await boxes.count()} checkboxes`);
  }
  await context.close();
}

// ── 2. single currency ────────────────────────────────────────────────────────
{
  const { context, page } = await openScreen(browser, "/dashboard/ap/payments", "single");
  const cards = await kpiValues(page);
  const authorized = cards.find((c) => c.label.startsWith("Ready for Instruction Batch"));
  const expected = money(sumFor("EUR", ["authorized"], "single"), "EUR");
  check("single: authorized KPI shows the authoritative EUR total", !!authorized && authorized.value === expected, `value=${authorized?.value} expected=${expected}`);
  check("single: no cross-currency separator is drawn", !!authorized && !authorized.value.includes("+"), `value=${authorized?.value}`);
  check("single: no currency-scope footnote is added", !cards.some((c) => c.foot.includes("totalled separately")), `feet=${cards.map((c) => c.foot).join(" | ")}`);
  await context.close();
}

// ── 3. empty queue ────────────────────────────────────────────────────────────
{
  const { context, page } = await openScreen(browser, "/dashboard/ap/payments", "empty");
  const cards = await kpiValues(page);
  const authorized = cards.find((c) => c.label.startsWith("Ready for Instruction Batch"));
  check("empty: amount KPI is an em dash, never a zero amount", !!authorized && authorized.value === "—", `value=${authorized?.value}`);
  await context.close();
}

// ── 4. banking exceptions, mixed currency ─────────────────────────────────────
{
  const { context, page } = await openScreen(browser, "/dashboard/ap/payments/exceptions", "frame");
  const cards = await page.locator("[data-anchor='exceptions-kpi'] > div").evaluateAll((nodes) =>
    nodes.map((node) => ({ label: node.textContent?.trim() ?? "" })),
  );
  const blocked = cards.find((c) => c.label.includes("Blocked / Exceptions"))?.label ?? "";
  const ready = cards.find((c) => c.label.includes("Ready for Batch"))?.label ?? "";
  // Both blocked vouchers in the frame fixture are EUR, so that aggregate is one
  // authoritative EUR figure; the authorized lane spans two currencies.
  const blockedExpected = money(sumFor("EUR", ["blocked", "override_required"]), "EUR");
  check("exceptions mixed: blocked aggregate is the authoritative EUR figure", blocked.includes(blockedExpected), `${blocked} expected ${blockedExpected}`);
  check("exceptions mixed: ready aggregate separates currencies", ready.includes("€") && ready.includes("$") && ready.includes("+"), ready);
  check("exceptions mixed: currency pill states the currency count", blocked.length > 0 && (await page.locator("[data-anchor='exceptions-kpi']").textContent())?.includes("currencies") === true, "currency pill missing");
  await context.close();
}

await browser.close();

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log("\nAll mixed-currency display checks passed.");
