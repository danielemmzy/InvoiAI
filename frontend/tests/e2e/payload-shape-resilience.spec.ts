import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch 2 — the two payload shapes that blanked an owned route.
 *
 * `robustness-receipt.json` recorded 55 combinations of 11 owned routes × 5
 * contract-violation shapes. Two of them threw into the dashboard error
 * boundary: `/dashboard/upload` on a `[null, null]` plan catalog (`entry.id`
 * on null) and `/dashboard/history` on `{ items: "nope" }` (`rows.map`).
 *
 * The rule these checks hold to is not "the route renders". It is: a wrong
 * shape is an *unreadable answer* and must say so, while a real empty register
 * must still be allowed to say "no invoices". Collapsing the first into the
 * second would be a fabricated claim about the customer's data.
 *
 * Fixture-backed (intercepted `/api/bff/**`): these prove the read-boundary and
 * copy contracts, not authenticated staging behaviour.
 */

const WORKSPACE_ID = "local-workspace-visual";
const workspace = { id: WORKSPACE_ID, name: "Northwind Trading Ltd", type: "business", role: "owner" };

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "shape-user", email: "dana.okafor@example.test" },
        isAuthenticated: true,
        activeWorkspace: ws,
      },
      version: 3,
    }));
  }, workspace);
}

async function mockApi(page: Page) {
  const fixturePath = path.resolve(process.cwd(), "../visual-evidence/freepi2/harness/fixtures.mjs");
  const fixtures = (await import(pathToFileURL(fixturePath).href)) as {
    makeHandler: (handler?: Record<string, unknown>) => (route: unknown) => Promise<void>;
  };
  await page.route("**/api/bff/**", fixtures.makeHandler({}));
}

/** Replaces one endpoint with an arbitrary raw body and records page errors. */
async function answerWith(page: Page, pattern: string, body: unknown) {
  await page.route(pattern, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  }));
}

function collectCrashes(page: Page) {
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(String(error.message)));
  page.on("console", (message) => {
    if (message.type() === "error" && /TypeError|Cannot read|is not a function/.test(message.text())) {
      crashes.push(message.text());
    }
  });
  return crashes;
}

test("B2-ROBUST history: wrong-typed invoice envelope is unreadable, never a silent empty register", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  const crashes = collectCrashes(page);
  // The exact recorded shape. Before the fix this threw `rows.map is not a function`.
  await answerWith(page, "**/api/bff/ap/dashboard/invoices*", { items: "nope", total: "many", data: 7, page: null });

  await page.goto("/dashboard/history?view=invoices", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { name: "Documents · intake history", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unable to load invoices" })).toBeVisible();
  // The honest empty state must NOT be used for a payload that never said "none".
  await expect(page.getByRole("heading", { name: "No invoices available" })).toHaveCount(0);
  expect(crashes).toEqual([]);
});

test("B2-ROBUST history: a null invoice answer is unreadable, never an empty register", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  const crashes = collectCrashes(page);
  await answerWith(page, "**/api/bff/ap/dashboard/invoices*", null);

  await page.goto("/dashboard/history?view=invoices", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { name: "Unable to load invoices" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No invoices available" })).toHaveCount(0);
  expect(crashes).toEqual([]);
});

test("B2-ROBUST history: a real empty register still says so", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  const crashes = collectCrashes(page);
  // Control for the two checks above: this payload *does* make the empty claim.
  await answerWith(page, "**/api/bff/ap/dashboard/invoices*", { items: [], total: 0, limit: 10, offset: 0 });

  await page.goto("/dashboard/history?view=invoices", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { name: "No invoices available" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unable to load invoices" })).toHaveCount(0);
  expect(crashes).toEqual([]);
});

test("B2-ROBUST upload: a plan catalog of nulls keeps the intake hub usable", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  const crashes = collectCrashes(page);
  // The exact recorded shape: `[null, null]` made `entry.id` throw and blanked the route.
  await answerWith(page, "**/api/bff/billing/plans*", [null, null]);

  await page.goto("/dashboard/upload", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { name: "Upload and capture", level: 1 })).toBeVisible();
  // The gate stays conservative — and says the limit is unknown instead of
  // presenting the fallback as the customer's plan entitlement.
  await expect(page.getByText(/Max 1 file\/batch \(plan limits unavailable\)/)).toBeVisible();
  expect(crashes).toEqual([]);
});
