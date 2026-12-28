import { expect, test } from "@playwright/test";

const WORKSPACE = {
  id: "ap-currency-ws",
  name: "Acme Global Ops",
  slug: "acme",
  type: "business",
  role: "ap_specialist",
  plan: "business",
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};

const buckets = (overrides: Array<Record<string, unknown>> = []) => [
  { bucket: "current", label: "Current", amount: 100, invoice_count: 1 },
  { bucket: "1_30", label: "1–30 days", amount: 20, invoice_count: 1 },
  { bucket: "31_60", label: "31–60 days", amount: 5, invoice_count: 1 },
  { bucket: "61_90", label: "61–90 days", amount: 0, invoice_count: 0 },
  { bucket: "90_plus", label: "90+ days", amount: 0, invoice_count: 0 },
  ...overrides,
];

const summary = (currency: string | null = "USD", open_amount = 842610.45) => ({
  total_vendors: 84,
  open_vendors: 46,
  total_invoices: 1248,
  open_invoices: 186,
  total_amount: 4829150,
  total_paid: 3986539.55,
  open_amount,
  overdue_amount: 94320,
  ...(currency === null ? {} : { currency }),
  payables_by_month: [
    { month: "Nov", billed: 795000, paid: 400000 },
    { month: "Dec", billed: 842610.45, paid: 0 },
  ],
  payable_turnover_days: 27.4,
  payable_turnover_trend: [],
  by_currency: [{ currency: currency ?? "USD", amount: open_amount }],
});

async function seed(
  page: import("@playwright/test").Page,
  options: {
    summaryBody?: unknown;
    summaryStatus?: number;
    agingBody?: unknown;
    agingStatus?: number;
    approvalsBody?: unknown;
    documentStatus?: unknown;
    documentIntelligence?: unknown;
    approvalHistory?: unknown;
    topVendorsBody?: unknown;
    insightsBody?: unknown;
  } = {},
) {
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/ap/dashboard/summary")) {
      if (options.summaryStatus && options.summaryStatus !== 200) return send({ detail: "summary unavailable" }, options.summaryStatus);
      return send(options.summaryBody ?? summary());
    }
    if (p.endsWith("/ap/dashboard/aging")) {
      if (options.agingStatus && options.agingStatus !== 200) return send({ detail: "aging unavailable" }, options.agingStatus);
      return send(options.agingBody ?? { buckets: buckets(), rows: [], currency: "USD" });
    }
    if (p.endsWith("/ap/dashboard/invoices")) return send({ items: [], total: 0, limit: 50, offset: 0 });
    if (p.endsWith("/ap/dashboard/top-vendors")) return send(options.topVendorsBody ?? []);
    if (p.endsWith("/insights")) return send(options.insightsBody ?? []);
    if (p.endsWith("/ap/exceptions/queue")) return send({ items: [], page: { limit: 8, total: 0, next_cursor: null, has_more: false } });
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "finance:manage", "approvals:approve", "payments:authorize"] });
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals/document/doc-1/history")) return send(options.approvalHistory ?? []);
    if (p.endsWith("/approvals")) return send(options.approvalsBody ?? []);
    if (p.endsWith("/ap/documents/doc-1/status")) {
      return send(options.documentStatus ?? {
        id: "doc-1", ap_enabled: true, ap_status: "awaiting_approval", match_status: "matched",
        two_way_match_passed: true, gl_coding_status: "complete", processing_step: "awaiting_approval",
        processing_message: "Awaiting human approval.", processing_progress: 82, updated_at: "2026-12-20T09:00:00Z",
      });
    }
    if (p.endsWith("/documents/doc-1/intelligence")) {
      return send(options.documentIntelligence ?? {
        document: { id: "doc-1", document_type: "invoice", file_name: "INV-1041.pdf", status: "processed", total_amount: 2460, currency: "USD", vendor_id: "v-1", vendor_name: "Apex Logistics" },
        ocr: null, analysis: null, embedding: null, vendor: { name: "Apex Logistics" }, vendor_embedding_ready: false,
        source_document: { url: "", file_name: "INV-1041.pdf", file_type: "application/pdf" },
        line_items: [{ id: "line-1", description: "Freight services", quantity: 1, unit_price: 2460, amount: 2460 }],
      });
    }
    if (p.includes("/ap/exceptions/doc-1")) return send([]);
    if (p.endsWith("/documents/summary")) return send({ total: 214, accepted: 180, completed: 150, needs_attention: 11, processing: 3 });
    if (p.endsWith("/documents")) return send({ documents: [], items: [], total: 0, page: 1, page_size: 20 });
    if (p.endsWith("/vendors")) return send([]);
    if (p.endsWith("/integrations")) return send([]);
    if (p.endsWith("/workspaces")) return send([WORKSPACE]);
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
      }),
    );
  }, WORKSPACE);
}

test.describe("AP dashboard currency authority", () => {
  test("summary USD never labels aging EUR", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets(), rows: [], currency: "EUR" },
    });
    await page.goto("/dashboard/ap?view=overview");
    const kpi = page.locator(".sk-kpis .sk-card").first();
    await expect(kpi).toContainText("US$842,610.45");
    await expect(kpi).toContainText("USD · reporting currency");
    const snapshot = page.locator(".sk-desktop-only .sk-snapshot-card").first();
    await expect(snapshot).toContainText("Aging snapshot · EUR");
    await expect(snapshot).toContainText("€100.00");
    await expect(snapshot).not.toContainText("USD");
  });

  test("summary EUR and aging GBP stay separate", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("EUR"),
      agingBody: { buckets: buckets(), rows: [], currency: "GBP" },
    });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-kpis .sk-card").first()).toContainText("€842,610.45");
    const snapshot = page.locator(".sk-desktop-only .sk-snapshot-card").first();
    await expect(snapshot).toContainText("Aging snapshot · GBP");
    await expect(snapshot).toContainText("£100.00");
  });

  test("a missing aging currency is reported as unavailable, not borrowed from the summary", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets(), rows: [], currency: undefined },
    });
    await page.goto("/dashboard/ap?view=overview");
    const snapshot = page.locator(".sk-desktop-only .sk-snapshot-card").first();
    await expect(snapshot).toContainText("100.00 (currency not reported)");
    await expect(snapshot).not.toContainText("US$");
  });

  test("a missing summary currency is labelled, never guessed as USD", async ({ page }) => {
    await seed(page, { summaryBody: summary(null), agingBody: { buckets: buckets(), rows: [], currency: "USD" } });
    await page.goto("/dashboard/ap?view=overview");
    const kpi = page.locator(".sk-kpis .sk-card").first();
    await expect(kpi).toContainText("currency not reported");
  });

  test("duplicate aging buckets reject the snapshot instead of double-counting", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets([{ bucket: "current", label: "Current", amount: 50, invoice_count: 1 }]), rows: [], currency: "USD" },
    });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("Aging could not be loaded.");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).not.toContainText("€");
  });

  test("missing aging bucket is unavailable, not confirmed zero", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets().filter((b) => b.bucket !== "90_plus"), rows: [], currency: "USD" },
    });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("Aging could not be loaded.");
  });

  test("malformed aging amount is rejected", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets([{ bucket: "current", label: "Current", amount: "many", invoice_count: 1 }]), rows: [], currency: "USD" },
    });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("Aging could not be loaded.");
  });

  test("a genuine zero balance renders as zero", async ({ page }) => {
    const zero = buckets().map((b) => ({ ...b, amount: 0, invoice_count: 0 }));
    await seed(page, { summaryBody: summary("USD", 0), agingBody: { buckets: zero, rows: [], currency: "USD" } });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("US$0.00");
  });

  test("failed summary leaves successful aging available and independent", async ({ page }) => {
    await seed(page, { summaryStatus: 503, agingBody: { buckets: buckets(), rows: [], currency: "EUR" } });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-kpis .sk-card").first()).toContainText("—");
    await expect(page.locator(".sk-desktop-only .sk-chart-card").first()).toContainText("Payables history could not be loaded.");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("€100.00");
  });

  test("failed aging leaves successful summary available and independent", async ({ page }) => {
    await seed(page, { summaryBody: summary("USD"), agingStatus: 503 });
    await page.goto("/dashboard/ap?view=overview");
    await expect(page.locator(".sk-kpis .sk-card").first()).toContainText("US$842,610.45");
    await expect(page.locator(".sk-desktop-only .sk-snapshot-card").first()).toContainText("Aging could not be loaded.");
  });
});

test.describe("Approval identity safeguards", () => {
  test("a conflicting approval step is never actionable for the current document", async ({ page }) => {
    const decisionRequests: string[] = [];
    await seed(page, {
      approvalsBody: [{
        org_id: "org-1", workflow_id: "wf-1", step_id: "step-1", step_name: "AP approval", step_number: 1,
        due_date: "2026-12-20T00:00:00Z", document_id: "doc-1", document_number: "INV-1072",
        vendor_name: "West Coast Freight", total_amount: 6120, currency: "USD", document_type: "invoice",
        health_score: 88, risk_level: "low", recommendation: "approve", is_urgent: false, initiated_at: "2026-12-01T09:00:00Z",
      }],
    });
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/approvals/step-1/decide")) decisionRequests.push(request.url());
    });
    await page.goto("/dashboard/document/doc-1/ap-processing?approvalStep=step-1");
    // FreePi 2's document<->step binding: the step is rendered as not bound to this
    // invoice, the conflict reason is stated, and the decision control stays disabled.
    await expect(page.locator('[data-approval-bound="false"]')).toBeVisible();
    await expect(page.locator("[data-approval-conflict]")).toHaveAttribute("data-approval-conflict", "amount-conflict");
    await expect(page.getByText(/disagrees with the invoice on this page/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Approve$/ }).first()).toBeDisabled();
    await expect(page.getByText(/Confirm approval for this invoice/)).toHaveCount(0);
    expect(decisionRequests).toEqual([]);
  });

  test("a matching approval step is actionable with coherent identity", async ({ page }) => {
    await seed(page, {
      approvalsBody: [{
        org_id: "org-1", workflow_id: "wf-1", step_id: "step-1", step_name: "AP approval", step_number: 1,
        due_date: "2026-12-20T00:00:00Z", document_id: "doc-1", document_number: "INV-1041",
        vendor_name: "Apex Logistics", total_amount: 2460, currency: "USD", document_type: "invoice",
        health_score: 88, risk_level: "low", recommendation: "approve", is_urgent: false, initiated_at: "2026-12-01T09:00:00Z",
      }],
    });
    await page.goto("/dashboard/document/doc-1/ap-processing?approvalStep=step-1");
    await expect(page.locator('[data-approval-bound="true"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /^Approve$/ })).toBeEnabled();
    await page.getByRole("button", { name: /^Approve$/ }).click();
    await expect(page.getByText("Confirm approval for this invoice?")).toBeVisible();
    await expect(page.getByText("West Coast Freight")).toHaveCount(0);
  });
});

test.describe("AP reports currency labels follow the returned amounts", () => {
  test("aging labels its figures with the aging payload currency, not the requested one", async ({ page }) => {
    await seed(page, {
      // The workspace and the summary report USD; the aging answer reports EUR.
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets(), rows: [], currency: "EUR" },
    });
    await page.goto("/dashboard/ap/aging");
    await expect(page.locator('[data-anchor="aging-reporting-currency"]')).toContainText("Reporting currency EUR");
    await expect(page.getByText(/Reporting currency\s+USD/i)).toHaveCount(0);
    // The approved REP-02 board states one figure per ageing bucket in the
    // ageing payload's own currency (100 / 20 / 5 EUR), never the summary's.
    await expect(page.getByText(/€100\.00/).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(/€20\.00/).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(/€5\.00/).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(/US\$100\.00/)).toHaveCount(0);
  });

  test("aging never borrows the summary currency when the aging answer reports none", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      agingBody: { buckets: buckets(), rows: [] },
    });
    await page.goto("/dashboard/ap/aging");
    await expect(page.locator('[data-anchor="aging-reporting-currency"]')).toContainText("Reporting currency currency not reported");
    await expect(page.getByText(/Reporting currency\s+USD/i)).toHaveCount(0);
    await expect(page.getByText(/100\.00 \(currency not reported\)/).filter({ visible: true }).first()).toBeVisible();
  });

  test("the insights vendor list is labelled with the vendors' returned currency, not the summary's", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      topVendorsBody: [
        { vendor_id: "v-1", vendor_name: "Acme Components GmbH", current_balance: 122500, overdue_balance: 41200, currency: "EUR", risk_score: 30, risk_level: "low" },
        { vendor_id: "v-2", vendor_name: "Nordic Freight Solutions", current_balance: 0, overdue_balance: 88900, currency: "EUR", risk_score: 20, risk_level: "low" },
      ],
      insightsBody: [{
        id: "ins-1", insight_type: "payment_risk", severity: "high",
        title: "Three vouchers are approaching their discount deadline",
        description: "Settlement before the discount date avoids 2 % late-interest exposure.",
        data: { voucher_count: 3 }, affected_resource_type: "payment_instruction", affected_resource_id: "doc-pay-1",
        recommended_action: "Review the payment instruction queue before the discount date.",
        is_read: false, is_dismissed: false, expires_at: null,
      }],
    });
    await page.goto("/dashboard/insights");
    await expect(page.locator('[data-anchor="insights-vendor-currency"]')).toHaveText("EUR");
    // The summary header keeps the summary's own reported currency.
    await expect(page.getByText(/Currency:\s*USD/).first()).toBeVisible();
  });

  test("a mixed-currency vendor list is labelled as multiple currencies", async ({ page }) => {
    await seed(page, {
      summaryBody: summary("USD"),
      topVendorsBody: [
        { vendor_id: "v-1", vendor_name: "Acme Components GmbH", current_balance: 122500, overdue_balance: 41200, currency: "EUR", risk_score: 30, risk_level: "low" },
        { vendor_id: "v-2", vendor_name: "Nordic Freight Solutions", current_balance: 500, overdue_balance: 100, currency: "GBP", risk_score: 20, risk_level: "low" },
      ],
      insightsBody: [{
        id: "ins-1", insight_type: "payment_risk", severity: "high",
        title: "Three vouchers are approaching their discount deadline",
        description: "Settlement before the discount date avoids 2 % late-interest exposure.",
        data: { voucher_count: 3 }, affected_resource_type: "payment_instruction", affected_resource_id: "doc-pay-1",
        recommended_action: "Review the payment instruction queue before the discount date.",
        is_read: false, is_dismissed: false, expires_at: null,
      }],
    });
    await page.goto("/dashboard/insights");
    await expect(page.locator('[data-anchor="insights-vendor-currency"]')).toHaveText("Multiple currencies");
  });
});
