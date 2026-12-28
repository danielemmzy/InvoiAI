import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch U — the shell survives a failing page.
 *
 * Batches before U mounted the application shell inside each page, so a page
 * error and its shell fell together. After Batch U the shell lives in
 * `app/dashboard/layout.tsx`, and these checks answer the question the move
 * raises: when a page cannot render, does the customer keep the navigation, and
 * is the failure reported as a failure rather than as an empty successful
 * screen?
 *
 * Fixture-backed (intercepted `/api/bff/**`): these prove error and recovery
 * contracts, not authenticated staging behaviour.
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
        user: { id: "shell-user", email: "dana.okafor@example.test" },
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

  // The typed aggregation endpoints the shell and these pages read as objects.
  await page.route("**/api/bff/ap/dashboard/summary*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      currency: "USD",
      open_invoices: 0,
      total_amount: 0,
      total_paid: 0,
      open_amount: 0,
      overdue_amount: 0,
      payables_by_month: [],
      by_currency: [],
    }),
  }));
}

test("an unreadable reconciliation answer is a failure state, never an empty inbox", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  // A 200 answer that does not carry the lane evidence the page requires. It
  // used to be mapped over and took the whole application down.
  await page.route("**/api/bff/ap/reconciliation*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([]),
  }));

  await page.goto("/dashboard/ap/reconciliation/inbox");

  const failure = page.getByRole("alert").filter({ hasText: "The inbox answer could not be read" });
  await expect(failure).toBeVisible();
  // The claim matters: absence of evidence is never reported as reconciliation.
  await expect(failure).toContainText("nothing here says anything reconciles");
  await expect(page.getByText("Every lane answered and reported no open discrepancy")).toHaveCount(0);

  // The shell is still there, so the customer can leave without a reload.
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(1);
  await expect(page.locator("header.v3-topbar")).toHaveCount(1);
});

test("a document answer without a document is reported as unreadable", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  await page.route("**/api/bff/documents/doc-answerless/intelligence*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ ready: true, document: null }),
  }));

  await page.goto("/dashboard/document/doc-answerless");

  await expect(page.getByRole("heading", { name: "Document answer could not be read" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to invoices" })).toBeVisible();
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(1);
});

test("an unexpected render error keeps the shell and offers recovery", async ({ page }) => {
  // Every write the page attempts is recorded, so "Try again" can be proven
  // read-only: recovery must never re-send a mutation.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
  });

  await signIn(page);
  await mockApi(page);
  // A payload the page cannot render: `validation_warnings` is not a list. The
  // page has no guard for every possible field, which is exactly why the
  // segment error boundary must keep the application chrome.
  await page.route("**/api/bff/documents/doc-broken/intelligence*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ready: true,
      document: { capture_status: "complete", human_review_status: "pending", validation_warnings: "not-a-list" },
    }),
  }));

  await page.goto("/dashboard/document/doc-broken");

  const boundary = page.getByRole("alert").filter({ hasText: "This page could not be displayed" });
  await expect(boundary).toBeVisible();
  // A render failure is not evidence that nothing was submitted: the surface
  // must never claim it, and must point the reader at the action's real status.
  await expect(boundary).toContainText("check its current status");
  await expect(boundary).not.toContainText("Nothing was submitted");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to overview" })).toBeVisible();

  // The single canonical shell is still mounted around the recovery surface.
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(1);
  await expect(page.locator("header.v3-topbar")).toHaveCount(1);
  await expect(page.locator('nav[aria-label="Mobile navigation"]')).toHaveCount(1);
  await expect(page.locator(".dash-layout")).toHaveCount(0);

  // Recovery is real: the same route renders its normal state once the answer
  // is well formed again.
  await page.route("**/api/bff/documents/doc-broken/intelligence*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ready: true,
      document: { id: "doc-broken", capture_status: "complete", human_review_status: "pending", validation_warnings: [], processing_step: "capture_complete" },
      fields: {},
    }),
  }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(boundary).toHaveCount(0);

  // Recovery is read-only: no mutation was re-sent by pressing Try again.
  expect(writes).toEqual([]);
});
