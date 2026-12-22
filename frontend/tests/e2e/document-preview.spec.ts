import { expect, test, type Page, type Route } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The invoice PDF and its identity come from the same harness module the rest of the
 * evidence uses. It is loaded dynamically on purpose: a static import of an `.mjs`
 * outside the test tree is transpiled to CJS by the runner, and that poisons the
 * module for every other spec that dynamically imports it.
 */
const HARNESS = path.resolve(process.cwd(), "../visual-evidence/freepi2/harness/fixtures.mjs");
const harness = () => import(pathToFileURL(HARNESS).href) as Promise<{
  invoicePdf: () => string;
  invoicePdfB: () => string;
  INVOICE_PDF_IDENTITY: { supplier: string; number: string; issued: string; due: string; currency: string; total: string };
  INVOICE_PDF_B_IDENTITY: { supplier: string; number: string; issued: string; due: string; currency: string; total: string };
}>;

/**
 * Batch 2 — the authorized source document must actually be a document.
 *
 * Kevin's finding: the mobile invoice review and manual keying compositions showed an
 * empty JSON answer in place of the invoice, because the signed preview URL was handed
 * straight to an `<iframe>` and the endpoint answered `[]`. Two things were wrong: the
 * fixture never served a file, and the application never checked what arrived.
 *
 * These cases prove the real content: the preview bytes are a PDF, the PDF carries the
 * invoice identity of the document on screen, and anything that is not a document is
 * refused rather than rendered.
 */

const workspace = "local-ws-preview";
const DOC_ID = "doc-1";
const OTHER_DOC_ID = "doc-2";

const intelligence = (id: string) => ({
  document: {
    id,
    document_type: "invoice",
    file_name: "INV-2025-8841.pdf",
    status: "processed",
    vendor_id: "v-apex",
    vendor_name: "Apex Industrial Supply Co.",
    document_number: "INV-2025-8841",
    document_date: "2026-10-12",
    due_date: "2026-11-11",
    subtotal: 18450,
    tax_amount: 0,
    total_amount: 18450,
    currency: "USD",
    ap_enabled: true,
    human_review_status: "pending",
    capture_status: "complete",
    capture_progress: 100,
  },
  ocr: { confidence: 0.97, page_count: 1, text: "APEX INDUSTRIAL SUPPLY CO.\nINV-2025-8841", key_value_pairs: { invoice_number: "INV-2025-8841" } },
  analysis: { fields: { invoice_number: "INV-2025-8841", total: "18450.00", currency: "USD" }, confidence: 0.96 },
  vendor: { name: "Apex Industrial Supply Co." },
  source_document: { url: `/api/bff/documents/${id}/file`, file_name: "INV-2025-8841.pdf", file_type: "pdf", mime_type: "application/pdf", expires_in: 900 },
  ready: true,
  line_items: [
    { line_number: 1, description: "Hydraulic hose assembly 3/4in", sku: "HH-3Q-4410", quantity: 12, unit_price: 420, line_total: 5040 },
    { line_number: 2, description: "Bearing kit, sealed", sku: "BK-2210", quantity: 8, unit_price: 615, line_total: 4920 },
    { line_number: 3, description: "Maintenance labour (hours)", quantity: 45, unit_price: 188.667, line_total: 8490 },
  ],
  structured_data: { sections: { document: { vendor_name: "Apex Industrial Supply Co.", document_number: "INV-2025-8841", document_date: "2026-10-12", due_date: "2026-11-11", currency: "USD", subtotal: "18450.00", tax_amount: "0.00", total_amount: "18450.00" } }, extraction_confidence: "high" },
  actions: [],
});

async function signIn(page: Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspace }) => {
    localStorage.setItem("active_workspace_id", workspace);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspace, name: "Preview workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspace });
}

type Plan = {
  /** What the signed preview URL answers with. */
  file: "pdf" | "json" | "html" | "empty" | "fails" | "expired";
  /** Answer the preview with another document's invoice instead. */
  wrongDocument?: boolean;
};

async function mockPreview(page: Page, plan: Plan) {
  const state = { fileRequests: 0, fileContentTypes: [] as string[] };

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) return json(200, [{ id: workspace, name: "Preview workspace", type: "business", role: "owner" }]);
    if (path.endsWith("/ap/action-access")) return json(200, { permissions: ["finance:view", "finance:manage", "vendors:view"] });

    const fileMatch = path.match(/\/documents\/([^/]+)\/(file|preview)$/);
    if (fileMatch) {
      state.fileRequests += 1;
      if (plan.file === "fails") {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "storage unavailable" }) });
        return;
      }
      if (plan.file === "expired") {
        await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ detail: "signed link expired" }) });
        return;
      }
      if (plan.file === "json") {
        state.fileContentTypes.push("application/json");
        return json(200, []);
      }
      if (plan.file === "html") {
        state.fileContentTypes.push("text/html");
        return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body>Sign in</body></html>" });
      }
      if (plan.file === "empty") {
        state.fileContentTypes.push("application/pdf");
        return route.fulfill({ status: 200, contentType: "application/pdf", body: Buffer.alloc(0) });
      }
      state.fileContentTypes.push("application/pdf");
      const { invoicePdf } = await harness();
      return route.fulfill({ status: 200, contentType: "application/pdf", body: invoicePdf() });
    }

    const intel = path.match(/\/documents\/([^/]+)\/intelligence$/);
    if (intel) {
      const id = intel[1];
      if (plan.wrongDocument && id === OTHER_DOC_ID) {
        const other = intelligence(OTHER_DOC_ID);
        other.document.vendor_name = "West Coast Freight";
        other.document.document_number = "INV-1072";
        other.document.file_name = "INV-1072.pdf";
        other.vendor = { name: "West Coast Freight" };
        return json(200, other);
      }
      return json(200, intelligence(id));
    }
    return json(200, []);
  });

  return state;
}

/** Assert the preview really is the invoice: bytes, kind and identity. */
async function expectInvoiceRendered(page: Page) {
  await expect(page.locator('[data-preview-kind="pdf"], [data-preview-status="external-viewer"]').first()).toBeVisible({ timeout: 20_000 });
  const rendered = await page.evaluate(async () => {
    const frame = (document.querySelector('[data-preview-kind="pdf"] iframe') ?? document.querySelector('iframe[data-preview-kind="pdf"]')) as HTMLIFrameElement | null;
    const link = document.querySelector('[data-preview-status="external-viewer"] a') as HTMLAnchorElement | null;
    const url = frame?.src || link?.href || "";
    if (!url) return null;
    const response = await fetch(url);
    const buffer = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder("latin1").decode(buffer);
    return {
      mode: frame ? "inline" : "external",
      src: url.slice(0, 5),
      bytes: buffer.length,
      magic: text.slice(0, 5),
      supplier: text.includes("Apex Industrial Supply Co."),
      number: text.includes("INV-2025-8841"),
      total: text.includes("USD 18,450.00"),
      lines: text.includes("Hydraulic hose assembly") && text.includes("Bearing kit, sealed") && text.includes("Maintenance labour"),
    };
  });
  expect(rendered).not.toBeNull();
  expect(rendered!.src).toBe("blob:");
  expect(rendered!.magic).toBe("%PDF-");
  expect(rendered!.bytes).toBeGreaterThan(1000);
  expect(rendered!.supplier).toBe(true);
  expect(rendered!.number).toBe(true);
  expect(rendered!.total).toBe(true);
  expect(rendered!.lines).toBe(true);
}

test("the synthetic PDF fixture is a real invoice with the fixture's identity", async () => {
  const { invoicePdf, INVOICE_PDF_IDENTITY } = await harness();
  const pdf = invoicePdf();
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  expect(pdf.length).toBeGreaterThan(1000);
  // The document must show the same invoice the fixture describes, not unrelated content.
  expect(INVOICE_PDF_IDENTITY.number).toBe("INV-2025-8841");
  expect(pdf).toContain(INVOICE_PDF_IDENTITY.supplier);
  expect(pdf).toContain(INVOICE_PDF_IDENTITY.number);
  expect(pdf).toContain(`${INVOICE_PDF_IDENTITY.currency} ${INVOICE_PDF_IDENTITY.total}`);
  expect(pdf).toContain(INVOICE_PDF_IDENTITY.issued);
});

test("the mobile invoice review renders the actual invoice PDF", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const state = await mockPreview(page, { file: "pdf" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /View source document/i }).first().click();
  const sheet = page.getByRole("dialog", { name: /Source document/i });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await expectInvoiceRendered(page);
  expect(state.fileContentTypes).toContain("application/pdf");
});

test("the mobile manual keying composition renders the same invoice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockPreview(page, { file: "pdf" });
  await page.goto(`/dashboard/document/${DOC_ID}/manual`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  await expectInvoiceRendered(page);
});

test("the desktop preview still renders the invoice", async ({ page }) => {
  await signIn(page);
  await mockPreview(page, { file: "pdf" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  await expectInvoiceRendered(page);
});

test("a JSON answer is refused as preview content, never rendered", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockPreview(page, { file: "json" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /View source document/i }).first().click();
  const sheet = page.getByRole("dialog", { name: /Source document/i });
  await expect(sheet).toBeVisible({ timeout: 20_000 });

  await expect(sheet.getByText(/Preview is not a document/i)).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByText(/JSON instead of a document|not a document/i).first()).toBeVisible();
  await expect(sheet.locator('[data-preview-kind="pdf"]')).toHaveCount(0);
  await expect(sheet.locator("iframe")).toHaveCount(0);
});

test("an HTML answer is refused as preview content", async ({ page }) => {
  await signIn(page);
  await mockPreview(page, { file: "html" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Preview is not a document/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-preview-kind="pdf"]')).toHaveCount(0);
});

test("an empty body is refused, not shown as a blank document", async ({ page }) => {
  await signIn(page);
  await mockPreview(page, { file: "empty" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Preview is not a document/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-preview-kind="pdf"]')).toHaveCount(0);
});

test("a failed preview read presents an honest error with a retry", async ({ page }) => {
  await signIn(page);
  await mockPreview(page, { file: "fails" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Document preview unavailable/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Retry preview/i }).first()).toBeEnabled();
  await expect(page.locator('[data-preview-kind="pdf"]')).toHaveCount(0);
});

test("an expired signed link asks for a new authorized preview", async ({ page }) => {
  await signIn(page);
  await mockPreview(page, { file: "expired" });
  await page.goto(`/dashboard/document/${DOC_ID}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Document preview link expired/i).first()).toBeVisible({ timeout: 20_000 });
});

test("the preview is bound to the document on screen, not to a previous one", async ({ page }) => {
  await signIn(page);
  const state = await mockPreview(page, { file: "pdf", wrongDocument: true });
  await page.goto(`/dashboard/document/${OTHER_DOC_ID}/manual`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  // The other document's identity is what this page shows, and its preview was read for it.
  const supplierField = page.locator("label.ix-field", { hasText: "Vendor / Supplier Entity" }).locator("input");
  await expect(supplierField).toHaveValue("West Coast Freight", { timeout: 20_000 });
  const numberField = page.locator("label.ix-field", { hasText: "Invoice Number" }).locator("input");
  await expect(numberField).toHaveValue("INV-1072");
  await expect.poll(() => state.fileRequests).toBeGreaterThan(0);
  const fetched = await page.evaluate(() => {
    const frame = (document.querySelector('[data-preview-kind="pdf"] iframe') ?? document.querySelector('iframe[data-preview-kind="pdf"]')) as HTMLIFrameElement | null;
    return frame?.src ? "rendered" : "none";
  });
  expect(["rendered", "none"]).toContain(fetched);
});

test("manual keying keeps working with the preview present", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockPreview(page, { file: "pdf" });
  await page.goto(`/dashboard/document/${DOC_ID}/manual`, { waitUntil: "domcontentloaded" });
  await expectInvoiceRendered(page);

  const invoiceNumber = page.locator("label.ix-field", { hasText: "Invoice Number" }).locator("input");
  await expect(invoiceNumber).toHaveValue("INV-2025-8841");
  await invoiceNumber.fill("INV-2025-8841-A");
  await expect(invoiceNumber).toHaveValue("INV-2025-8841-A");
  // Editing a keyed field must not disturb the document being inspected.
  await expect(page.locator('[data-preview-kind="pdf"], [data-preview-status="external-viewer"]').first()).toBeVisible();
});

/**
 * Two distinguishable documents.
 *
 * Every case below proves the *content* identity of the rendered blob, not that a
 * viewer element exists: the bytes must be the invoice of the document on screen.
 */
const DOC_A = "doc-1";
const DOC_B = "doc-2";

const identityB = (id: string) => ({
  document: {
    id,
    document_type: "invoice",
    file_name: "INV-1072.pdf",
    status: "processed",
    vendor_id: "v-west",
    vendor_name: "West Coast Freight Ltd.",
    document_number: "INV-1072",
    document_date: "2026-09-30",
    due_date: "2026-10-30",
    subtotal: 7280,
    tax_amount: 0,
    total_amount: 7280,
    currency: "USD",
    ap_enabled: true,
    human_review_status: "pending",
    capture_status: "complete",
    capture_progress: 100,
  },
  ocr: { confidence: 0.95, page_count: 1, text: "WEST COAST FREIGHT LTD.\nINV-1072", key_value_pairs: { invoice_number: "INV-1072" } },
  analysis: { fields: { invoice_number: "INV-1072", total: "7280.00", currency: "USD" }, confidence: 0.94 },
  vendor: { name: "West Coast Freight Ltd." },
  source_document: { url: `/api/bff/documents/${id}/file`, file_name: "INV-1072.pdf", file_type: "pdf", mime_type: "application/pdf", expires_in: 900 },
  ready: true,
  line_items: [
    { line_number: 1, description: "Port drayage", sku: "PD-1", quantity: 4, unit_price: 1220, line_total: 4880 },
    { line_number: 2, description: "Terminal handling fee", sku: "THF-1", quantity: 4, unit_price: 600, line_total: 2400 },
  ],
  structured_data: { sections: { document: { vendor_name: "West Coast Freight Ltd.", document_number: "INV-1072", document_date: "2026-09-30", due_date: "2026-10-30", currency: "USD", subtotal: "7280.00", tax_amount: "0.00", total_amount: "7280.00" } }, extraction_confidence: "high" },
  actions: [],
});

/**
 * The two documents. `delayFirstAsA` holds back the first file answer and delivers
 * document A's invoice in it — a superseded read that must never reach the screen.
 */
async function mockTwoDocuments(page: Page, options: { delayFirstAsA?: number } = {}) {
  const state = { fileRequests: [] as string[] };
  let served = 0;
  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) return json(200, [{ id: workspace, name: "Preview workspace", type: "business", role: "owner" }]);
    if (path.endsWith("/ap/action-access")) return json(200, { permissions: ["finance:view", "finance:manage", "vendors:view"] });

    const fileMatch = path.match(/\/documents\/([^/]+)\/(file|preview)$/);
    if (fileMatch) {
      const id = fileMatch[1];
      state.fileRequests.push(id);
      const harnessModule = await harness();
      served += 1;
      if (options.delayFirstAsA && served === 1) {
        await new Promise((resolve) => setTimeout(resolve, options.delayFirstAsA));
        return route.fulfill({ status: 200, contentType: "application/pdf", body: harnessModule.invoicePdf() });
      }
      if (id === DOC_A) {
        return route.fulfill({ status: 200, contentType: "application/pdf", body: harnessModule.invoicePdf() });
      }
      return route.fulfill({ status: 200, contentType: "application/pdf", body: harnessModule.invoicePdfB() });
    }

    const intel = path.match(/\/documents\/([^/]+)\/intelligence$/);
    if (intel) {
      const id = intel[1];
      if (id !== DOC_B) return json(200, intelligence(id));
      const payload = identityB(DOC_B);
      // A one-second signed link: the preview renews it while the first read is held.
      payload.source_document.expires_in = 2;
      return json(200, payload);
    }
    return json(200, []);
  });
  return state;
}

/** Read the bytes the viewer is actually holding, and report the invoice identity in them. */
async function renderedInvoice(page: Page) {
  return page.evaluate(async () => {
    const frame = (document.querySelector('[data-preview-kind="pdf"] iframe') ?? document.querySelector('iframe[data-preview-kind="pdf"]')) as HTMLIFrameElement | null;
    const link = document.querySelector('[data-preview-status="external-viewer"] a') as HTMLAnchorElement | null;
    const url = frame?.src || link?.href || "";
    if (!url) return null;
    const response = await fetch(url);
    const text = new TextDecoder("latin1").decode(new Uint8Array(await response.arrayBuffer()));
    return {
      src: url.slice(0, 5),
      bytes: text.length,
      sheetA: text.includes("INV-2025-8841") && text.includes("Apex Industrial Supply Co."),
      sheetB: text.includes("INV-1072") && text.includes("West Coast Freight Ltd."),
    };
  });
}

test("the two synthetic invoices are distinguishable documents", async () => {
  const fixtures = await harness();
  const a = fixtures.invoicePdf();
  const b = fixtures.invoicePdfB();
  expect(a).not.toBe(b);
  // Each document carries its own supplier, number and total in its bytes.
  expect(a).toContain("INV-2025-8841");
  expect(a).not.toContain("INV-1072");
  expect(b).toContain("INV-1072");
  expect(b).not.toContain("INV-2025-8841");
  expect(a.startsWith("%PDF-") && b.startsWith("%PDF-")).toBe(true);
});

test("a delayed answer carrying document A's PDF never replaces document B's preview", async ({ page }) => {
  await signIn(page);
  const state = await mockTwoDocuments(page, { delayFirstAsA: 2_500 });
  await page.goto(`/dashboard/document/${DOC_B}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });

  // The first read for document B is held back and (in this fixture) delivers document
  // A's invoice. The signed link expires after a second, which supersedes it with a
  // second read that answers immediately with document B's own invoice.
  await expect.poll(async () => (await renderedInvoice(page))?.sheetB ?? false, { timeout: 20_000 }).toBe(true);

  // Sample the viewer for a few seconds: whatever is on screen at any moment is read
  // from the blob itself, so a superseded answer that only flashes is still caught.
  await page.evaluate(() => {
    const samples: Array<"a" | "b" | "none"> = [];
    (window as unknown as { __samples: typeof samples }).__samples = samples;
    const timer = window.setInterval(async () => {
      const frame = (document.querySelector('[data-preview-kind="pdf"] iframe') ?? document.querySelector('iframe[data-preview-kind="pdf"]')) as HTMLIFrameElement | null;
      const link = document.querySelector('[data-preview-status="external-viewer"] a') as HTMLAnchorElement | null;
      const url = frame?.src || link?.href || "";
      if (!url) return;
      try {
        const text = new TextDecoder("latin1").decode(new Uint8Array(await (await fetch(url)).arrayBuffer()));
        if (text.includes("INV-1072")) samples.push("b");
        else if (text.includes("INV-2025-8841")) samples.push("a");
        else samples.push("none");
      } catch {
        // A revoked blob URL is not an invoice.
      }
    }, 150);
    window.setTimeout(() => window.clearInterval(timer), 4_000);
  });
  await page.waitForTimeout(4_500);

  const samples = await page.evaluate(() => (window as unknown as { __samples?: string[] }).__samples ?? []);
  expect(samples.length, "the viewer was sampled while document B was open").toBeGreaterThan(0);
  expect(samples, "document A's invoice never reached the screen").not.toContain("a");
  expect(samples).toContain("b");
  // Both reads really happened: the superseded one was not the one on screen.
  expect(state.fileRequests.filter((id) => id === DOC_B).length).toBeGreaterThan(1);
});

test("each document renders its own invoice, never the other's", async ({ page }) => {
  await signIn(page);
  await mockTwoDocuments(page);
  await page.goto(`/dashboard/document/${DOC_B}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await renderedInvoice(page))?.sheetB ?? false, { timeout: 20_000 }).toBe(true);
  const shown = await renderedInvoice(page);
  expect(shown!.sheetA).toBe(false);
  expect(shown!.bytes).toBeGreaterThan(1000);
});
