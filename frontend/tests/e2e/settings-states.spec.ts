import { expect, test } from "@playwright/test";

const workspaceId = "local-workspace-settings-states";

type Member = {
  id: string;
  org_id: string;
  user_id: string;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  invite_email?: string | null;
  invitation_status?: string;
};

const member = (overrides: Partial<Member> = {}): Member => ({
  id: "local-member-1",
  org_id: workspaceId,
  user_id: "local-user-1",
  role: "ap_member",
  is_active: true,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  invite_email: "reviewer@example.test",
  invitation_status: "active",
  ...overrides,
});

const seats = (overrides: Record<string, unknown> = {}) => ({
  included: 5,
  used: 1,
  pending: 0,
  available: 4,
  unlimited: false,
  additional_seat_rate: null,
  ...overrides,
});

const organizationSettings = {
  organization: {
    id: workspaceId,
    name: "Local test workspace",
    slug: "local-test",
    plan: "team",
    industry: "Professional services",
    company_size: "11-50",
    country: "GB",
    currency: "GBP",
    tax_id: null,
    logo_url: null,
    website: null,
  },
  settings: {
    default_currency: "GBP",
    supported_currencies: ["GBP"],
    timezone: "Europe/London",
    fiscal_year_start_month: 4,
    date_format: "d MMM yyyy",
    number_format: "1,234.56",
    default_language: "en",
    auto_analyze: true,
    ocr_language: "eng",
    default_industry: "Professional services",
    supported_document_types: ["invoice"],
    duplicate_threshold: 0.9,
    duplicate_window_days: 30,
    duplicate_amount_tolerance: 0.01,
    fraud_sensitivity: "medium",
    auto_reject_fraud_score: 90,
    fraud_alert_email: null,
    auto_create_vendors: false,
    vendor_match_threshold: 0.8,
    require_vendor_verification: false,
    ai_enabled: true,
    ai_model_preference: "default",
    ai_temperature: 0.2,
    enable_embeddings: false,
    copilot_enabled: false,
    copilot_memory_days: 30,
    copilot_max_context_docs: 5,
    analytics_enabled: false,
    analytics_retention_months: 12,
    email_notifications: true,
    notification_email: null,
    slack_webhook_url: null,
    outbound_webhook_url: null,
    brand_color: null,
    custom_domain: null,
    sso_provider: null,
    sso_config: { entity_id: "local-entity" },
    policy_settings: {},
  },
  permissions: ["settings:update"],
};

async function seed(page: import("@playwright/test").Page) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" }]);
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

const json = (route: import("@playwright/test").Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

test.describe("organization access states", () => {
  test("a denied read is a permission state with no enabled controls", async ({ page }) => {
    await seed(page);
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/members")) return json(route, { detail: "You do not have permission to perform this action." }, 403);
      if (url.pathname.endsWith("/billing/seats")) return json(route, seats());
      return json(route, []);
    });

    await page.goto("/dashboard/settings/organization-access");

    // Canonical Team, Access & Approval Groups screen (FreePi 1, approved frames
    // `3a22831e…` / `9ebbbbb5…`): a denied members read is a permission state, not a failure.
    await expect(page.getByText(/You don.t have permission to view this workspace.s team/)).toBeVisible();
    // The approved SET-05 board names the action `Invite teammate`.
    await expect(page.getByRole("button", { name: "Invite teammate" }).first()).toBeDisabled();
  });

  test("a failed read offers a retry that recovers", async ({ page }) => {
    await seed(page);
    let attempt = 0;
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/members")) {
        attempt += 1;
        return attempt === 1 ? json(route, { detail: "upstream unavailable" }, 500) : json(route, [member()]);
      }
      if (url.pathname.endsWith("/billing/seats")) return json(route, seats());
      return json(route, []);
    });

    await page.goto("/dashboard/settings/organization-access");

    await expect(page.getByText(/The team could not be loaded/)).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).click();
    // The recovered read shows the member in the team table (the profile column repeats it).
    await expect(page.getByRole("table").getByText("reviewer@example.test")).toBeVisible();
  });

  test("an empty team renders its own empty state", async ({ page }) => {
    await seed(page);
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/billing/seats")) return json(route, seats({ used: 0, available: 5 }));
      return json(route, []);
    });

    await page.goto("/dashboard/settings/organization-access");

    await expect(page.getByText("No teammates yet")).toBeVisible();
  });

  test("a full seat allocation blocks inviting with a stated reason", async ({ page }) => {
    await seed(page);
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/billing/seats")) return json(route, seats({ used: 5, available: 0 }));
      if (url.pathname.endsWith("/members")) return json(route, [member()]);
      return json(route, []);
    });

    await page.goto("/dashboard/settings/organization-access");

    // The approved SET-05 board states the seat position in the team table footer
    // ("5 of 5 seats used") and keeps the invite control closed while the allocation is full.
    await expect(page.getByText(/5 of 5 seats used/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Invite teammate" }).first()).toBeDisabled();
  });
});

test.describe("organization settings states", () => {
  test("a denied settings read explains the permission and offers no save", async ({ page }) => {
    await seed(page);
    await page.route("**/api/bff/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/organization-settings")) return json(route, { detail: "Forbidden" }, 403);
      return json(route, []);
    });

    // `/dashboard/settings` is the approved hub; the comprehensive settings editor (no approved
    // frame) lives at `/dashboard/settings/organization/advanced`.
    await page.goto("/dashboard/settings/organization/advanced");

    await expect(page.getByText("You don’t have permission to view organization settings")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Save changes/ })).toHaveCount(0);
  });

  test("invalid SSO JSON is reported inline and the last valid value is kept", async ({ page }) => {
    let saved: Record<string, unknown> | null = null;
    await seed(page);
    await page.route("**/api/bff/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.endsWith("/workspaces")) return json(route, [{ id: workspaceId, name: "Local test workspace", type: "business" }]);
      if (url.pathname.endsWith("/organization-settings") && request.method() === "PATCH") {
        saved = request.postDataJSON() as Record<string, unknown>;
        return json(route, organizationSettings);
      }
      if (url.pathname.endsWith("/organization-settings")) return json(route, organizationSettings);
      return json(route, []);
    });

    await page.goto("/dashboard/settings/organization/advanced");

    // SSO configuration lives in the enterprise section of the settings editor.
    await page.locator(".settings-tabs").getByRole("button", { name: "SSO" }).click();
    const sso = page.getByLabel("SSO configuration");
    await expect(sso).toHaveValue(/local-entity/);
    await sso.fill("{ \"entity_id\": ");
    await expect(page.getByText(/This must be valid JSON/)).toBeVisible();
    await expect(sso).toHaveAttribute("aria-invalid", "true");

    await page.getByRole("button", { name: /Save changes/ }).click();
    await expect.poll(() => saved).not.toBeNull();
    const settings = (saved as unknown as { settings: { sso_config: Record<string, unknown> } }).settings;
    expect(settings.sso_config).toEqual({ entity_id: "local-entity" });
  });
});
