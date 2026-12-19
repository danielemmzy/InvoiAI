import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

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

test("capture does not claim persistence when a successful response is not confirmed by the document readback", async ({ page }) => {
  await setupCapture(page, { ignoreSave: true });
  await page.goto(`/dashboard/document/${id}`);
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("NOT-PERSISTED");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The server did not confirm" })).toBeVisible();
  await expect(page.getByLabel("Invoice Number", { exact: true })).toHaveValue("NOT-PERSISTED");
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
    if (status === 404) {
      await expect(page.locator(".sidebar")).toBeVisible();
      await expect(page.getByRole("link", { name: "Return to Invoices", exact: true })).toHaveAttribute("href", "/dashboard/history");
    }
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
  await page.route("https://source.example.test/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><text x="20" y="40">Synthetic source document</text></svg>' }));
  await page.goto(`/dashboard/document/${id}`);
  await expect(page.getByRole("heading", { name: "Document preview link expired" })).toBeVisible({ timeout: 10_000 });
  state.fixture.source_document.expires_in = 300;
  await page.getByRole("button", { name: "Retry preview", exact: true }).click();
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
  await expect(page.getByRole("heading", { name: "Invoice Upload & Intake Hub", exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "Acme_INV_1048.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic upload fixture") });
  await page.getByRole("button", { name: "Upload 1 document", exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/document/${id}`, { timeout: 30_000 });
  expect(uploadKey).toBeTruthy();
  await expect(page.getByRole("heading", { name: "Extraction in progress" })).toBeVisible();
  state.fixture.document.capture_status = "complete";
  await page.getByRole("button", { name: "Edit / Correct fields" }).click();
  await page.getByLabel("Invoice Number", { exact: true }).fill("CONNECTED-CORRECTION");
  await page.getByRole("button", { name: "Save corrections", exact: true }).click();
  await expect(page.getByText("Corrections saved successfully")).toBeVisible();
  await page.getByRole("button", { name: "Accept document", exact: true }).click();
  await expect(page.getByRole("link", { name: "Continue to AP Processing" })).toBeVisible();
  await page.getByRole("link", { name: "Continue to AP Processing" }).click();
  await page.getByRole("button", { name: "Review matching options" }).click();
  await page.getByRole("button", { name: "Non-PO", exact: true }).click();
  await page.getByRole("button", { name: "Start non-PO AP", exact: true }).click();
  await expect.poll(() => dispatchKey, { timeout: 10_000 }).toBeTruthy();
  for (const line of state.fixture.line_items) {
    await page.getByLabel(`Select GL account for ${line.description}`).selectOption(account.id);
    await expect(page.getByLabel(`Select GL account for ${line.description}`)).toHaveValue(account.id);
  }
  await page.getByRole("button", { name: "Approve line coding", exact: true }).click();
  await page.getByRole("button", { name: "Submit for approval", exact: true }).click();
  await page.getByRole("link", { name: "Review and decide" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval", exact: true }).click();
  await expect(page.getByText("approved", { exact: true }).first()).toBeVisible();
  expect(decisions).toBe(1);
});

if (process.env.HERMES_EVIDENCE === "1") {
  const cases = [
    ["06086f005e1b432b92927d9b40ace393", "populated"],
    ["2d5c6df55d1b410392862b58d23b1261", "processing"],
    ["0b385b15df064331a340c74af33fb813", "editing"],
    ["1e6f5d989a2f475780abd8a852ad9acd", "not-found"],
    ["ed9d3925e6ad4c649da95fb71cb21ef0", "retrieval-failed"],
    ["032358c241c843fd8ba4058c57725655", "mobile"],
    ["82e5c4c9cfa4488390118514a8332000", "intake"],
    ["bb37b577ceca435fb95aa77298a6abd6", "mobile-intake"],
  ];
  for (const [screenId, variant] of cases) {
    test(`evidence frame ${screenId} ${variant}`, async ({ browser }) => {
      const root = path.resolve(process.cwd(), "..");
      const manifest = JSON.parse(fs.readFileSync(path.join(root, "visual-evidence/hermes/register.json"), "utf8"));
      const reference = manifest.screens.find((screen: { screen_id: string }) => screen.screen_id === screenId);
      const viewport = { width: reference.image.w / 2, height: reference.image.h / 2 };
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      page.on("pageerror", (error) => consoleErrors.push(error.message));
      const state = await setupCapture(page, { status: variant === "not-found" ? 404 : variant === "retrieval-failed" ? 503 : 200, processing: variant === "processing" });
      const sourceMissing = variant === "populated" || variant === "editing" || variant === "mobile";
      if (variant === "editing") Object.assign(state.fixture.document, { vendor_name: "Apex Logistics Corp.", document_number: "INV-2024-8849", document_date: "2024-10-14", due_date: "2024-11-13", subtotal: "13600.00", tax_amount: "1250.00", total_amount: "14850.00" });
      if (variant === "mobile") Object.assign(state.fixture.document, { vendor_name: "Northstar Logistics", document_number: "INV-1048" });
      if (variant.includes("intake")) {
        await page.route("**/api/bff/billing/plans", (route) => route.fulfill({ json: [{ id: "business", display_name: "Business", max_batch_upload: 50 }] }));
        await page.route("**/api/bff/ap/email-address", (route) => route.fulfill({ json: { email_address: "ap-invoices@acme.example.test" } }));
        await page.route("**/api/bff/documents?**", (route) => route.fulfill({ json: [{ ...state.fixture.document, file_type: "pdf", industry: "general", validation_warnings: [] }], headers: { "x-total-count": "1" } }));
      }
      await page.goto(variant.includes("intake") ? "http://127.0.0.1:3231/dashboard/upload" : `http://127.0.0.1:3231/dashboard/document/${id}`);
      await expect(page.getByRole("heading", { name: variant.includes("intake") ? "Invoice Upload & Intake Hub" : variant === "mobile" ? "Captured details" : variant === "not-found" ? "Document not found" : variant === "retrieval-failed" ? "Document retrieval failed" : "Document Intelligence Workbench", exact: true })).toBeVisible();
      if (variant === "editing") await page.getByRole("button", { name: "Edit / Correct fields" }).click();
      await page.evaluate(() => document.fonts.ready);
      const out = path.join(root, "visual-evidence/hermes");
      const device = variant.startsWith("mobile") ? "mobile" : "desktop";
      const directory = path.join(out, device, screenId);
      fs.mkdirSync(directory, { recursive: true });
      await page.screenshot({ path: path.join(directory, "application.png"), fullPage: false });
      const originalPath = path.join("/home/developer/stitch-recovery", reference.image.path);
      fs.mkdirSync(path.join(out, "references"), { recursive: true });
      const referenceName = `${screenId}${path.extname(originalPath)}`;
      fs.copyFileSync(originalPath, path.join(out, "references", referenceName));
      const sourceFiles = ["frontend/src/app/dashboard/document/[id]/page.tsx", "frontend/src/app/dashboard/upload/page.tsx", "frontend/src/components/documents/DocumentWorkbench.tsx", "frontend/src/components/documents/document-workbench.css", "frontend/src/components/documents/InvoiceIntakeHub.tsx", "frontend/src/components/documents/invoice-intake.css", "frontend/src/hooks/useUpload.ts", "frontend/tests/e2e/hermes-capture.spec.ts", "frontend/package-lock.json"];
      const hashes = Object.fromEntries(sourceFiles.map((file) => [file, createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex")]));
      const record = {
        screen_id: screenId, title: reference.title, source_commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), source_hashes: hashes,
        viewport, device_scale_factor: 2, full_page: false, runtime: "local Next.js production build", backend: "Playwright intercepted synthetic BFF responses; not live backend acceptance", application: `${device}/${screenId}/application.png`, reference: `references/${referenceName}`, reference_sha256: reference.image.sha256,
        console_errors: consoleErrors, status: "open-visual-differences", data_equivalence: "partial; synthetic content is not yet a complete transcription of every reference field",
        open_discrepancies: ["Shared layout remains the published legacy shell pending FreePi 1 independent visual approval.", "Exact per-state structure is not yet reproduced; this is a functional batch, not visual acceptance.", "Material Symbols icons have not yet replaced Lucide on these surfaces.", ...(sourceMissing ? ["No authorized source preview is present in this synthetic fixture; reference document preview remains unmatched."] : []), ...(variant.includes("intake") ? ["Reference image and HTML differ. Original image retained for comparison; canonical generation decision remains open.", "Unsupported format/limit and worker-health assertions are not copied from the prototype.", "Only one synthetic queue row is loaded; reference queue contents are not yet equivalent."] : [])],
      };
      fs.mkdirSync(path.join(out, "records"), { recursive: true });
      fs.writeFileSync(path.join(out, "records", `${screenId}.json`), JSON.stringify(record, null, 2) + "\n");
      await context.close();
      expect(consoleErrors).toEqual([]);
    });
  }
}
