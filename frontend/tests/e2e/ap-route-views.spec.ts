import { expect, test } from "@playwright/test";

/**
 * Accounts Payable route mapping.
 *
 * One existing route (`/dashboard/ap`) hosts two approved views through URL
 * state: `?view=overview` is AP Overview (Consistent Customer Desktop p5) and
 * the bare route stays the Invoices register the Invoices destination has
 * always opened. Deep links, refresh and back/forward must keep working.
 */
const WORKSPACE = {
  id: "ap-ws-1",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

async function seed(page: import("@playwright/test").Page) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/ap/dashboard/summary"))
      return send({
        total_vendors: 84, open_vendors: 46, total_invoices: 1248, open_invoices: 186,
        total_amount: 4829150, total_paid: 3986539.55, open_amount: 842610.45, overdue_amount: 94320,
        currency: "USD",
        payables_by_month: [{ month: "Nov", billed: 795000, paid: 400000 }, { month: "Dec", billed: 842610.45, paid: 0 }],
        payable_turnover_days: 27.4, payable_turnover_trend: [], by_currency: [{ currency: "USD", amount: 842610.45 }],
      });
    if (p.endsWith("/ap/dashboard/aging"))
      return send({
        buckets: [
          { bucket: "current", label: "Current", amount: 748300, invoice_count: 120 },
          { bucket: "1_30", label: "1–30 days", amount: 61500, invoice_count: 32 },
          { bucket: "31_60", label: "31–60 days", amount: 25100, invoice_count: 18 },
          { bucket: "61_90", label: "61–90 days", amount: 5200, invoice_count: 8 },
          { bucket: "90_plus", label: "90+ days", amount: 2500, invoice_count: 8 },
        ],
        rows: [],
        currency: "USD",
      });
    if (p.endsWith("/ap/dashboard/invoices"))
      return send({ items: [], total: 0, limit: 50, offset: 0 });
    if (p.endsWith("/ap/dashboard/top-vendors")) return send({ items: [], currency: "USD" });
    if (p.includes("/ap/exceptions/queue"))
      return send({ items: [], page: { limit: 20, total: 6, next_cursor: null, has_more: false } });
    if (p.endsWith("/approvals")) return send([]);
    if (p.endsWith("/vendors")) return send([]);
    if (p.endsWith("/integrations")) return send([]);
    return send({});
  });

  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { user_id: "u-1", email: "sarah.jenkins@acme.co", plan: "business", usage: { used: 0, limit: 1000, remaining: 1000, plan: "business", month: "2026-12", limit_reached: false } },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      })
    );
  }, WORKSPACE);
}

test.describe("Accounts Payable route views", () => {
  test("?view=overview renders AP Overview with authoritative figures", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/ap?view=overview");

    await expect(page.locator(".sk-headline-lg")).toHaveText("AP Overview");
    const cards = page.locator(".sk-kpis > .sk-card");
    await expect(cards).toHaveCount(4);
    await expect(cards.nth(0)).toContainText("Open payables");
    await expect(cards.nth(0)).toContainText("$842,610.45");
    await expect(cards.nth(1)).toContainText("Overdue balance");
    await expect(cards.nth(1)).toContainText("$94,320.00");
    await expect(cards.nth(2)).toContainText("186");
    await expect(cards.nth(3)).toContainText("46");

    // The snapshot aggregates the authoritative aging buckets; 61+ is 61–90 + 90+.
    // Desktop composition only: the phone composition renders its own card in DOM.
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card")).toContainText("$7,700.00");
    // Tabs are links to the sibling AP routes, not a new navigation model.
    await expect(page.locator(".sk-tab-group--4 a")).toHaveCount(4);
  });

  test("the bare route keeps opening the Invoices register", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/ap");
    await expect(page).toHaveURL(/\/dashboard\/ap$/);
    await expect(page.locator("aside.sk-rail")).toContainText("InvoiAI");
    // The register is what Invoices has always opened: its filter row is present.
    await expect(page.getByLabel(/search/i).first()).toBeVisible();
  });

  test("the Review overdue deep link applies the overdue status filter to the query", async ({ page }) => {
    const requested: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/ap/dashboard/invoices")) requested.push(request.url());
    });
    await seed(page);
    await page.goto("/dashboard/ap?view=invoices&status=overdue");

    await expect(page.locator("select.ap-filter-select").first()).toHaveValue("overdue");
    await expect.poll(() => requested.some((url) => new URL(url).searchParams.get("status") === "overdue")).toBe(true);
  });

  test("overview and invoices are one route, and back returns to the previous view", async ({ page }) => {
    await seed(page);
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-headline-lg")).toHaveText("AP Overview");

    await page.goto("/dashboard/ap");
    await page.goBack();
    await expect(page).toHaveURL(/view=overview/);
    await expect(page.locator(".sk-headline-lg")).toHaveText("AP Overview");

    await page.reload();
    await expect(page.locator(".sk-headline-lg")).toHaveText("AP Overview");
  });
});
