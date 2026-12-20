import { expect, test, type Page } from "@playwright/test";

/**
 * Batch parser-exception diagnostics (approved Stitch frame 47ead7e4).
 *
 * Contract under test: the surface renders only what `/documents/{id}/intelligence`
 * publishes, never invents the failure banner for a healthy batch, re-queues
 * extraction through the real retry endpoint, and stays usable at 390px.
 */

const workspace = { id: "hermes-synthetic", name: "InvoiAI Enterprise Operations", type: "business", role: "owner" };

type DocState = "complete" | "failed" | "processing";

function doc(id: string, state: DocState, overrides: Record<string, unknown> = {}) {
  return {
    document: {
      id,
      file_name: `${id}.pdf`,
      document_type: "invoice",
      vendor_name: state === "failed" ? null : `Vendor ${id}`,
      document_number: state === "failed" ? null : `INV-${id}`,
      total_amount: state === "failed" ? null : "1250.00",
      currency: "USD",
      document_date: "2026-04-30",
      tax_id: state === "failed" ? null : "DE123456789",
      capture_status: state,
      status: state === "complete" ? "ready" : state,
      capture_progress: state === "processing" ? 40 : state === "complete" ? 100 : 0,
      capture_error: state === "failed" ? "ERR_OCR_UNREADABLE_MATRIX: halftone noise below threshold" : null,
      validation_warnings: [],
      ...overrides,
    },
    ocr: { confidence_score: state === "failed" ? "0.284" : "0.971" },
    line_items: state === "failed" ? [] : [{ id: "l1", description: "Line", quantity: "1", unit_price: "1250.00", amount: "1250.00" }],
    analysis: { fields: state === "failed" ? {} : { vendor_name: `Vendor ${id}`, line_items: [{ id: "l1" }] } },
    vendor: state === "failed" ? null : { id: `v-${id}`, name: `Vendor ${id}`, is_verified: true },
    source_document: null,
    ready: state === "complete",
    actions: [],
  };
}

async function setup(page: Page, docs: Record<string, DocState>, calls: { retried: string[]; prepared: string[] }) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: "http://127.0.0.1:3100" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user: { user_id: "synthetic", email: "el@example.test", plan: "business" }, activeWorkspace: ws }, version: 3 }));
  }, workspace);

  const fixtures: Record<string, ReturnType<typeof doc>> = {};
  for (const [id, state] of Object.entries(docs)) fixtures[id] = doc(id, state);

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body: unknown = [];
    if (path.endsWith("/workspaces")) body = [workspace];
    else if (path.endsWith("/workspaces/active")) body = workspace;
    else if (path.endsWith("/auth/me")) body = { user_id: "synthetic", email: "el@example.test", plan: "business", is_verified: true, onboarding_complete: true };
    else if (/\/documents\/[^/]+\/intelligence$/.test(path)) {
      const id = path.split("/documents/")[1].split("/")[0];
      body = fixtures[id] ?? { detail: "Document not found" };
    } else if (/\/documents\/[^/]+\/retry-processing$/.test(path)) {
      calls.retried.push(path.split("/documents/")[1].split("/")[0]);
      body = { ok: true };
    } else if (path.endsWith("/ap/documents/" + path.split("/ap/documents/")[1]) && path.includes("/prepare")) {
      calls.prepared.push(path.split("/ap/documents/")[1].split("/")[0]);
      body = { ok: true };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

const ids = "doc-a1,doc-a2,doc-a3,doc-a4";
const route = `/dashboard/upload/batch/diagnostics?ids=${ids}&name=BATCH-7781&doc=doc-a2`;

test("renders the batch KPIs from the published document read", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-a1": "complete", "doc-a2": "failed", "doc-a3": "processing", "doc-a4": "complete" }, calls);
  await page.goto(route);

  await expect(page.getByRole("heading", { name: "Batch Intake Telemetry & Parser Diagnostics" })).toBeVisible();
  await expect(page.getByText("BATCH-7781")).toBeVisible();
  await expect(page.getByText("4 documents in this session")).toBeVisible();

  const ready = page.locator(".ix-kpi", { hasText: "Ready for review" });
  const failed = page.locator(".ix-kpi", { hasText: "Parser exceptions" });
  const awaiting = page.locator(".ix-kpi", { hasText: "Awaiting worker" });
  await expect(ready.locator(".ix-kpi-value")).toHaveText("2");
  await expect(failed.locator(".ix-kpi-value")).toHaveText("1");
  await expect(awaiting.locator(".ix-kpi-value")).toHaveText("1");
  // Telemetry the API does not publish is labelled, never invented.
  await expect(page.locator(".ix-kpi", { hasText: "Worker isolation" }).getByText("Not published")).toBeVisible();
});

test("shows the unresolved-failure banner only for a halted document", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-a1": "complete", "doc-a2": "failed" }, calls);
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-a1,doc-a2&doc=doc-a2`);

  await expect(page.locator('[role="alert"].bdx-failure-banner')).toContainText("OCR extraction failed — parser exception threshold exceeded");
  await expect(page.locator('[role="alert"].bdx-failure-banner')).toContainText("ERR_OCR_UNREADABLE_MATRIX");
  await expect(page.locator('[role="alert"].bdx-failure-banner')).toContainText("28.4%");
  await expect(page.getByText("Required minimum")).toBeVisible();
});

test("states the healthy batch without claiming a failure", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-b1": "complete", "doc-b2": "complete" }, calls);
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-b1,doc-b2&doc=doc-b1`);

  await expect(page.getByRole("heading", { name: "Batch Intake Telemetry & Parser Diagnostics" })).toBeVisible();
  await expect(page.locator('[role="alert"].bdx-failure-banner')).toHaveCount(0);
  await expect(page.getByText("Batch stream status: healthy")).toBeVisible();
  await expect(page.getByRole("button", { name: /Retry failed document/ })).toBeDisabled();
});

test("re-queues extraction through the published retry endpoint", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-c1": "complete", "doc-c2": "failed" }, calls);
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-c1,doc-c2&doc=doc-c2`);

  await page.getByRole("button", { name: /Retry failed document/ }).click();
  await expect.poll(() => calls.retried).toContain("doc-c2");
  await expect(page.getByText("Extraction re-queued through the published processing endpoint.")).toBeVisible();
});

test("hands only extracted documents to AP matching", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-d1": "complete", "doc-d2": "failed" }, calls);
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-d1,doc-d2&doc=doc-d1`);

  const handOff = page.getByRole("button", { name: /Send 1 ready invoice to work queue/ });
  await expect(handOff).toBeEnabled();
  await handOff.click();
  await expect.poll(() => calls.prepared).toEqual(["doc-d1"]);
  await expect(page.getByText("1 document handed to AP matching.")).toBeVisible();
});

test("batch without an id selection explains itself instead of inventing a batch", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, {}, calls);
  await page.goto("/dashboard/upload/batch/diagnostics");
  await expect(page.getByRole("heading", { name: "No batch selected" })).toBeVisible();
});

test("mobile diagnostics remain usable without horizontal page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-e1": "complete", "doc-e2": "failed" }, calls);
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-e1,doc-e2&doc=doc-e2`);

  await expect(page.getByRole("heading", { name: "Batch Intake Telemetry & Parser Diagnostics" })).toBeVisible();
  await expect(page.locator('[role="alert"].bdx-failure-banner')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
