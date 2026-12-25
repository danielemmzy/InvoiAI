import { expect, test, type Page } from "@playwright/test";

/**
 * AP admission gate — functional verification with real outgoing mutation counts.
 *
 * The Product Owner reported that opening an exception and returning to AP
 * restarted document processing. This spec mounts the real AP processing screen
 * against deterministic BFF responses and counts the actual `POST .../select`
 * mutations, so the guarantee is measured at the network boundary rather than
 * asserted from rendered copy.
 */

const DOCUMENT_ID = "doc-selection-fixture";
const WORKSPACE_ID = "ws-selection-fixture";

async function mountApProcessing(page: Page, apStatus: string | null) {
  const counters = { select: 0, run: 0, status: 0 };

  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3210" },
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
  }, { workspace: WORKSPACE_ID });

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path.endsWith("/workspaces")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ id: WORKSPACE_ID, name: "Local test workspace", type: "business" }]),
      });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ permissions: ["finance:manage", "finance:view"] }),
      });
      return;
    }
    if (path.endsWith(`/ap/documents/${DOCUMENT_ID}/status`)) {
      counters.status += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: DOCUMENT_ID,
          ap_enabled: true,
          ap_status: apStatus,
          ap_match_mode: null,
          purchase_order_id: null,
          goods_receipt_id: null,
          gl_coding_status: null,
        }),
      });
      return;
    }
    if (path.endsWith(`/ap/documents/${DOCUMENT_ID}/select`)) {
      counters.select += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    if (path.endsWith(`/ap/documents/${DOCUMENT_ID}/run`)) {
      counters.run += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ queued: false, document_id: DOCUMENT_ID }) });
      return;
    }
    if (path.includes("/documents/") && path.endsWith("/intelligence")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          document: { id: DOCUMENT_ID, file_name: "local-synthetic.pdf", document_type: "invoice", status: "ready", currency: "GBP" },
          structured_data: { industry: "general", sections: { document: {} } },
          line_items: [],
          ocr: null,
          source_document: null,
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  await page.goto(`/dashboard/document/${DOCUMENT_ID}/ap-processing`);
  return counters;
}

test("an invoice already in the AP workflow is never re-selected when matching options open", async ({ page }) => {
  const counters = await mountApProcessing(page, "matching");

  const openMatching = page.getByRole("button", { name: /Review matching options/i });
  await expect(openMatching).toBeVisible();
  await openMatching.click();
  await page.waitForTimeout(400);

  expect(counters.select, "an admitted invoice must not be sent back to the start").toBe(0);

  // Close and reopen the panel — a remount must not select either.
  await page.getByRole("button", { name: /Close matching options/i }).click();
  await page.getByRole("button", { name: /Review matching options/i }).click();
  await page.waitForTimeout(400);
  expect(counters.select).toBe(0);
  expect(counters.run).toBe(0);
});

test("an invoice with no AP status is not admitted by merely loading or reloading the page", async ({ page }) => {
  const counters = await mountApProcessing(page, null);

  // The matching panel is not offered while the authoritative state is unset, so
  // nothing can dispatch a first admission from this surface.
  await page.waitForTimeout(600);
  expect(counters.select, "loading the page never admits an invoice").toBe(0);
  expect(counters.run).toBe(0);

  await page.reload();
  await page.waitForTimeout(600);
  expect(counters.select, "a reload never admits an invoice").toBe(0);
  expect(counters.run).toBe(0);

  // The document identity from the route is the one that was read — never another.
  expect(counters.status, "the authoritative status was actually read").toBeGreaterThan(0);
});

/**
 * A genuinely authorisable first admission: the document page mounts the matching panel
 * for an invoice whose authoritative status response carries an explicit `ap_status: null`
 * for this exact document.
 */
test("one genuinely authorised first admission dispatches exactly once", async ({ page }) => {
  const DOC = "doc-first-admission";
  const WS = "ws-selection-fixture";
  let selects = 0;
  const seen: string[] = [];

  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3210" },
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
  }, { workspace: WS });

  await page.route("**/api/bff/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    seen.push(path);
    if (path.endsWith("/workspaces")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: WS, name: "Local test workspace", type: "business" }]) });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ permissions: ["finance:manage", "finance:view"] }) });
      return;
    }
    if (path.endsWith(`/ap/documents/${DOC}/status`)) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: DOC, ap_enabled: true, ap_status: null }) });
      return;
    }
    if (path.endsWith(`/ap/documents/${DOC}/select`)) {
      selects += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    if (path.endsWith(`/documents/${DOC}/intelligence`)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          document: { id: DOC, file_name: "synthetic-first-admission.pdf", document_type: "invoice", status: "ready", currency: "GBP", capture_status: "complete", intelligence_status: "not_requested" },
          structured_data: { industry: "general", sections: { document: {} } },
          line_items: [], ocr: null, source_document: null,
        }),
      });
      return;
    }
    if (path.endsWith(`/documents/${DOC}`)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: DOC, file_name: "synthetic-first-admission.pdf", document_type: "invoice", status: "ready", currency: "GBP", capture_status: "complete", intelligence_status: "not_requested", human_review_status: "pending" }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  await page.goto(`/dashboard/document/${DOC}?ap=1`);
  await page.waitForTimeout(1500);

  // The document page mounts the matching panel directly, so the selection decision
  // happens without any extra click. Exactly one admission is authorised.
  expect(selects, `a first admission dispatches exactly one selection; saw ${JSON.stringify(seen)}`).toBe(1);

  await page.reload();
  await page.waitForTimeout(1500);
  expect(selects, "a reload must not re-dispatch the selection").toBe(1);
});
