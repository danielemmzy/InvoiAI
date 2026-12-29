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
    line_items: [
      { id: "line-1", description: "Enterprise Cloud Infrastructure (Q2)", quantity: "1", unit_price: "6500.00", amount: "6500.00" },
      { id: "line-2", description: "API Gateway & Throughput Tier", quantity: "1", unit_price: "3500.00", amount: "3500.00" },
      { id: "line-3", description: "Dedicated SLA Support Retainer", quantity: "1", unit_price: "1500.00", amount: "1500.00" },
    ],
    source_document: null as { url: string; file_name?: string; file_type?: string; expires_in?: number } | null,
    analysis: null, vendor: null, ready: true, actions: ["run_ap", "run_ai_analysis"],
  };
}

export async function setupCapture(page: Page, options: { status?: number; processing?: boolean; failSave?: boolean; ignoreSave?: boolean } = {}) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "synthetic-not-a-session", url: "http://127.0.0.1:3100" }]);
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
    else if (path.endsWith("/auth/me")) body = { user_id: "synthetic", email: "el@example.test", plan: "business", is_verified: true, onboarding_complete: true };
    else if (path.endsWith("/intelligence")) {
      status = options.status ?? 200;
      body = status === 200 ? fixture : { detail: status === 404 ? "Document not found" : "Retrieval failed" };
    } else if (path.endsWith("/capture") && request.method() === "PATCH") {
      writes += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (options.failSave) { status = 409; body = { detail: "The document changed. Reload before saving." }; }
      else {
        const payload = request.postDataJSON();
        if (!options.ignoreSave) {
          Object.assign(fixture.document, payload);
          Object.assign(fixture.structured_data.sections.document, payload);
        }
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
  // Approved AP-08 board (Premium V3 Screen Review p15 lower panel).
  await expect(page.getByRole("heading", { level: 1, name: "Document workbench · review" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Document workflow steps" })).toBeVisible();
  await expect(page.getByLabel("Supplier", { exact: true })).toHaveValue("Acme Corp");
  await page.getByLabel("Invoice number", { exact: true }).fill("INV-1048-CORRECTED");
  // The board states the correction result as the document it re-read, never as
  // the values it just sent.
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Extraction values saved. The document has been re-read.")).toBeVisible();
  expect(state.writes()).toBe(1);
  await page.reload();
  await expect(page.getByLabel("Invoice number", { exact: true })).toHaveValue("INV-1048-CORRECTED");
});

test("capture correction rejects invalid amounts without submitting", async ({ page }) => {
  const state = await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await page.getByLabel("Total", { exact: true }).fill("not-an-amount");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  // An unreadable amount is refused on the board before any write is attempted.
  await expect(page.getByRole("note").filter({ hasText: "Enter a non-negative amount" })).toBeVisible();
  expect(state.writes()).toBe(0);
});

test("capture conflict preserves draft and does not report successful persistence", async ({ page }) => {
  const state = await setupCapture(page, { failSave: true });
  await page.goto(`/dashboard/document/${id}`);
  await page.getByLabel("Invoice number", { exact: true }).fill("KEEP-MY-EDIT");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("note").filter({ hasText: "The document changed" })).toBeVisible();
  await expect(page.getByLabel("Invoice number", { exact: true })).toHaveValue("KEEP-MY-EDIT");
  expect(state.writes()).toBe(1);
  await expect(page.getByText("Extraction values saved. The document has been re-read.")).toHaveCount(0);
});

test("capture does not claim persistence when a successful response is not confirmed by the document readback", async ({ page }) => {
  await setupCapture(page, { ignoreSave: true });
  await page.goto(`/dashboard/document/${id}`);
  await page.getByLabel("Invoice number", { exact: true }).fill("NOT-PERSISTED");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("note").filter({ hasText: "The server did not confirm" })).toBeVisible();
  await expect(page.getByLabel("Invoice number", { exact: true })).toHaveValue("NOT-PERSISTED");
  await expect(page.getByText("Extraction values saved. The document has been re-read.")).toHaveCount(0);
});

test("capture processing polls until extracted values are available", async ({ page }) => {
  const state = await setupCapture(page, { processing: true });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Processing / OCR wait" })).toBeVisible();
  // The correction form is not offered at all while the extraction is running.
  await expect(page.getByLabel("Invoice number", { exact: true })).toHaveCount(0);
  state.fixture.document.capture_status = "complete";
  await expect(page.getByRole("heading", { level: 1, name: "Document workbench · review" })).toBeVisible({ timeout: 10_000 });
});

for (const [status, title] of [[404, "Document not found"], [503, "Document retrieval failed"], [403, "Permission denied"]] as const) {
  test(`capture ${status} is not misrepresented as an empty document`, async ({ page }) => {
    await setupCapture(page, { status });
    await page.goto(`/dashboard/document/${id}`);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit / Correct fields" })).toHaveCount(0);
    if (status === 404) {
      // Batch U: the application chrome is the canonical shared shell. The check
      // still means "the not-found state renders inside the application, not as
      // a bare error page".
      await expect(page.locator('aside[aria-label="Primary navigation"]')).toBeVisible();
      await expect(page.getByRole("link", { name: "Return to Invoices", exact: true })).toHaveAttribute("href", "/dashboard/history");
    }
  });
}

test("intake acceptance is not financial approval and unlocks only an AP navigation", async ({ page }) => {
  await setupCapture(page);
  const financialWrites: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST" && /approve|decide|submit-for-approval/.test(new URL(request.url()).pathname)) financialWrites.push(request.url()); });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Document workbench · review" })).toBeVisible();
  // The board carries no financial control at all: its one primary records the intake
  // decision, saves the header and opens the AP processing step.
  await expect(page.getByRole("button", { name: /^(Approve|Pay|Release)/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm extraction and continue", exact: true }).click();
  await page.waitForURL(new RegExp(`/dashboard/document/${id}/ap-processing`), { timeout: 30_000 });
  expect(financialWrites).toEqual([]);
});

test("suspected duplicate blocks AP handoff", async ({ page }) => {
  const state = await setupCapture(page);
  Object.assign(state.fixture.document, { validation_warnings: ["Document file hash matches previous document"], human_review_status: "accepted" });
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByText(/Possible duplicate document detected/)).toBeVisible();
  // The board refuses to carry a suspected duplicate into AP: the primary writes
  // nothing and leaves the reviewer on the same screen.
  await page.getByRole("button", { name: "Confirm extraction and continue", exact: true }).click();
  expect(state.writes()).toBe(0);
  await expect(page).toHaveURL(new RegExp(`/dashboard/document/${id}$`));
});

test("missing required fields cannot be handed off to AP", async ({ page }) => {
  const state = await setupCapture(page);
  state.fixture.document.document_number = "";
  state.fixture.document.human_review_status = "accepted";
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: "Confirm extraction and continue", exact: true }).click();
  // The missing header field is named, and nothing is written or handed over.
  await expect(page.getByRole("note").filter({ hasText: "Invoice number is required." })).toBeVisible();
  expect(state.writes()).toBe(0);
  await expect(page).toHaveURL(new RegExp(`/dashboard/document/${id}$`));
});

test("mobile capture correction remains usable without horizontal page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Captured details", exact: true })).toBeVisible();
  await page.getByLabel("Invoice number", { exact: true }).fill("MOBILE-CORRECTION");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Corrections saved successfully")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("mobile intake review remains reachable from the document status row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupCapture(page);
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: /Status from document record/ }).click();
  const dialog = page.getByRole("dialog", { name: "Intake review" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Accept document", exact: true }).click();
  await expect(dialog.getByText("doc-1048 · Accepted for intake", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Continue to AP/ })).toHaveAttribute("href", `/dashboard/document/${id}/ap-processing`);
});

test("expired document links offer an authorized refresh instead of continuing to expose a stale preview", async ({ page }) => {
  const state = await setupCapture(page);
  state.fixture.source_document = { url: "https://source.example.test/synthetic-invoice.png", file_type: "image", expires_in: 1 };
  // Expiry is the server's answer, not a client timer: the signed link refuses the read
  // until the app has requested a new one, and only then does the document render.
  let expired = true;
  await page.route("https://source.example.test/**", (route) => (
    expired
      ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "signed link expired" }) })
      : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><text x="20" y="40">Synthetic source document</text></svg>' })
  ));
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Document preview link expired" })).toBeVisible({ timeout: 10_000 });
  state.fixture.source_document.expires_in = 300;
  expired = false;
  // The expiry timer renews the link on its own; the manual control is offered while a
  // read still fails. Either way the document renders only after a fresh authorized read.
  const retry = page.getByRole("button", { name: "Retry preview", exact: true });
  if (await retry.count()) await retry.click();
  await expect(page.getByAltText("Original invoice document")).toBeVisible();
});

test("connected intake uploads with idempotency and opens the processing document", async ({ page }) => {
  test.setTimeout(120_000);
  const state = await setupCapture(page, { processing: true });
  let uploadKey: string | undefined;
  let dispatchKey: string | undefined;
  let decisions = 0;
  const ap = { id, ap_status: "not_started", match_status: "pending", gl_coding_status: "pending", processing_progress: 0 };
  const account = { id: "account-cloud", account_code: "6100", account_name: "Cloud Infrastructure", is_active: true, is_postable: true };
  const codings: Array<Record<string, unknown>> = [];
  const approvalStep = { org_id: workspace.id, workflow_id: "workflow-synthetic", step_id: "step-synthetic", step_name: "AP approval", step_number: 1, document_id: id, document_number: fields.document_number, vendor_name: fields.vendor_name, total_amount: 12500, currency: "USD", approver_id: "synthetic", approver_group_id: null, claimed_by: null, document_type: "invoice", due_date: null, health_score: null, risk_level: null, recommendation: null, is_urgent: false, initiated_at: "2026-04-30T12:00:00Z" };
  await page.route("**/api/bff/ap/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/action-access")) return route.fulfill({ json: { permissions: ["finance:view", "finance:manage", "approvals:approve"] } });
    if (path.endsWith("/status")) return route.fulfill({ json: ap });
    if (path.endsWith("/run")) {
      dispatchKey = request.postDataJSON().idempotency_key;
      Object.assign(ap, { ap_status: "coding", match_status: "not_required", processing_progress: 60 });
      return route.fulfill({ status: 202, json: { queued: true, document_id: id, ap_status: "coding", request_id: "synthetic-dispatch" } });
    }
    if (path.endsWith("/chart-of-accounts")) return route.fulfill({ json: [account] });
    if (path.includes(`/codings/${id}/line/`) && request.method() === "PUT") {
      const lineId = path.split("/").at(-1);
      codings.push({ id: `coding-${lineId}`, document_id: id, line_item_id: lineId, gl_account_id: account.id, account_code: account.account_code, account_name: account.account_name, status: "manual", source: "manual" });
      return route.fulfill({ json: { saved: true, gl_account: account } });
    }
    if (path.endsWith(`/codings/${id}/approve`)) {
      ap.gl_coding_status = "approved";
      return route.fulfill({ json: { approved: true, gl_coding_status: "approved", ap_status: ap.ap_status } });
    }
    if (path.endsWith("/submit-for-approval")) {
      ap.ap_status = "awaiting_approval";
      approvalStep.document_number = state.fixture.document.document_number;
      return route.fulfill({ json: { submitted: true, ap_status: ap.ap_status, workflow_id: approvalStep.workflow_id, already_submitted: false } });
    }
    if (path.endsWith(`/codings/${id}`)) return route.fulfill({ json: codings });
    if (path.endsWith("/email-address")) return route.fulfill({ json: { email_address: "ap-synthetic@example.test" } });
    return route.fulfill({ json: [] });
  });
  await page.route("**/api/bff/approvals**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/step-synthetic/decide")) {
      expect(route.request().postDataJSON().decision).toBe("approved");
      decisions += 1;
      ap.ap_status = "approved";
      return route.fulfill({ json: { approved: true } });
    }
    return route.fulfill({ json: path.endsWith("/approvals") && ap.ap_status === "awaiting_approval" ? [approvalStep] : [] });
  });
  await page.route("**/api/bff/billing/plans", (route) => route.fulfill({ json: [{ id: "business", display_name: "Business", max_batch_upload: 50 }] }));
  await page.route("**/api/bff/ap/email-address", (route) => route.fulfill({ json: { email_address: "ap-synthetic@example.test" } }));
  await page.route("**/api/bff/documents?**", (route) => route.fulfill({ json: [], headers: { "x-total-count": "0" } }));
  await page.route("**/api/bff/documents", async (route) => {
    uploadKey = route.request().headers()["idempotency-key"];
    await route.fulfill({ status: 202, json: state.fixture.document });
  });
  await page.goto("/dashboard/upload");
  await expect(page.getByRole("heading", { name: "Upload and capture", exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "Acme_INV_1048.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic upload fixture") });
  // Approved AP-05 board: one primary footer action.
  await page.getByRole("button", { name: "Upload selected files", exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/document/${id}`, { timeout: 30_000 });
  expect(uploadKey).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Processing / OCR wait", exact: true })).toBeVisible();
  state.fixture.document.capture_status = "complete";
  await page.goto(`/dashboard/document/${id}`);
  await page.getByLabel("Invoice number", { exact: true }).fill("CONNECTED-CORRECTION");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Extraction values saved. The document has been re-read.")).toBeVisible();
  // One primary records the intake decision and opens the AP processing step.
  await page.getByRole("button", { name: "Confirm extraction and continue", exact: true }).click();
  await page.waitForURL(new RegExp(`/dashboard/document/${id}/ap-processing`), { timeout: 30_000 });
  // AP-10 / AP-11 / AP-13 are the three step boards of that one workflow.
  await page.goto(`/dashboard/document/${id}/ap-processing?step=matching`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByLabel("Match type").selectOption("non_po");
  await page.getByRole("button", { name: "Confirm match and continue", exact: true }).click();
  await page.waitForURL(/ap-processing\?step=coding/, { timeout: 15_000 });
  await expect.poll(() => dispatchKey, { timeout: 10_000 }).toBeTruthy();
  for (const line of state.fixture.line_items) {
    await page.locator(`#gl-account-${line.id}`).selectOption(account.id);
  }
  await expect(page.getByText("All lines coded")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Confirm coding and continue", exact: true }).click();
  await page.waitForURL(/ap-processing\?step=approval/, { timeout: 15_000 });
  await page.getByRole("button", { name: "Submit for approval", exact: true }).click();
  await page.waitForURL(/\/dashboard\/approvals/, { timeout: 30_000 });
  // The approved AP-14 board is one decision screen: it opens on the queue the
  // submission landed in.
  await expect(page.getByRole("heading", { level: 1, name: "Approval decision" })).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval", exact: true }).click();
  await expect.poll(() => decisions, { timeout: 10_000 }).toBe(1);
});
