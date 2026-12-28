import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-reconciliation";

const lanePayload = (overrides: Record<string, unknown> = {}) => ({
  lane: "ap_payments",
  status: "ok",
  coverage: "organization",
  source_available: true,
  provider_coverage: "unknown",
  observed_at: new Date().toISOString(),
  page_complete: true,
  has_more: false,
  counts_status: "exact",
  items: 1,
  counts: { verified: 0, missing_evidence: 1, conflicting: 0, unresolved_effect: 0, held_reservation: 0 },
  ...overrides,
});

const item = {
  lane: "ap_payments",
  item_id: "local-instruction-1",
  kind: "missing_evidence",
  status: "awaiting_bank_status",
  amount: "245.10",
  currency: "GBP",
  provider_account: "acct_local",
  evidence_digest: "deadbeefdeadbeefdeadbeef",
  freshness_seconds: 120,
  observed_at: new Date().toISOString(),
  detail: {},
  discrepancy_key: "sha256-local-discrepancy-key",
};

async function seedSession(page: import("@playwright/test").Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Local test workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace: workspaceId });
}

async function routeInbox(page: import("@playwright/test").Page, fulfil: () => Promise<{ status: number; body: unknown }>) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/workspaces")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ id: workspaceId, name: "Local test workspace", type: "business" }]),
      });
      return;
    }
    if (url.pathname.endsWith("/ap/reconciliation")) {
      const result = await fulfil();
      await route.fulfill({ status: result.status, contentType: "application/json", body: JSON.stringify(result.body) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });
}

test("the reconciliation inbox renders evidence, coverage warnings and no resolution control", async ({ page }) => {
  await seedSession(page);
  await routeInbox(page, async () => ({
    status: 200,
    body: {
      status: "partial",
      organization: workspaceId,
      limit: 100,
      observed_at: new Date().toISOString(),
      lanes: [lanePayload()],
      items: [item],
      coverage_complete: false,
      provider_coverage: "unknown",
      auto_resolution: false,
    },
  }));

  await page.goto("/dashboard/ap/reconciliation/inbox");

  await expect(page.getByRole("heading", { name: "AP reconciliation", level: 1 })).toBeVisible();
  await expect(page.getByText("Coverage is incomplete.").first()).toBeVisible();
  await expect(page.getByText("Provider coverage is unknown.").first()).toBeVisible();
  await expect(page.getByText("Missing evidence").first()).toBeVisible();
  await expect(page.getByText(/sha256-loc/).first()).toBeVisible();

  // Read-only by contract: the page must not offer a way to settle, retry or execute.
  for (const forbidden of [/resolve/i, /retry/i, /execute/i, /settle/i]) {
    await expect(page.getByRole("button", { name: forbidden })).toHaveCount(0);
  }
});

test("an unavailable lane is reported as unavailable rather than empty", async ({ page }) => {
  await seedSession(page);
  await routeInbox(page, async () => ({
    status: 200,
    body: {
      status: "partial",
      organization: workspaceId,
      limit: 100,
      observed_at: new Date().toISOString(),
      lanes: [
        lanePayload({ lane: "stripe_billing", status: "unavailable", items: 0, counts: {}, reason: "source_timeout" }),
        lanePayload({ has_more: true }),
      ],
      items: [],
      coverage_complete: false,
      provider_coverage: "unknown",
      auto_resolution: false,
    },
  }));

  await page.goto("/dashboard/ap/reconciliation/inbox");

  await expect(page.getByText("Could not be read").first()).toBeVisible();
  await expect(page.getByText(/source_timeout/).first()).toBeVisible();
  await expect(page.getByText("Unavailable").first()).toBeVisible();
  await expect(page.getByText(/More matching records exist than this page shows/).first()).toBeVisible();
  await expect(page.getByText(/reported as unavailable rather than empty/).first()).toBeVisible();
});

test("a failed read is an error state, never an empty successful inbox", async ({ page }) => {
  await seedSession(page);
  await routeInbox(page, async () => ({ status: 503, body: { detail: "Reconciliation unavailable" } }));

  await page.goto("/dashboard/ap/reconciliation/inbox");

  await expect(page.getByText("The inbox could not be read.").first()).toBeVisible();
  await expect(page.getByText(/This is not a report that everything reconciles/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();
  await expect(page.getByText("Every lane answered and reported no open discrepancy.")).toHaveCount(0);
});
