import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The Upload-to-Approval journey, as one continuous walk.
 *
 * FreePi 2 owns the document-specific half of the workflow: intake review, extraction correction,
 * matching, GL coding and the submission that hands an invoice to a human approver. Every earlier
 * lane checks one screen; this one checks that the screens are a workflow — that the server's
 * answer at step N is what makes step N+1 possible, and that the refusals are real.
 *
 * The fixture behind it (`harness/fixtures.mjs`, `variant: "journey"`) keeps state on purpose:
 * a review decision moves the document, a matching run unlocks coding, and a submission before
 * coding is complete is answered 409. A stateless mock could not prove any of that.
 *
 * Fixture-backed, not authenticated staging (MV-01 stands).
 */

const WORKSPACE = {
  id: "local-workspace-visual",
  name: "Northwind Trading Ltd",
  type: "business",
  role: "owner",
};

type ExtraRoute = { path: string; status?: number; body: unknown; method?: string };

async function seed(page: Page, extra: ExtraRoute[] = []) {
  const fixturePath = path.resolve(process.cwd(), "../visual-evidence/freepi2/harness/fixtures.mjs");
  const fixtures = (await import(pathToFileURL(fixturePath).href)) as {
    makeHandler: (options?: Record<string, unknown>) => (route: unknown) => Promise<void>;
  };
  const handler = fixtures.makeHandler({ variant: "journey" });
  await page.route("**/api/bff/**", async (route, request) => {
    const target = new URL(request.url()).pathname;
    const override = extra.find(
      (item) => target.includes(item.path) && (!item.method || item.method === request.method())
    );
    if (override) {
      return route.fulfill({
        status: override.status ?? 200,
        contentType: "application/json",
        body: JSON.stringify(override.body),
      });
    }
    return handler(route);
  });
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: "journey-user", email: "dana.okafor@example.test", plan: "business" },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      })
    );
  }, WORKSPACE);
}

/** Step 1 — upload one invoice and land on the document it created. */
async function uploadOneInvoice(page: Page) {
  await page.goto("/dashboard/upload");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "INV-2025-9001.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 journey fixture"),
  });
  await page.getByRole("button", { name: /^Upload (1 document|invoice)$/i }).click();
  await page.waitForURL(/\/dashboard\/document\/doc-journey/, { timeout: 30_000 });
}

/** Step 2 — the intake review decision, which is not financial approval. */
async function acceptForIntake(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const accept = page.getByRole("button", { name: "Accept document" });
  // The narrow composition keeps the decision inside the review sheet, so open it first.
  const sheetTrigger = page.locator('button[title="Open intake review"]');
  await expect(accept.or(sheetTrigger).first()).toBeVisible({ timeout: 20_000 });
  if ((await accept.count()) === 0) await sheetTrigger.first().click();
  await accept.first().click();
  await expect(page.getByText(/Accepted for intake/i).first()).toBeVisible();
}

/** Step 3 — match the invoice against a PO and a confirmed goods receipt. */
async function matchThreeWay(page: Page) {
  await page.goto("/dashboard/document/doc-journey/ap-processing");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /Invoice processing progress/i })).toBeVisible();
  await page.getByRole("button", { name: "Review matching options" }).click();
  await page.getByRole("button", { name: /3-way/i }).first().click();
  await page.locator("#ap-matching-panel select").first().selectOption("po-99412");
  // The receipt select only exists once a PO is chosen, and only offers confirmed receipts.
  const receiptSelect = page.locator("#ap-matching-panel select").nth(1);
  await expect(receiptSelect).toBeVisible();
  await receiptSelect.selectOption("grn-4410");
  await page.getByRole("button", { name: /Start 3-way match/i }).click();
  // Matching is done only when the server's own status says coding is the current stage: the page
  // renders the persisted answer, it never assumes the run it just sent succeeded.
  await expect(page.getByText(/Every line needs a GL account/i).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('select[aria-label^="Select GL account for"]')).toHaveCount(3);
}

/** Step 4 — code every line, then approve the coding as its own step. */
async function codeAndApprove(page: Page) {
  const selects = page.locator('select[aria-label^="Select GL account for"]');
  await expect(selects).toHaveCount(3);
  await selects.nth(0).selectOption("gl-6200");
  await expect(page.getByText(/1 of 3 lines coded/i)).toBeVisible();
  await selects.nth(1).selectOption("gl-6300");
  await selects.nth(2).selectOption("gl-1400");
  await expect(page.getByText(/All lines coded/i)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Approve line coding" }).click();
  await expect(page.getByText(/Ready for approval/i)).toBeVisible({ timeout: 15_000 });
}

test.describe("Upload-to-Approval journey", () => {
  test("one document is uploaded, reviewed, corrected, matched, coded and submitted", async ({ page }) => {
    await seed(page);
    await uploadOneInvoice(page);

    // Step 1 → 2: the document the upload created is the one the reviewer opens.
    await expect(page.getByText("INV-2025-9001.pdf").first()).toBeVisible();
    await acceptForIntake(page);

    // Step 2 → 3: a correction is a keyed header edit with an attestation, and it survives the
    // read-back — the screen re-reads the document instead of trusting its own edit.
    await page.goto("/dashboard/document/doc-journey/manual");
    await page.getByLabel(/Vendor \/ Supplier Entity/i).fill("Apex Industrial Supply Co. (corrected)");
    await page.getByLabel(/Invoice Number/i).fill("INV-2025-9001");
    await page.getByLabel(/^Total/i).fill("18450");
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: /Commit Extraction/i }).click();
    await page.waitForURL(/\/dashboard\/document\/doc-journey$/, { timeout: 30_000 });
    await expect(page.getByRole("textbox", { name: "Supplier" })).toHaveValue("Apex Industrial Supply Co. (corrected)");

    // Step 3 → 4: matching is what makes coding reachable.
    await matchThreeWay(page);
    await codeAndApprove(page);

    // Step 5: submission hands the invoice to a human; it never pays anything.
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await page.waitForURL(/\/dashboard\/approvals/, { timeout: 30_000 });
    // The queue shows the corrected identity the workflow carried with it, and a real figure.
    await expect(page.getByRole("heading", { level: 1, name: "Approvals" })).toBeVisible();
    await expect(page.getByText(/Apex Industrial Supply Co\. \(corrected\)/).first()).toBeVisible();
    await expect(page.getByText(/\$NaN/)).toHaveCount(0);
    // The approved AP-03 board labels the row action `Review`.
    await expect(page.getByRole("link", { name: "Review" }).first()).toBeVisible();
  });

  test("submission is unreachable until matching and coding are both finished", async ({ page }) => {
    await seed(page);
    await uploadOneInvoice(page);
    await acceptForIntake(page);

    await page.goto("/dashboard/document/doc-journey/ap-processing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // A pending invoice offers no submission at all — the refusal is structural, not a toast.
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
    await expect(page.getByText(/Ready for approval/i)).toHaveCount(0);

    // Matching alone still does not unlock it: GL coding is a separate, later stage.
    await matchThreeWay(page);
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Approve line coding" })).toHaveCount(0);
  });

  test("a refused submission is reported as unconfirmed and never shown as success", async ({ page }) => {
    await seed(page, [
      {
        path: "/ap/documents/doc-journey/submit-for-approval",
        method: "POST",
        status: 409,
        body: { detail: "The approval workflow changed; refresh the invoice status." },
      },
    ]);
    await uploadOneInvoice(page);
    await acceptForIntake(page);
    await matchThreeWay(page);
    await codeAndApprove(page);

    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(page.getByText(/Submission was not confirmed/i)).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/dashboard\/approvals/);
  });

  test("a status read that fails is never turned into a submittable invoice", async ({ page }) => {
    await seed(page, [
      {
        path: "/ap/documents/doc-journey/status",
        method: "GET",
        status: 500,
        body: { detail: "AP status service unavailable" },
      },
    ]);
    await page.goto("/dashboard/document/doc-journey/ap-processing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/Status refresh failed/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Ready for approval/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Submit for approval" })).toHaveCount(0);
  });

  test("a sparse approval-history row is reported, not allowed to crash the route", async ({ page }) => {
    // Regression: the panel read `timeline.workflow.workflow_type` off each entry, so one run
    // without its `workflow` block threw the whole AP-processing route into the error boundary.
    await seed(page, [
      {
        path: "/approvals/document/doc-journey/history",
        method: "GET",
        body: [{ id: "timeline-without-workflow", steps: [] }],
      },
    ]);
    await page.goto("/dashboard/document/doc-journey/ap-processing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/Approval history is unavailable for this user/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("navigation", { name: /Invoice processing progress/i })).toBeVisible();
  });

  test("a malformed nested approval history is reported as partial, not crashed", async ({ page }) => {
    // Kevin's finding: the panel validated only `workflow.id` and then called `.replaceAll` on
    // `workflow.workflow_type`, `workflow.status`, `step.decision` and `event.action`. A row
    // with a workflow block but no type, a step with no name and an event with no action took
    // the AP-processing route into the error boundary.
    await seed(page, [
      {
        path: "/approvals/document/doc-journey/history",
        method: "GET",
        body: [
          {
            workflow: { id: "wf-good", status: "in_progress", workflow_type: "invoice_approval" },
            steps: [
              { id: "step-good", step_name: "AP approval", approver_role: "finance_manager", decision: null },
              { id: "step-broken" },
              // A decision that was returned but is not text: the panel must not call it Pending.
              { id: "step-numeric-decision", step_name: "Controller approval", approver_role: "controller", decision: 42 },
            ],
            history: [
              { id: "ev-good", action: "step_created", old_status: "pending", new_status: "open", created_at: "2026-11-01T10:00:00Z" },
              { id: "ev-broken" },
            ],
          },
          { workflow: { id: "wf-broken", status: "in_progress" }, steps: [], history: [] },
        ],
      },
    ]);
    await page.goto("/dashboard/document/doc-journey/ap-processing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // The readable workflow still renders; the unreadable parts are named, not hidden.
    await expect(page.getByText(/invoice approval/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-approval-history-gap="true"]')).toContainText(/could not be read/i);
    await expect(page.getByText(/1 approval workflow, 1 step, 1 recorded event, 1 recorded decision/i)).toBeVisible();
    // Financial correctness: an unreadable recorded decision is never reported as Pending.
    await expect(page.locator('[data-approval-step-decision="unreadable"]')).toHaveText(/Decision not readable/i);
    await expect(page.locator('[data-approval-step-decision="unreadable"]')).not.toHaveText(/Pending/i);
    // The genuinely open step is still allowed to say Pending.
    await expect(page.locator('[data-approval-step-decision="open"]')).toHaveText(/Pending/i);
    // And the route itself never fell into the error boundary.
    await expect(page.getByRole("navigation", { name: /Invoice processing progress/i })).toBeVisible();
    await expect(page.getByText(/Approval history is unavailable for this user/i)).toHaveCount(0);
  });

  test("the same journey runs in the mobile composition without overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page);
    await uploadOneInvoice(page);
    await acceptForIntake(page);
    await matchThreeWay(page);
    await codeAndApprove(page);

    await page.getByRole("button", { name: "Submit for approval" }).click();
    await page.waitForURL(/\/dashboard\/approvals/, { timeout: 30_000 });
    await expect(page.getByRole("navigation", { name: /Mobile navigation/i })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test("returning from Exceptions preserves confirmed AP progress without dispatching again", async ({ page }) => {
  await seed(page);
  const documentId = "doc-journey";
  const statusPath = `/ap/documents/${documentId}/status`;
  let reads = 0;
  const writes: string[] = [];
  let hold = false;
  let fail = false;
  let release: (() => void) | undefined;
  const releaseHeldRead = () => release?.();
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "POST" && /\/(prepare|run|process|retry)$/.test(pathname)) writes.push(pathname);
  });
  await page.route(`**${statusPath}`, async (route) => {
    reads += 1;
    if (hold) await new Promise<void>((resolve) => { release = resolve; });
    if (fail) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Temporary status read failure" }) });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      id: documentId, ap_enabled: true, ap_status: "match_exception",
      processing_progress: 53, processing_step: "matching", processing_message: "Matching needs review",
      updated_at: "2026-11-01T10:00:00Z",
    }) });
  });
  await page.goto(`/dashboard/document/${documentId}/ap-processing`);
  await expect(page.getByRole("progressbar", { name: "Invoice processing progress" })).toHaveAttribute("aria-valuenow", "53");
  await page.getByRole("link", { name: "Open exception queue" }).click();
  await expect(page).toHaveURL(/\/dashboard\/ap\/exceptions/);
  hold = true;
  await page.goBack();
  await expect(page).toHaveURL(/\/ap-processing/);
  await expect(page.getByRole("progressbar", { name: "Invoice processing progress" })).toHaveAttribute("aria-valuenow", "53");
  await expect(page.getByText("Refreshing saved workflow status…")).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(1);
  hold = false;
  releaseHeldRead();
  await expect(page.getByText("Matching needs review").first()).toBeVisible();
  // A second return with a failed status request keeps the last confirmed progress.
  await page.getByRole("link", { name: "Open exception queue" }).click();
  await expect(page).toHaveURL(/\/dashboard\/ap\/exceptions/);
  fail = true;
  await page.goBack();
  await expect(page.getByText(/Status refresh failed/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("progressbar", { name: "Invoice processing progress" })).toHaveAttribute("aria-valuenow", "53");

  // A hard reload is allowed to lose the in-memory cache, never to invent a new workflow.
  fail = false;
  hold = true;
  release = undefined;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("Loading saved workflow…")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Invoice processing progress" })).toHaveCount(0);
  await expect.poll(() => Boolean(release)).toBe(true);
  hold = false;
  releaseHeldRead();
  await expect(page.getByRole("progressbar", { name: "Invoice processing progress" })).toHaveAttribute("aria-valuenow", "53");
  expect(writes).toEqual([]);
});
