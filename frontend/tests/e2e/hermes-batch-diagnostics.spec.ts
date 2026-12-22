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

async function setup(
  page: Page,
  docs: Record<string, DocState>,
  calls: { retried: string[]; prepared: string[] },
  options: {
    unreadable?: string[];
    prepareFails?: Record<string, "refused" | "uncertain">;
    apStatusFails?: string[];
    /** Bodies a successful prepare answers with (`{ready, queued, mode}` in the real contract). */
    prepareBodies?: Record<string, unknown>;
    /** Authoritative AP status payloads; the default reports the document inside the AP workflow. */
    apStatuses?: Record<string, unknown>;
    /** Prepares that never answer, so the attempt stays in flight while the test looks at it. */
    prepareHangs?: string[];
  } = {},
) {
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
      if (options.unreadable?.includes(id)) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "Status read unavailable" }) });
        return;
      }
      body = fixtures[id] ?? { detail: "Document not found" };
    } else if (/\/ap\/documents\/[^/]+\/status$/.test(path)) {
      const id = path.split("/ap/documents/")[1].split("/")[0];
      if (options.apStatusFails?.includes(id)) {
        await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ detail: "No AP workflow for this document" }) });
        return;
      }
      // A real AP status from the backend enum: `ap_status` is `InvoiceAPStatus`, not the match
      // outcome, so `matched` would be a status this build must treat as inconclusive.
      body = options.apStatuses?.[id] ?? { ap_enabled: true, ap_status: "received" };
    } else if (/\/documents\/[^/]+\/retry-processing$/.test(path)) {
      calls.retried.push(path.split("/documents/")[1].split("/")[0]);
      body = { ok: true };
    } else if (path.endsWith("/ap/documents/" + path.split("/ap/documents/")[1]) && path.includes("/prepare")) {
      const id = path.split("/ap/documents/")[1].split("/")[0];
      calls.prepared.push(id);
      const failure = options.prepareFails?.[id];
      if (failure === "refused") {
        await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "Document is not ready for AP matching" }) });
        return;
      }
      if (failure === "uncertain") {
        // No response at all: the outcome of the mutation is unknown.
        await route.abort("connectionreset");
        return;
      }
      if (options.prepareHangs?.includes(id)) {
        // Never answer: the request is still outstanding when the browser reloads.
        await new Promise((resolve) => setTimeout(resolve, 20_000));
        return;
      }
      body = options.prepareBodies?.[id] ?? { ok: true };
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

  await expect(page.locator('[role="alert"].bdx-failure-banner')).toContainText("Extraction failed — the capture service reported this document as failed");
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
  await expect(page.getByText("1 document ready for AP matching.")).toBeVisible();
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

test("a failed status read is never presented as an OCR failure", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-e1": "complete", "doc-e2": "complete" }, calls, { unreadable: ["doc-e1"] });
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-e1,doc-e2&doc=doc-e1`);

  // The read failure is reported as a read problem, not as a parser exception.
  await expect(page.getByText("Status read failed — extraction state unknown")).toBeVisible();
  await expect(page.getByText(/This is a failed status read, not an extraction failure/)).toBeVisible();
  await expect(page.getByText(/OCR extraction failed/)).toHaveCount(0);
  await expect(page.getByText(/parser exception threshold exceeded/)).toHaveCount(0);
  // No parser-exception KPI count and no re-queue were fabricated.
  await expect(page.locator(".ix-kpi", { hasText: "Parser exceptions" }).locator(".ix-kpi-value")).toHaveText("0");
  await expect(page.getByRole("button", { name: /Retry failed document/ })).toBeDisabled();
  expect(calls.retried).toEqual([]);
});

test("retry re-queues the failed document even when a healthy document is focused", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-f1": "complete", "doc-f2": "failed" }, calls);
  // doc-f1 (healthy) is the focused document.
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-f1,doc-f2&doc=doc-f1`);

  await page.getByRole("button", { name: /Retry failed document/ }).click();
  await expect.poll(() => calls.retried).toEqual(["doc-f2"]);
});

test("a re-run never replays a confirmed hand-off and holds back an unconfirmed one", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-g1": "complete", "doc-g2": "complete" }, calls, {
    prepareFails: { "doc-g2": "uncertain" },
    apStatusFails: ["doc-g2"],
  });
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-g1,doc-g2&doc=doc-g1`);

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  // doc-g2 never answered: reported as unconfirmed, and it is not claimed as success.
  await expect(page.getByText(/unconfirmed — check the document before retrying/)).toBeVisible();
  await expect(page.getByText("1 document ready for AP matching.")).toBeVisible();
  await expect(page.getByText("1 hand-off confirmed")).toBeVisible();
  await expect(page.getByText("Unconfirmed", { exact: true })).toBeVisible();
  expect(calls.prepared).toEqual(["doc-g1", "doc-g2"]);

  // The queue now excludes the confirmed and the unconfirmed document.
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
  expect(calls.prepared).toEqual(["doc-g1", "doc-g2"]);
});

test("a refused hand-off stays retryable without replaying confirmed successes", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-h1": "complete", "doc-h2": "complete" }, calls, { prepareFails: { "doc-h2": "refused" } });
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-h1,doc-h2&doc=doc-h1`);

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();
  await expect(page.getByText(/1 document refused by the AP endpoint/)).toBeVisible();
  await expect(page.getByText("Refused by AP", { exact: true })).toBeVisible();

  // Only the refused document remains in the queue.
  await expect(page.getByRole("button", { name: /Send 1 ready invoice to work queue/ })).toBeEnabled();
});

test("an unconfirmed hand-off is resolved by the authoritative status readback, not by a replay", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-i1": "complete", "doc-i2": "complete" }, calls, { prepareFails: { "doc-i2": "uncertain" } });
  await page.goto(`/dashboard/upload/batch/diagnostics?ids=doc-i1,doc-i2&doc=doc-i1`);

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  // The status read proves doc-i2 is already in the matching workflow, so it counts as confirmed
  // and is never sent a second time.
  // Wording kept exact: `prepare` makes the fields ready for matching, it does not admit the
  // invoice to the AP workflow, so the summary must not claim a hand-off that did not happen.
  await expect(page.getByText("2 documents ready for AP matching.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
  expect(calls.prepared).toEqual(["doc-i1", "doc-i2"]);
});

test("a 202 that queued nothing, with a read showing no AP record, is reported as not admitted", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-j1": "complete", "doc-j2": "complete" }, calls, {
    // Documented "accepted, nothing queued" answer: the invoice is still in intelligence.
    prepareBodies: {
      "doc-j1": { ready: false, queued: false, mode: "intelligence_in_progress" },
      "doc-j2": { ready: false, queued: false, mode: "intelligence_in_progress" },
    },
    // A successful read that reports no AP record is evidence of non-admission, not success.
    apStatuses: {
      "doc-j1": { ap_enabled: false, ap_status: null, processing_step: "capture_complete" },
      "doc-j2": { ap_enabled: false, ap_status: null, processing_step: "capture_complete" },
    },
  });
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-j1,doc-j2&name=BATCH-J");

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  // The run is reported as two documents the AP endpoint did not take, never as a hand-off.
  await expect(page.getByText(/2 documents confirmed not in the AP workflow/).first()).toBeVisible();
  await expect(page.getByText(/ready for AP matching/)).toHaveCount(0);
  await expect(page.getByText("Not handed off").first()).toBeVisible();
  expect(calls.prepared).toEqual(["doc-j1", "doc-j2"]);
  // The one state that unlocks a retry: a second run prepares both again.
  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();
  await expect.poll(() => calls.prepared).toEqual(["doc-j1", "doc-j2", "doc-j1", "doc-j2"]);
});

test("a queued AP extraction is accepted, reported as queued and never replayed", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-k1": "complete", "doc-k2": "complete" }, calls, {
    prepareBodies: {
      "doc-k1": { ready: false, queued: true, mode: "ap_extraction" },
      "doc-k2": { ready: false, queued: true, mode: "ap_extraction" },
    },
  });
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-k1,doc-k2&name=BATCH-K");

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  await expect(page.getByText(/2 documents queued for AP extraction/).first()).toBeVisible();
  // Queued is accepted work, not finished work: it is never reported as ready for matching, and the
  // console does not offer to send it again.
  await expect(page.getByText(/ready for AP matching/)).toHaveCount(0);
  await expect(page.getByText("Queued for AP extraction").first()).toBeVisible();
  // Nothing is left to send: the console offers no second hand-off of queued work.
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
  expect(calls.prepared).toEqual(["doc-k1", "doc-k2"]);
});

test("a lost prepare answer is confirmed only when the read shows the AP workflow owns the document", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-l1": "complete", "doc-l2": "complete" }, calls, {
    prepareFails: { "doc-l1": "uncertain", "doc-l2": "uncertain" },
    apStatuses: {
      "doc-l1": { ap_enabled: true, ap_status: "received" },
      "doc-l2": { ap_status: null },
    },
  });
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-l1,doc-l2&name=BATCH-L");

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  // Exactly one of the two lost answers is settled by its read: the one the AP workflow owns.
  await expect(page.getByText("1 document ready for AP matching.").first()).toBeVisible();
  await expect(page.getByText(/1 document unconfirmed/).first()).toBeVisible();
  expect(calls.prepared).toEqual(["doc-l1", "doc-l2"]);
  // Nothing may be re-sent: the confirmed document is never replayed and the held one stays blocked
  // until an authoritative read settles it.
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
});

test("an unavailable readback leaves a lost hand-off held, never confirmed and never replayed", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  await setup(page, { "doc-m1": "complete", "doc-m2": "complete" }, calls, {
    prepareFails: { "doc-m1": "uncertain", "doc-m2": "uncertain" },
    apStatusFails: ["doc-m1", "doc-m2"],
  });
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-m1,doc-m2&name=BATCH-M");

  await page.getByRole("button", { name: /Send 2 ready invoices to work queue/ }).click();

  await expect(page.getByText(/2 documents unconfirmed/).first()).toBeVisible();
  await expect(page.getByText(/ready for AP matching/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
  expect(calls.prepared).toEqual(["doc-m1", "doc-m2"]);
});

test("a hand-off attempt is recorded before its request leaves the browser", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  // The prepare never answers, so anything the console knows about the attempt at
  // this moment had to be written *before* the request was dispatched.
  await setup(page, { "doc-h1": "complete", "doc-h2": "failed" }, calls, { prepareHangs: ["doc-h1"] });
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-h1,doc-h2&doc=doc-h1");

  const handOff = page.getByRole("button", { name: /Send 1 ready invoice to work queue/ });
  await expect(handOff).toBeEnabled();
  await handOff.click();
  await expect.poll(() => calls.prepared).toEqual(["doc-h1"]);

  const marker = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((entry) => entry.startsWith("invoiai.handoff.pending:"));
    return key ? sessionStorage.getItem(key) : null;
  });
  expect(marker).toContain("doc-h1");

  // Reload while the request is outstanding: the identity survives and no second
  // prepare is sent — the marker only authorises a read-only reconciliation.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Batch Intake Telemetry & Parser Diagnostics" })).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  expect(calls.prepared).toEqual(["doc-h1"]);
  expect(calls.prepared).toEqual(["doc-h1"]);
  // The reload reconciled the attempt from the AP read alone. This fixture answers that
  // the document is in the AP workflow, so the marker clears on evidence — never because
  // a timeout expired — and the document leaves the queue.
  await expect(page.getByRole("button", { name: /Send 0 ready invoices to work queue/ })).toBeDisabled();
  const afterReconcile = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((entry) => entry.startsWith("invoiai.handoff.pending:"));
    return key ? sessionStorage.getItem(key) : null;
  });
  expect(afterReconcile).toBeNull();
});

test("an unresolved marker refuses a second hand-off, and a negative readback never clears it", async ({ page }) => {
  const calls = { retried: [] as string[], prepared: [] as string[] };
  // The workspace already holds an unresolved attempt for doc-n1: a hand-off may have
  // reached the server and never answered. The AP read then reports no AP record — which
  // is not proof of anything, however many times it is read.
  await setup(page, { "doc-n1": "complete" }, calls, {
    apStatuses: { "doc-n1": { ap_enabled: false, ap_status: null, processing_step: "capture_complete" } },
  });
  await page.addInitScript((workspaceId) => {
    const key = `invoiai.handoff.pending:${workspaceId}`;
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify([{ documentId: "doc-n1", startedAt: 1 }]));
  }, workspace.id);
  await page.goto("/dashboard/upload/batch/diagnostics?ids=doc-n1&name=BATCH-N");

  // The held document is not offered for hand-off at all: no second dispatch.
  const handOff = page.getByRole("button", { name: /Send \d+ ready invoices? to work queue/ });
  await expect(handOff).toBeDisabled();
  expect(calls.prepared).toEqual([]);

  // Reload: the marker is still there and still nothing is dispatched.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Batch Intake Telemetry & Parser Diagnostics" })).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  expect(calls.prepared).toEqual([]);
  const marker = await page.evaluate((workspaceId) => sessionStorage.getItem(`invoiai.handoff.pending:${workspaceId}`), workspace.id);
  expect(marker).toContain("doc-n1");
  // Still held after the readback had its say.
  await expect(page.getByRole("button", { name: /Send \d+ ready invoices? to work queue/ })).toBeDisabled();
  expect(calls.prepared).toEqual([]);
});
