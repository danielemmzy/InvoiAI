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
  // Approved AP-05 board (Premium V3 Screen Review p15 top panel): one primary
  // footer action, "Upload selected files".
  await page.getByRole("button", { name: /^Upload selected files$/i }).click();
  await page.waitForURL(/\/dashboard\/document\/doc-journey/, { timeout: 30_000 });
}

/** Step 2 — the intake review decision, which is not financial approval. */
async function acceptForIntake(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Two approved compositions of the one AP-08 board: the narrow panel keeps the
  // decision inside its review sheet (`Accept document`), the desktop panel carries
  // it on the single primary action (`Confirm extraction and continue`).
  const sheetTrigger = page.locator('button[title="Open intake review"]');
  const desktopPrimary = page.getByRole("button", { name: "Confirm extraction and continue" });
  await expect(sheetTrigger.or(desktopPrimary).first()).toBeVisible({ timeout: 20_000 });
  if ((await sheetTrigger.count()) > 0) {
    await sheetTrigger.first().click();
    await page.getByRole("button", { name: "Accept document" }).first().click();
    await expect(page.getByText(/Accepted for intake/i).first()).toBeVisible();
    return;
  }
  // The desktop primary validates the header it is about to save, and this
  // extraction returned no invoice number or invoice date, so the reviewer keys
  // them. Nothing here approves an invoice: it records the intake decision.
  await page.getByLabel("Invoice number").first().fill("INV-2025-9001");
  await page.getByLabel("Invoice date").first().fill("2026-10-12");
  await page.getByRole("button", { name: "Confirm extraction and continue" }).first().click();
  await page.waitForURL(/\/dashboard\/document\/doc-journey\/ap-processing/, { timeout: 30_000 });
}

/** Step 3 — match the invoice against a PO and a confirmed goods receipt. */
async function matchThreeWay(page: Page) {
  // The approved AP-10 board is the matching STEP of the invoice workflow, so the
  // journey enters it as a step: the pinned action bar is what confirms the match
  // and carries the invoice on to coding.
  await page.goto("/dashboard/document/doc-journey/ap-processing?step=matching");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /Invoice processing progress/i })).toBeVisible();
  // The approved AP-10 board (p18 lower panel) states the mode in a labelled
  // `Match type` select; three-way is what unlocks the receipt field.
  await page.getByLabel("Match type").selectOption("three_way");
  await page.getByLabel("Purchase order", { exact: true }).selectOption("po-99412");
  // The receipt select only exists once a PO is chosen, and only offers confirmed receipts.
  const receiptSelect = page.getByLabel("Receipt", { exact: true });
  await expect(receiptSelect).toBeVisible();
  await receiptSelect.selectOption("grn-4410");
  await page.getByRole("button", { name: "Confirm match and continue" }).click();
  // Matching is done only when the server's own answer moves the workflow on: the
  // AP-10 board opens the GL coding step it was told to open, and the AP-11 coding
  // board carries one labelled `GL account` select per invoice line it was given.
  await page.waitForURL(/ap-processing\?step=coding/, { timeout: 15_000 });
  await expect(page.locator('select[id^="gl-account-"]')).toHaveCount(3);
}

/** Step 4 — code every line, then approve the coding as its own step. */
async function codeAndApprove(page: Page) {
  const selects = page.locator('select[id^="gl-account-"]');
  await expect(selects).toHaveCount(3);
  await selects.nth(0).selectOption("gl-6200");
  await expect(page.getByText(/1 of 3 lines coded/i)).toBeVisible();
  await selects.nth(1).selectOption("gl-6300");
  await selects.nth(2).selectOption("gl-1400");
  await expect(page.getByText(/All lines coded/i)).toBeVisible({ timeout: 15_000 });
  // The AP-11 stage footer approves the coding and moves to the approval stage.
  await page.getByRole("button", { name: "Confirm coding and continue" }).click();
  await page.waitForURL(/ap-processing\?step=approval/, { timeout: 15_000 });
}

test.describe("Upload-to-Approval journey", () => {
  test("one document is uploaded, reviewed, corrected, matched, coded and submitted", async ({ page }) => {
    await seed(page);
    await uploadOneInvoice(page);

    // Step 1 → 2: the document the upload created is the one the reviewer opens.
    // The approved AP-08 board opens on the workbench for that document.
    await expect(page.getByRole("heading", { level: 1, name: "Document workbench · review" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Document workflow steps" })).toBeVisible();
    await acceptForIntake(page);

    // Step 2 → 3: a correction is a keyed header edit with an attestation, and it survives the
    // read-back — the screen re-reads the document instead of trusting its own edit.
    await page.goto("/dashboard/document/doc-journey/manual");
    await page.getByLabel(/Vendor \/ Supplier Entity/i).fill("Apex Industrial Supply Co. (corrected)");
    await page.getByLabel(/Invoice Number/i).fill("INV-2025-9001");
    await page.getByLabel(/^Total/i).fill("18450");
    // The approved AP-09 board records the keyed correction with one primary action; it
    // returns to the AP-08 review, which re-reads the document rather than trusting the edit.
    await page.getByRole("button", { name: /Save and return to review/i }).click();
    await page.waitForURL(/\/dashboard\/document\/doc-journey$/, { timeout: 30_000 });
    // AP-08 states the supplier in a keyed header field with a supplier datalist.
    await expect(page.getByLabel("Supplier")).toHaveValue("Apex Industrial Supply Co. (corrected)");

    // Step 3 → 4: matching is what makes coding reachable.
    await matchThreeWay(page);
    await codeAndApprove(page);

    // Step 5: submission hands the invoice to a human; it never pays anything.
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await page.waitForURL(/\/dashboard\/approvals/, { timeout: 30_000 });
    // The queue shows the corrected identity the workflow carried with it, and a real figure.
    await expect(page.getByRole("heading", { level: 1, name: "Approval decision" })).toBeVisible();
    await expect(page.getByText(/Apex Industrial Supply Co\. \(corrected\)/).first()).toBeVisible();
    await expect(page.getByText(/\$NaN/)).toHaveCount(0);
    // The approved AP-14 board carries the queue the submission landed in.
    await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(/INV-2025-9001/);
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
    await expect(page.getByRole("button", { name: "Confirm coding and continue" })).toBeVisible();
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
