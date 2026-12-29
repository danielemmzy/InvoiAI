import { expect, test } from "@playwright/test";

const documentId = "local-intake-fixture";
const workspaceId = "local-workspace-fixture";

async function openPendingIntakeDocument(page: import("@playwright/test").Page) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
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

  await page.route("**/api/bff/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith("/workspaces")
      ? [{ id: workspaceId, name: "Local test workspace", type: "business" }]
      : [];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.route(`**/api/bff/documents/${documentId}**`, async (route) => {
    const request = route.request();
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/review")) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, document_id: documentId, decision: "approve", deleted: false }),
      });
      return;
    }

    if (new URL(request.url()).pathname.endsWith("/intelligence")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          document: {
            id: documentId,
            file_name: "local-synthetic.pdf",
            document_type: "invoice",
            status: "ready",
            capture_status: "complete",
            human_review_status: "pending",
            intelligence_status: "not_requested",
            currency: "USD",
          },
          structured_data: { industry: "general", sections: { document: {} } },
          line_items: [],
          ocr: null,
          source_document: null,
          analysis: null,
          vendor: null,
          ready: true,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: documentId,
        status: "ready",
        document_type: "invoice",
        file_name: "local-synthetic.pdf",
        capture_status: "complete",
        human_review_status: "pending",
        currency: "USD",
      }),
    });
  });

  // The approved AP-08 board states the intake decision in its review sheet on the
  // narrow composition (the desktop panel carries it on its one primary action), so
  // these contracts are read where the decision is actually stated.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/document/${documentId}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Status from document record/ }).click();
  await expect(page.getByRole("dialog", { name: "Intake review" })).toBeVisible({ timeout: 15_000 });
}

test("B07/B08: intake acceptance is separate from AP financial approval", async ({ page }) => {
  await openPendingIntakeDocument(page);
  let reviewCalls = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/review?decision=approve")) reviewCalls += 1;
  });

  await page.getByRole("button", { name: "Accept document" }).click();

  await expect(page.getByText("Accepted for intake. Financial approval remains a separate AP workflow.")).toBeVisible();
  expect(reviewCalls).toBe(1);
});

test("B08: repeated intake acceptance clicks submit once", async ({ page }) => {
  await openPendingIntakeDocument(page);
  let reviewCalls = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/review?decision=approve")) reviewCalls += 1;
  });

  const accept = page.getByRole("button", { name: "Accept document" });
  await accept.evaluate((button) => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  await expect(page.getByText("Accepted for intake. Financial approval remains a separate AP workflow.")).toBeVisible();
  expect(reviewCalls).toBe(1);
});
