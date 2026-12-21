/**
 * Chart of accounts screen check — /dashboard/settings/accounting
 *
 * Verifies the behaviour the Stitch migration must not lose, on a production
 * build: the list renders the contract records, search and the inactive filter
 * act on real rows, the inline editor opens with focus in the first field, and
 * the layout holds at desktop and mobile widths without horizontal overflow.
 *
 * Fixture-backed UI verification only — it proves the screen behaves, not that
 * the backend accepted a write.
 *
 * Usage: node tests/visual/accounting-check.mjs [--base=http://127.0.0.1:3167]
 * Exit code 0 = every assertion held.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { bffRoutes, sessionScript, workspaceId } from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, "../..");
const require = createRequire(path.join(frontendRoot, "package.json"));
const { chromium } = require("@playwright/test");

const base = (process.argv.find((arg) => arg.startsWith("--base=")) ?? "--base=http://127.0.0.1:3167").slice(7);
const route = "/dashboard/settings/accounting";

const failures = [];
function check(label, condition, detail) {
  if (condition) console.log(`ok   ${label}`);
  else {
    failures.push(`${label} — ${detail}`);
    console.log(`FAIL ${label} — ${detail}`);
  }
}

/* A chart with an inactive account and a header-only account, so both filters
   and both status pills are exercised. */
const ACCOUNTS = [
  { id: "acct-1", account_code: "5120-00", account_name: "Industrial Supplies", account_type: "expense", account_subtype: "cogs_direct_materials", is_active: true, is_postable: true },
  { id: "acct-2", account_code: "6100-00", account_name: "Software & Subscriptions", account_type: "expense", account_subtype: "operating_expense", is_active: true, is_postable: true },
  { id: "acct-3", account_code: "6999-00", account_name: "Suspense — awaiting coding", account_type: "liability", account_subtype: null, is_active: true, is_postable: false },
  { id: "acct-4", account_code: "6400-00", account_name: "Legacy Marketing", account_type: "expense", account_subtype: null, is_active: false, is_postable: true },
];

async function openScreen(browser, viewport) {
  const context = await browser.newContext({
    viewport,
    locale: "en-GB",
    timezoneId: "Europe/London",
    reducedMotion: "reduce",
  });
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
  const handlers = bffRoutes({ permissions: ["ap:approve", "ap:pay", "settings:update"], accounts: true });
  await page.route("**/api/bff/**", async (routeHandler) => {
    const url = new URL(routeHandler.request().url());
    if (url.pathname.endsWith("/ap/chart-of-accounts")) {
      return routeHandler.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ACCOUNTS) });
    }
    return handlers(routeHandler);
  });
  await page.goto(`${base}${route}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  return { context, page };
}

const bodyRows = (page) => page.locator("table tbody tr");
const rowCodes = async (page) =>
  (await bodyRows(page).allTextContents()).map((text) => text.match(/\d{4}-\d{2}/)?.[0] ?? "");

async function main() {
  const browser = await chromium.launch();

  /* ---- desktop behaviour ---------------------------------------------------- */
  {
    const { context, page } = await openScreen(browser, { width: 1440, height: 1200 });

    check("one h1 names the page", (await page.locator("h1").count()) === 1, `found ${await page.locator("h1").count()}`);
    check("h1 reads General Settings", (await page.locator("h1").innerText()).trim() === "General Settings", await page.locator("h1").innerText());

    check("table has an accessible caption", (await page.locator("table caption").count()) === 1, "no <caption>");
    check("inactive account is hidden by default", !(await rowCodes(page)).includes("6400-00"), (await rowCodes(page)).join(","));
    check("active accounts render", (await rowCodes(page)).join(",") === "5120-00,6100-00,6999-00", (await rowCodes(page)).join(","));

    const rowText = async (needle) => (await page.locator("table tbody tr", { hasText: needle }).first().innerText()).replace(/\s+/g, " ");
    check("header-only account is labelled", (await rowText("Suspense")).includes("HEADER ONLY"), await rowText("Suspense"));
    check("counter line matches the records", (await page.getByText("3 active · 2 postable").count()) === 1, "counter text missing");

    await page.getByLabel("Search chart of accounts").fill("market");
    await page.waitForTimeout(200);
    check("search with an inactive result still hides it", (await bodyRows(page).count()) === 0, `${await bodyRows(page).count()} rows`);

    await page.getByRole("button", { name: /View all 4 accounts/ }).click();
    await page.waitForTimeout(200);
    check("show-all reveals the inactive account", (await rowCodes(page)).includes("6400-00"), (await rowCodes(page)).join(","));
    check("inactive account keeps its status pill", (await rowText("Legacy Marketing")).includes("INACTIVE"), await rowText("Legacy Marketing"));

    await page.getByLabel("Search chart of accounts").fill("6100");
    await page.waitForTimeout(200);
    check("search by code narrows to one row", (await rowCodes(page)).join(",") === "6100-00", (await rowCodes(page)).join(","));
    await page.getByLabel("Search chart of accounts").fill("");
    await page.waitForTimeout(200);

    /* The editor is the management surface the frame's primary action opens. */
    await page.getByRole("button", { name: /Manage Chart of Accounts/ }).click();
    await page.waitForTimeout(300);
    check("editor opens", (await page.locator("#account-editor-title").count()) === 1, "editor not rendered");
    check(
      "focus moves into the first editor field",
      (await page.evaluate(() => document.activeElement?.getAttribute("placeholder"))) === "6100",
      String(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))),
    );
    await page.getByRole("button", { name: "Close account form" }).click();
    await page.waitForTimeout(200);
    check("editor closes", (await page.locator("#account-editor-title").count()) === 0, "editor still rendered");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    check("desktop has no horizontal overflow", overflow === false, "document scrolls sideways");

    await context.close();
  }

  /* ---- mobile layout -------------------------------------------------------- */
  {
    const { context, page } = await openScreen(browser, { width: 390, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    check("390px has no horizontal overflow", overflow === false, "document scrolls sideways");

    const subNavVisible = await page.getByRole("navigation", { name: "Settings Sections" }).isVisible();
    check("settings sub-navigation is reachable on mobile", subNavVisible, "sub-nav not visible");

    const labelled = await page.evaluate(() =>
      [...document.querySelectorAll("input, select")].every(
        (field) => field.getAttribute("aria-label") || field.closest("label") || field.id,
      ),
    );
    check("every field on mobile has a label", labelled, "an unlabelled field is rendered");

    await context.close();
  }

  await browser.close();

  if (failures.length) {
    console.error(`\n${failures.length} assertion(s) failed`);
    process.exitCode = 1;
  } else {
    console.log("\nall accounting assertions held");
  }
}

await main();
