import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch V — the AP hand-off attempt must exist before the request leaves the browser.
 *
 * The reported defect: both batch surfaces dispatched `POST /ap/documents/{id}/prepare` and only
 * recorded the outcome afterwards, so a reload, navigation or workspace switch while the request was
 * in flight lost the identity of an operation that may already have reached the server. The console
 * came back with no pending attempt, the document looked retryable, and a second hand-off could be
 * sent for a request that was already committing.
 *
 * Each scenario uses two documents because the diagnostics surface renders its per-document outcomes
 * in the comparison table, which only exists for a multi-document batch.
 *
 * Fixture-backed (intercepted `/api/bff/**`), like every other browser check in this repository.
 */

const WORKSPACE_A = "ws-handoff-a";
const WORKSPACE_B = "ws-handoff-b";

function documentFixture(id: string) {
  return {
    document: {
      id,
      file_name: `${id}.pdf`,
      capture_status: "complete",
      intelligence_status: "complete",
      human_review_status: "pending",
      processing_step: "capture_complete",
    },
    ready: true,
  };
}

type Harness = {
  /** Let the prepare request that is currently in flight answer. */
  releasePrepare: () => void;
  /** Let every held request answer, so a test never leaves a route handler open. */
  releaseAll: () => void;
  prepareCalls: string[];
  setStatusPayload: (next: (documentId: string) => unknown | null) => void;
};

/**
 * Harnesses whose prepare requests may still be held. A route handler left open keeps the browser
 * context alive past the test and can stall the next navigation, so every test closes them.
 */
const activeHarnesses: Harness[] = [];

test.afterEach(() => {
  for (const harness of activeHarnesses.splice(0)) harness.releaseAll();
});

async function signIn(page: Page, workspaceId = WORKSPACE_A) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "synthetic-not-a-session", url: "http://127.0.0.1:3100" },
  ]);
  // Seeded once: the workspace switch reloads the app, and the seed must not overwrite it.
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        isAuthenticated: true,
        user: { user_id: "synthetic", email: "el@example.test", plan: "business" },
        activeWorkspace: { id: ws, name: "Workspace A", type: "business" },
      },
      version: 3,
    }));
  }, workspaceId);
}

/**
 * Holds every prepare request open until the test releases it, so the in-flight window is
 * observable. `statusPayload` decides what the authoritative AP read answers; `null` means the read
 * is unavailable (503).
 */
async function mockHandoff(page: Page): Promise<Harness> {
  const prepareCalls: string[] = [];
  const releases: Array<() => void> = [];
  let statusPayload: (documentId: string) => unknown | null = () => ({
    ap_enabled: true,
    ap_status: "received",
  });

  const fulfilJson = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path.endsWith("/workspaces")) {
      await fulfilJson(route, [
        { id: WORKSPACE_A, name: "Workspace A", type: "business", role: "owner" },
        { id: WORKSPACE_B, name: "Workspace B", type: "business", role: "owner" },
      ]);
      return;
    }
    if (path.endsWith("/auth/me")) {
      await fulfilJson(route, { user_id: "synthetic", email: "el@example.test", plan: "business", is_verified: true });
      return;
    }
    if (/\/documents\/[^/]+\/intelligence$/.test(path)) {
      await fulfilJson(route, documentFixture(path.split("/documents/")[1].split("/")[0]));
      return;
    }
    if (/\/ap\/documents\/[^/]+\/status$/.test(path)) {
      const payload = statusPayload(path.split("/ap/documents/")[1].split("/")[0]);
      if (payload === null) await fulfilJson(route, { detail: "Status read unavailable" }, 503);
      else await fulfilJson(route, payload);
      return;
    }
    if (path.includes("/prepare")) {
      const id = path.split("/ap/documents/")[1].split("/")[0];
      prepareCalls.push(id);
      // In flight until the test says otherwise: this is the window the defect lives in.
      await new Promise<void>((resolve) => releases.push(resolve));
      await fulfilJson(route, { ready: false, queued: true, mode: "ap_extraction" }, 202);
      return;
    }
    if (path.includes("receipts")) {
      await fulfilJson(route, []);
      return;
    }
    await fulfilJson(route, []);
  });

  const harness: Harness = {
    releasePrepare: () => {
      const resolve = releases.shift();
      if (resolve) resolve();
    },
    releaseAll: () => {
      for (const resolve of releases.splice(0)) resolve();
    },
    prepareCalls,
    setStatusPayload: (next) => {
      statusPayload = next;
    },
  };
  activeHarnesses.push(harness);
  return harness;
}

/** The pending markers the surface wrote for a workspace, read straight from session storage. */
async function pendingMarkers(page: Page, workspaceId = WORKSPACE_A): Promise<string[]> {
  return page.evaluate((ws) => {
    const raw = window.sessionStorage.getItem(`invoiai.handoff.pending:${ws}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) =>
        typeof entry === "string"
          ? entry
          : entry && typeof entry === "object" && typeof (entry as { documentId?: unknown }).documentId === "string"
            ? (entry as { documentId: string }).documentId
            : null,
      )
      .filter((id): id is string => Boolean(id));
  }, workspaceId);
}

const diagnosticsUrl = (ids: readonly string[]) =>
  `/dashboard/upload/batch/diagnostics?ids=${ids.join(",")}&name=BATCH-H`;

async function startHandoff(page: Page, ids: readonly string[]) {
  await page.goto(diagnosticsUrl(ids));
  await page
    .getByRole("button", { name: /Send \d+ ready invoice/ })
    .first()
    .click({ timeout: 20_000 });
}

test("A — the attempt is recorded before the prepare request is dispatched", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  await startHandoff(page, ["doc-p1a", "doc-p1b"]);
  // The first request is in flight and has not answered: its attempt is already on record. The
  // lifecycle dispatches one document at a time, so the later document is recorded when its turn
  // comes — never after its request has gone out.
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-p1a"]);

  harness.releasePrepare();
  await expect.poll(() => harness.prepareCalls.length, { timeout: 20_000 }).toBe(2);
  harness.releasePrepare();
  // A queued answer resolves each attempt, so the records are cleared again.
  await expect(page.getByText(/queued for AP extraction/i).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => pendingMarkers(page)).toEqual([]);
});

test("B — a reload while the request is in flight keeps the attempt held and sends nothing new", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  harness.setStatusPayload(() => ({}));
  await startHandoff(page, ["doc-p2a", "doc-p2b"]);
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-p2a"]);

  // The page dies mid-flight (reload). The held request never answers.
  await page.reload();
  await expect(page.getByText(/hand-off unconfirmed/).first()).toBeVisible({ timeout: 20_000 });
  // The attempt is still recorded, and reloading dispatched nothing new.
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-p2a"]);
  expect(harness.prepareCalls).toEqual(["doc-p2a"]);
  // Only the never-dispatched document is still offered; the held one is not re-sent.
  await expect(page.getByRole("button", { name: /Send 1 ready invoice to work queue/ })).toBeEnabled();
});

test("C — a lost answer after admission is settled by the read, never by a replay", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  harness.setStatusPayload(() => ({ ap_enabled: true, ap_status: "received" }));

  await startHandoff(page, ["doc-p3a", "doc-p3b"]);
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  // The answer is lost but the server admitted the document: reload and let the read decide.
  await page.reload();

  await expect(page.getByText(/hand-off confirmed/).first()).toBeVisible({ timeout: 20_000 });
  expect(harness.prepareCalls).toEqual(["doc-p3a"]);
  await expect.poll(() => pendingMarkers(page)).toEqual([]);
});

test("D — a temporarily unavailable status read leaves the attempt held, with no resend", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  harness.setStatusPayload(() => null);

  await startHandoff(page, ["doc-p4a", "doc-p4b"]);
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await page.reload();

  await expect(page.getByText(/hand-off unconfirmed/).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-p4a"]);
  expect(harness.prepareCalls).toEqual(["doc-p4a"]);
  await expect(page.getByRole("button", { name: /Send 1 ready invoice to work queue/ })).toBeEnabled();
});

test("E — a workspace switch mid-flight keeps A's attempt out of B, and back", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  await startHandoff(page, ["doc-p5a", "doc-p5b"]);
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-p5a"]);

  // Switch workspace while A's request is still open.
  await page.getByRole("button", { name: /Switch workspace/ }).first().click();
  await page.getByRole("button", { name: /Workspace B/ }).first().click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });

  // The late answer arrives after the switch: it must not write into B's state.
  harness.releasePrepare();

  await expect.poll(() => pendingMarkers(page, WORKSPACE_B)).toEqual([]);
  // A's attempts are still A's: the marker and its outcome did not travel across tenants.
  await expect.poll(() => pendingMarkers(page, WORKSPACE_A)).toEqual(["doc-p5a"]);
  expect(harness.prepareCalls).toEqual(["doc-p5a"]);

  // Switching back finds A's attempts and reconciles them read-only.
  await page.getByRole("button", { name: /Switch workspace/ }).first().click();
  await page.getByRole("button", { name: /Workspace A/ }).first().click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await page.goto(diagnosticsUrl(["doc-p5a", "doc-p5b"]));

  await expect(page.getByText(/hand-off confirmed/).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => pendingMarkers(page, WORKSPACE_A)).toEqual([]);
  expect(harness.prepareCalls).toEqual(["doc-p5a"]);
});

test("F — partial success: the admitted document is confirmed and the other stays held", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);
  harness.setStatusPayload((id) => (id === "doc-p6a" ? { ap_enabled: true, ap_status: "received" } : { ap_enabled: false }));

  await startHandoff(page, ["doc-p6a", "doc-p6b"]);
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await page.reload();

  // The dispatched document is confirmed by its read; the second was never dispatched (the page died
  // mid-run) so it is still offered, not guessed at, and its attempt was never recorded.
  await expect(page.getByText(/hand-off confirmed/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Send 1 ready invoice to work queue/ })).toBeEnabled();
  expect(harness.prepareCalls).toEqual(["doc-p6a"]);
  await expect.poll(() => pendingMarkers(page)).toEqual([]);
});

test("G — the batch console (ingestion surface) records the attempt before dispatch too", async ({ page }) => {
  await signIn(page);
  const harness = await mockHandoff(page);

  // The ingestion console lists the documents this workspace submitted, then opens the completed
  // drawer, which is where its hand-off lives.
  await page.goto("/dashboard/upload/batch?ids=doc-g1,doc-g2&name=BATCH-G");
  await expect(page.getByRole("button", { name: /Completed Batch Summary/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Completed Batch Summary/ }).click();

  await page.getByLabel(/Advance to AP matching queue/i).check();
  await page.getByRole("button", { name: /Hand-off \d+ to Matching/ }).click();

  // Same lifecycle as diagnostics: the attempt is on record before the request answers.
  await expect.poll(() => harness.prepareCalls.length).toBeGreaterThanOrEqual(1);
  await expect.poll(() => pendingMarkers(page)).toEqual(["doc-g1"]);

  harness.releasePrepare();
  await expect.poll(() => harness.prepareCalls.length, { timeout: 20_000 }).toBe(2);
  harness.releasePrepare();
  await expect.poll(() => pendingMarkers(page)).toEqual([]);
  await expect(page.getByText(/queued for AP extraction/i).first()).toBeVisible({ timeout: 20_000 });
});
