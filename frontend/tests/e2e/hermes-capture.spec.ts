import { expect, test, type Page } from "@playwright/test";

const id = "doc-1048";
const workspace = { id: "hermes-synthetic", name: "InvoiAI Enterprise Operations", type: "business", role: "owner" };
const fields = {
  vendor_name: "Acme Corp", document_number: "INV-1048", document_date: "2026-04-30",
  due_date: "2026-05-30", currency: "USD", subtotal: "11500.00", tax_amount: "1000.00", total_amount: "12500.00",
};

export function captureFixture() {
  return {
    document: { id, ...fields, document_type: "invoice", file_name: "Acme_INV_1048.pdf", status: "ready", capture_status: "complete", human_review_status: "pending", intelligence_status: "not_requested", created_at: "2026-04-30T12:00:00Z" },
    structured_data: { sections: { document: fields }, raw_totals: fields, extraction_confidence: "high" },
    ocr: { confidence_score: "0.986", page_count: 2, key_value_pairs: fields },
    line_items: [{ id: "line-1", description: "Enterprise Cloud Infrastructure (Q2)", quantity: "1", unit_price: "6500.00", amount: "6500.00" }],
    source_document: null as { url: string; file_name?: string; file_type?: string; expires_in?: number } | null,
    analysis: null, vendor: null, ready: true, actions: ["run_ap", "run_ai_analysis"],
  };
}

export async function setupCapture(page: Page, options: { status?: number; processing?: boolean; failSave?: boolean } = {}) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: "http://127.0.0.1:3231" }]);
  await page.addInitScript((ws) => {
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem("invoiai-store", JSON.stringify({ state: { isAuthenticated: true, user: { user_id: "synthetic", email: "el@example.test", plan: "business" }, activeWorkspace: ws }, version: 3 }));
  }, workspace);
  const fixture = captureFixture();
  if (options.processing) Object.assign(fixture.document, { capture_status: "processing", status: "processing" });
  let writes = 0;
  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body: unknown = [];
    let status = 200;
    if (path.endsWith("/workspaces")) body = [workspace];
    else if (path.endsWith("/workspaces/active")) body = workspace;
    else if (path.endsWith("/auth/me")) body = { user_id: "synthetic", email: "el@example.test", is_verified: true, onboarding_complete: true };
    else if (path.endsWith("/intelligence")) {
      status = options.status ?? 200;
      body = status === 200 ? fixture : { detail: status === 404 ? "Document not found" : "Retrieval failed" };
    } else if (path.endsWith("/capture") && request.method() === "PATCH") {
      writes += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (options.failSave) { status = 409; body = { detail: "The document changed. Reload before saving." }; }
      else {
        const payload = request.postDataJSON();
        Object.assign(fixture.document, payload);
        Object.assign(fixture.structured_data.sections.document, payload);
        body = { document: fixture.document };
      }
    } else if (path.endsWith("/review")) {
      body = { ok: true, decision: "approve" };
      fixture.document.human_review_status = "accepted";
    } else if (path === `/api/bff/documents/${id}`) body = fixture.document;
    else if (path.endsWith("/status")) body = { document_id: id, ap_status: "not_started" };
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return { fixture, writes: () => writes };
}

test("capture workbench renders the approved field hierarchy and persists a correction", async ({ page }) => {
  const state = await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Document Intelligence Workbench" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Extracted Invoice Fields" })).toBeVisible();
  await expect(page.getByLabel("Supplier", { exact: true })).toHaveValue("Acme Corp");
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("INV-1048-CORRECTED");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Corrections saved successfully" })).toBeVisible();
  expect(state.writes()).toBe(1);
  await page.reload();
  await expect(page.getByLabel("Invoice Number", { exact: true })).toHaveValue("INV-1048-CORRECTED");
});

test("capture correction rejects invalid amounts without submitting", async ({ page }) => {
  const state = await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Total", { exact: true }).fill("not-an-amount");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByLabel("Total", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect(state.writes()).toBe(0);
  await expect(page.getByRole("button", { name: "Continue to AP Processing" })).toHaveCount(0);
});

test("capture conflict preserves draft and does not report successful persistence", async ({ page }) => {
  const state = await setupCapture(page, { failSave: true });
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("KEEP-MY-EDIT");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Correction save failed" })).toContainText("The document changed");
  await expect(page.getByLabel("Invoice Number", { exact: true })).toHaveValue("KEEP-MY-EDIT");
  expect(state.writes()).toBe(1);
  await expect(page.getByText("Corrections saved successfully")).toHaveCount(0);
});

test("capture processing polls until extracted values are available", async ({ page }) => {
  const state = await setupCapture(page, { processing: true });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Extraction in progress" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit / Correct fields" })).toBeDisabled();
  state.fixture.document.capture_status = "complete";
  await expect(page.getByRole("button", { name: "Edit / Correct fields" })).toBeEnabled({ timeout: 10_000 });
});

for (const [status, title] of [[404, "Document not found"], [503, "Document retrieval failed"], [403, "Permission denied"]] as const) {
  test(`capture ${status} is not misrepresented as an empty document`, async ({ page }) => {
    await setupCapture(page, { status });
    await page.goto(`/dashboard/document/${id}`);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit / Correct fields" })).toHaveCount(0);
  });
}

test("intake acceptance is not financial approval and unlocks only an AP navigation", async ({ page }) => {
  await setupCapture(page);
  const financialWrites: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST" && /approve|decide|submit-for-approval/.test(new URL(request.url()).pathname)) financialWrites.push(request.url()); });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("button", { name: "Continue to AP Processing" })).toBeDisabled();
  await page.getByRole("button", { name: "Accept document", exact: true }).click();
  await expect(page.getByRole("link", { name: "Continue to AP Processing" })).toHaveAttribute("href", `/dashboard/document/${id}/ap-processing`);
  expect(financialWrites).toEqual([]);
});

test("suspected duplicate blocks AP handoff", async ({ page }) => {
  const state = await setupCapture(page);
  Object.assign(state.fixture.document, { validation_warnings: ["Document file hash matches previous document"], human_review_status: "accepted" });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("alert").filter({ hasText: "Possible duplicate" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to AP Processing" })).toBeDisabled();
});

test("missing required fields cannot be handed off to AP", async ({ page }) => {
  const state = await setupCapture(page);
  state.fixture.document.document_number = "";
  state.fixture.document.human_review_status = "accepted";
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByText("Complete the required fields before continuing.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to AP Processing" })).toBeDisabled();
});

test("mobile capture correction remains usable without horizontal page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("MOBILE-CORRECTION");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByText("Corrections saved successfully")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("expired document links offer an authorized refresh instead of continuing to expose a stale preview", async ({ page }) => {
  const state = await setupCapture(page);
  state.fixture.source_document = { url: "https://source.example.test/synthetic-invoice.png", file_type: "image", expires_in: 1 };
  await page.route("https://source.example.test/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><text x="20" y="40">Synthetic source document</text></svg>' }));
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Document preview link expired" })).toBeVisible({ timeout: 10_000 });
  state.fixture.source_document.expires_in = 300;
  await page.getByRole("button", { name: "Retry preview", exact: true }).click();
  await expect(page.getByAltText("Original invoice document")).toBeVisible();
});

test("connected intake uploads with idempotency and opens the processing document", async ({ page }) => {
  const state = await setupCapture(page, { processing: true });
  let uploadKey: string | undefined;
  await page.route("**/api/bff/billing/plans", (route) => route.fulfill({ json: [{ id: "business", display_name: "Business", max_batch_upload: 50 }] }));
  await page.route("**/api/bff/ap/email-address", (route) => route.fulfill({ json: { email_address: "ap-synthetic@example.test" } }));
  await page.route("**/api/bff/documents?**", (route) => route.fulfill({ json: [], headers: { "x-total-count": "0" } }));
  await page.route("**/api/bff/documents", async (route) => {
    uploadKey = route.request().headers()["idempotency-key"];
    await route.fulfill({ status: 202, json: state.fixture.document });
  });
  await page.goto("/dashboard/upload");
  await expect(page.getByRole("heading", { name: "Invoice Intake Hub", exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "Acme_INV_1048.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic upload fixture") });
  await page.getByRole("button", { name: "Upload 1 document", exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/document/${id}`);
  expect(uploadKey).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Extraction in progress" })).toBeVisible();
  state.fixture.document.capture_status = "complete";
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("CONNECTED-CORRECTION");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByText("Corrections saved successfully")).toBeVisible();
  await page.getByRole("button", { name: "Accept document", exact: true }).click();
  await expect(page.getByRole("link", { name: "Continue to AP Processing" })).toBeVisible();
});
