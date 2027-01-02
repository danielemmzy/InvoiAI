import { expect, test, type Page } from "@playwright/test";

/**
 * AP approval — one immutable attempt.
 *
 * Focused, fixture-backed journeys for the decision screen. Every request is
 * intercepted; nothing here contacts a live provider, a staging backend or real
 * money. The fixture is a dedicated synthetic workspace and invoice
 * (`SYN-INV-B-7301`) — the owner's pending `SYN-INV-A-1002` is never read or
 * decided by these tests.
 *
 * What is proved:
 *   1. setup → exact draft → MFA refusal → return → explicit decision
 *   2. a requested step that has left the queue is reported, never swapped
 *   3. a workspace switch drops the draft and the bound step
 *   4. a lost response does not unlock the controls
 *   5. a changed record (stale version) is never despatched
 *   6. a failed readback keeps the decision locked
 *   7. an already-decided refusal is never replayed
 */

const WORKSPACE = {
  id: "syn-ws-7301",
  name: "Synthetic AP Co",
  type: "business",
  role: "owner",
};
const OTHER_WORKSPACE = {
  id: "syn-ws-7302",
  name: "Synthetic AP Two",
  type: "business",
  role: "owner",
};
/** Dedicated synthetic fixture — never the owner's SYN-INV-A-1002. */
const STEP_ID = "syn-step-7301";
const DOC_ID = "syn-doc-7301";
const DOC_NUMBER = "SYN-INV-B-7301";

const stepRow = (overrides: Record<string, unknown> = {}) => ({
  org_id: WORKSPACE.id,
  workflow_id: "syn-wf-7301",
  step_id: STEP_ID,
  step_name: "Finance manager approval",
  step_number: 1,
  due_date: "2026-12-31T00:00:00Z",
  document_id: DOC_ID,
  document_number: DOC_NUMBER,
  vendor_name: "Synthetic Supply Ltd",
  total_amount: 1840,
  currency: "USD",
  document_type: "invoice",
  health_score: 91,
  risk_level: "low",
  recommendation: "review",
  is_urgent: false,
  initiated_at: "2026-12-02T09:00:00Z",
  ...overrides,
});

const readiness = (over: Record<string, unknown> = {}) => ({
  currency: "USD",
  can_approve: true,
  can_manage_approval_setup: true,
  approval_ready: true,
  mfa_step_up_required: false,
  rules_configured: true,
  invoice: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "ready",
    caller_authorities: [{ currency: "USD", limit_amount: "5000.00" }],
  },
  payment: {
    configuration_status: "configured",
    workspace_authority_count: 1,
    caller_status: "ready",
    caller_authorities: [],
  },
  ...over,
});

const historyStep = (over: Record<string, unknown> = {}) => ({
  id: STEP_ID,
  workflow_id: "syn-wf-7301",
  step_number: 1,
  stage_number: 1,
  step_name: "Finance manager approval",
  approver_role: "approver",
  // The backend serialises an undecided step's decision as the enum "pending".
  decision: "pending",
  decided_at: null,
  auto_escalated: false,
  ...over,
});

const timeline = (steps: unknown[], history: unknown[] = []) => [
  {
    workflow: {
      id: "syn-wf-7301",
      document_id: DOC_ID,
      status: "pending",
      workflow_type: "bill",
      execution_mode: "sequential",
      current_step: 1,
      current_stage: 1,
      total_steps: 1,
      initiated_at: "2026-12-02T09:00:00Z",
    },
    steps,
    history,
  },
];

interface MockOptions {
  /** Queue row(s) the approval queue answers with. */
  queue?: () => Record<string, unknown>[];
  /** Readiness body. */
  readiness?: Record<string, unknown>;
  /** Approval record for the invoice. */
  history?: () => { status: number; body: unknown };
  /** True when the session has expired: the queue answers 401 like the BFF does. */
  unauthorized?: () => boolean;
  /**
   * The decision route. `abort` simulates a response that never arrives; the
   * call number is 1-based so a test can lose one answer and answer the next.
   * `headers` carries the route's own statement about the attempt.
   */
  decide?: (call: number) => { status: number; body: unknown; abort?: boolean; headers?: Record<string, string> };
}

/** The invoice's AP processing page, the second decision entry point. */
const apStatus = (over: Record<string, unknown> = {}) => ({
  id: DOC_ID,
  ap_enabled: true,
  ap_status: "awaiting_approval",
  ap_match_mode: "non_po",
  match_status: "not_required",
  purchase_order_id: null,
  goods_receipt_id: null,
  gl_coding_status: "complete",
  erp_bill_id: null,
  payment_ready_at: null,
  processing_step: "awaiting_approval",
  processing_message: "Waiting for approver decision",
  processing_progress: 90,
  error_message: null,
  updated_at: "2026-12-02T10:00:00.000Z",
  ...over,
});

const documentIntelligence = {
  document: {
    id: DOC_ID,
    document_type: "invoice",
    file_name: "SYN-INV-B-7301.pdf",
    status: "processed",
    vendor_id: "syn-vendor-7301",
    vendor_name: "Synthetic Supply Ltd",
    total_amount: 1840,
    currency: "USD",
    ap_enabled: true,
    human_review_status: "accepted",
  },
  analysis: { fields: { invoice_number: DOC_NUMBER } },
  vendor: { name: "Synthetic Supply Ltd" },
  ready: true,
  line_items: [{ id: "syn-line-1", description: "Synthetic goods", quantity: 1, unit_price: 1840, line_total: 1840, gl_account_id: "syn-gl-1" }],
};

async function signIn(page: Page, workspace = WORKSPACE) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws.id);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        // One synthetic approver per synthetic workspace: the attempt is bound to
        // the exact workspace and user that started it.
        state: {
          user: { id: `syn-user-${ws.id}`, user_id: `syn-user-${ws.id}`, email: "syn.approver@example.test" },
          isAuthenticated: true,
          activeWorkspace: ws,
        },
        version: 3,
      }),
    );
  }, workspace);
}

/** Count every approval-record readback the screen has actually received. */
function countHistoryReads(page: Page) {
  let reads = 0;
  page.on("response", (response) => {
    if (/\/approvals\/document\/[^/]+\/history$/.test(new URL(response.url()).pathname)) reads += 1;
  });
  return () => reads;
}

/** Count every decision mutation that left the browser. */
function countDecisions(page: Page) {
  const decisions: { url: string; body: unknown }[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/approvals\/.+\/decide$/.test(new URL(request.url()).pathname)) {
      decisions.push({ url: request.url(), body: request.postDataJSON() });
    }
  });
  return decisions;
}

async function mockApi(page: Page, options: MockOptions = {}) {
  let decideCalls = 0;
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/workspaces")) return send([WORKSPACE, OTHER_WORKSPACE]);
    if (p.endsWith("/approvals/readiness")) return send(options.readiness ?? readiness());
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals") && route.request().method() === "GET") {
      if (options.unauthorized?.()) {
        // A real expiry clears the BFF session cookie with the 401.
        await page.context().clearCookies();
        return send({ detail: "Session expired" }, 401);
      }
      return send(options.queue ? options.queue() : [stepRow()]);
    }
    if (/\/approvals\/document\/[^/]+\/history$/.test(p)) {
      const answer = options.history ? options.history() : { status: 200, body: timeline([historyStep()]) };
      return send(answer.body, answer.status);
    }
    if (/\/approvals\/[^/]+\/decide$/.test(p)) {
      if (options.decide) decideCalls += 1;
      const answer = options.decide ? options.decide(decideCalls) : { status: 200, body: { ok: true } };
      // A transport failure: the request never reaches the service.
      if (answer.abort) return route.abort("failed");
      return route.fulfill({
        status: answer.status,
        contentType: "application/json",
        headers: answer.headers,
        body: JSON.stringify(answer.body),
      });
    }
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "approvals:view"] });
    // The invoice's own AP processing page: the second decision entry point.
    if (/\/ap\/documents\/[^/]+\/status$/.test(p)) return send(apStatus());
    if (/\/ap\/exceptions\/[^/]+$/.test(p)) return send([]);
    if (/\/documents\/[^/]+\/intelligence$/.test(p)) return send(documentIntelligence);
    if (p.endsWith("/auth/mfa/factors")) {
      return send({
        factors: [{ id: "syn-factor-1", friendly_name: "Synthetic authenticator", type: "totp", status: "verified" }],
        aal: "aal2",
        step_up_fresh: true,
      });
    }
    if (p.endsWith("/ap/dashboard/summary")) return send({ currency: "USD" });
    return send([]);
  });
}

/**
 * Switch the signed-in tenant, the way the workspace picker does: a new active
 * workspace and a new user bound to it. The board remounts on both.
 */
async function switchWorkspace(page: Page, ws: typeof WORKSPACE) {
  await page.evaluate((next) => {
    localStorage.setItem("active_workspace_id", next.id);
    const raw = localStorage.getItem("invoiai-store");
    if (raw) {
      const store = JSON.parse(raw);
      store.state.activeWorkspace = next;
      store.state.user = { id: `syn-user-${next.id}`, user_id: `syn-user-${next.id}`, email: "syn.approver@example.test" };
      localStorage.setItem("invoiai-store", JSON.stringify(store));
    }
  }, ws);
}

const noteField = (page: Page) => page.getByLabel("Decision note");
const approveButton = (page: Page) => page.getByRole("button", { name: "Approve", exact: true });
const returnButton = (page: Page) => page.getByRole("button", { name: "Return for correction" });
const rejectButton = (page: Page) => page.getByRole("button", { name: "Reject", exact: true });
const confirmButton = (page: Page) => page.getByRole("button", { name: /^Confirm (approval|return|rejection)$/ });

test("setup → exact draft → MFA refusal → same draft → explicit decision", async ({ page }) => {
  const decisions = countDecisions(page);
  let mfaRefused = false;
  let readinessBody = readiness({
    rules_configured: false,
    // The caller's approval limit does not cover invoices yet; Reject/Return
    // must still be offered, and MFA still gates the confirmation.
    invoice: {
      configuration_status: "configured",
      workspace_authority_count: 1,
      caller_status: "no_authority",
      caller_authorities: [],
    },
  });

  await signIn(page);
  await mockApi(page, {
    get readiness() { return readinessBody; },
    decide: () => {
      if (!mfaRefused) {
        mfaRefused = true;
        return {
          status: 403,
          body: { detail: { code: "MFA_STEP_UP_REQUIRED", message: "A fresh MFA check is required." } },
        };
      }
      return { status: 200, body: { ok: true } };
    },
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);

  // ── setup: the one real settings surface that configures approval limits.
  const setupLink = page.getByRole("link", { name: "Set up approval limits" });
  await expect(setupLink).toHaveAttribute("href", "/dashboard/settings/organization-access");
  // Approve is closed by the missing authority; Reject/Return stay open.
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeEnabled();
  await expect(returnButton(page)).toBeEnabled();

  // ── an explicit return with an exact draft.
  const draft = "Missing PO number — return to the supplier for a corrected invoice.";
  await noteField(page).fill(draft);
  await returnButton(page).click();
  const confirm = page.getByRole("group", { name: "Confirm approval decision" });
  await expect(confirm).toContainText(draft);
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();

  // ── the route refuses the step-up: the operator is sent to the challenge,
  //    never shown a permission error.
  await expect.poll(() => decisions.length).toBe(1);
  expect(decisions[0].body).toMatchObject({
    decision: "rejected",
    comment: `Returned for correction: ${draft}`,
  });
  await expect(page).toHaveURL(/\/mfa\?step_up=1/);

  readinessBody = readiness();
  // ── the MFA round trip: come back to the same step with the exact draft.
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(noteField(page)).toHaveValue(draft);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  // The step is still awaiting a decision, so the operator may act again — but
  // only explicitly, and only with the draft that was kept.
  await expect(returnButton(page)).toBeEnabled();
  await expect(confirmButton(page)).toHaveCount(0);

  // ── an explicit decision, confirmed.
  await approveButton(page).click();
  await expect(page.getByRole("group", { name: "Confirm approval decision" })).toContainText(draft);
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();

  await expect.poll(() => decisions.length).toBe(2);
  expect(decisions[1].body).toMatchObject({ decision: "approved" });
});

test("a note does not survive sign-out, even when the same user signs back in and arrives from another route", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page);

  // The BFF owns the session cookie: its logout response is what ends the
  // session, so the local mock ends it too (a real server clears the cookie).
  await page.route("**/api/bff/auth/logout", async (route) => {
    await page.context().clearCookies();
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  const note = "Hold until the supplier resends a corrected invoice.";
  await noteField(page).fill(note);
  await expect(noteField(page)).toHaveValue(note);

  // The real sign-out control in the shell, not a synthetic storage reset.
  await page.getByRole("button", { name: /My account/ }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await expect(page).toHaveURL(/\/login/);

  // The tab's note is gone from raw storage the moment the session ends.
  const afterSignOut = await page.evaluate(() => sessionStorage.getItem("invoiai.approval-drafts.v1") ?? "");
  expect(afterSignOut).not.toContain("corrected invoice");

  // The same user signs back in: same identity, a fresh session cookie, and the
  // same workspace. Another decision route is opened first so the note is not
  // merely hidden by the approvals board's own mount.
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`);
  const card = page.locator('[data-approval-bound="true"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.locator("textarea").first()).toHaveValue("");

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(noteField(page)).toHaveValue("");
  const raw = await page.evaluate(() => sessionStorage.getItem("invoiai.approval-drafts.v1") ?? "");
  expect(raw).not.toContain("corrected invoice");
  // Nothing was despatched by any of this.
  expect(decisions.length).toBe(0);
});

test("a 401 session expiry scrubs the tab's note and remembers where the operator was", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  let expired = false;
  await mockApi(page, { unauthorized: () => expired });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  const note = "Hold for the corrected invoice.";
  await noteField(page).fill(note);
  await expect(noteField(page)).toHaveValue(note);

  // The session expires while the note is on screen: the next read answers 401.
  expired = true;
  await page.reload();
  await expect(page).toHaveURL(/\/login\?reason=session-expired/);

  // The note is scrubbed from the tab's raw storage...
  const after = await page.evaluate(() => sessionStorage.getItem("invoiai.approval-drafts.v1") ?? "");
  expect(after).not.toContain("corrected invoice");
  // ...and the same-tab return path is kept for the next sign-in.
  const returnTo = await page.evaluate(() => sessionStorage.getItem("invoiai:return-after-login"));
  expect(returnTo ?? "").toContain("/dashboard/approvals?approvalStep=");
  expect(decisions.length).toBe(0);
});

test("a requested step that has left the queue is reported, never swapped for another invoice", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    // The queue now holds a different invoice only.
    queue: () => [stepRow({ step_id: "syn-step-9999", document_id: "syn-doc-9999", document_number: "SYN-INV-B-9999" })],
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);

  await expect(page.getByText(/no longer in your queue/)).toBeVisible();
  // The requested invoice is not on screen, and no other invoice takes its place.
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue("");
  await expect(page.getByText(DOC_NUMBER)).toHaveCount(0);
  await expect(page.getByText("SYN-INV-B-9999")).toHaveCount(0);
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  expect(decisions.length).toBe(0);
});

test("a tenant switch drops the draft and the bound step", async ({ page }) => {
  await signIn(page);
  await mockApi(page);
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);

  await noteField(page).fill("Draft that belongs to workspace one only.");
  await expect(noteField(page)).toHaveValue(/workspace one only/);

  // Switch tenant: a new active workspace and a fresh session for it.
  await switchWorkspace(page, OTHER_WORKSPACE);
  await page.goto("/dashboard/approvals");

  // The other tenant's screen shows no draft and no bound step from the first.
  await expect(noteField(page)).toHaveValue("");
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(/SYN-INV-B-7301|^$/);
  const stored = await page.evaluate(() => ({
    // Notes are kept for the tab, never for the browser: nothing is in local storage.
    local: localStorage.getItem("invoiai.approval-drafts.v1"),
    drafts: JSON.parse(sessionStorage.getItem("invoiai.approval-drafts.v1") ?? "{}"),
  }));
  expect(stored.local, "no note in local storage").toBeNull();
  // The note of the workspace that is no longer active is gone, and no record
  // of the second workspace carries it either.
  for (const [key, draft] of Object.entries(stored.drafts as Record<string, { text: string; workspaceId: string }>)) {
    expect(key).toMatch(/^[^/]+\/[^/]+\/[^/]+$/);
    expect(draft.workspaceId).toBe(OTHER_WORKSPACE.id);
    expect(draft.text).not.toMatch(/workspace one only/);
  }
});

test("a lost response does not unlock the controls", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    // A response that never arrives.
    decide: () => ({ status: 0, body: null, abort: true }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Approve after the bank details were confirmed.");
  await approveButton(page).click();
  await confirmButton(page).click();

  // A transport failure is named as one — never as a permission problem.
  const alert = page.getByRole("alert").filter({ hasText: "Could not reach the approval service" });
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText(/permission/i);

  // A lost response is not a non-admission. The record answers that the step is
  // still awaiting a decision, and that says nothing about whether this attempt
  // was recorded — so the lock stays and every action stays closed.
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(page.getByText(/you can make it again/i)).toHaveCount(0);
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);

  // The record itself deciding the step is what settles it.
  await expect(page.getByRole("button", { name: "Check again" })).toBeVisible();
});

test("a stale version is refused once and never replayed", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    // The invoice changed after it was routed, so the route refuses the race.
    decide: () => ({
      status: 409,
      body: { detail: { code: "AP_APPROVAL_VERSION_CONFLICT", message: "The invoice changed after approval routing." } },
    }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByLabel("Amount")).toHaveValue(/1,840/);
  await approveButton(page).click();
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();

  // Its own message, its own action — never a permission error, never a silent
  // second attempt.
  const alert = page.getByRole("alert").filter({ hasText: "This invoice changed" });
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText(/permission/i);
  await expect(alert).toContainText("was not recorded");
  expect(decisions.length).toBe(1);

  // The server answered this exact attempt with a typed refusal, so it is over
  // and the operator may decide again — explicitly, after re-reading the
  // invoice. That release is the server's statement, not the record's.
  await expect(page.getByText(/still awaiting a decision/i)).toBeVisible();
  await expect(page.getByRole("group", { name: "Confirm approval decision" })).toHaveCount(0);
  await expect(approveButton(page)).toBeEnabled();
  expect(decisions.length).toBe(1);
});

test("a failed readback keeps the decision locked", async ({ page }) => {
  const decisions = countDecisions(page);
  let queue = [stepRow()];
  await signIn(page);
  await mockApi(page, {
    queue: () => queue,
    history: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } }),
    decide: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE", message: "Approval service is unavailable." } } }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await approveButton(page).click();
  await confirmButton(page).click();

  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();

  // A different queue row appearing does not unlock the step that was refused.
  queue = [stepRow(), stepRow({ step_id: "syn-step-8888", document_id: "syn-doc-8888", document_number: "SYN-INV-B-8888" })];
  await page.getByRole("button", { name: /Retry|Reload queue/ }).first().click();
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);
});

test("an already-decided refusal is reported as decided and never replayed", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 409, body: { detail: { code: "AP_APPROVAL_ALREADY_DECIDED", message: "This step has already been decided." } } }),
    history: () => ({
      status: 200,
      body: timeline([historyStep({ decision: "approved", decided_at: "2026-12-03T11:00:00Z" })]),
    }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await approveButton(page).click();
  await confirmButton(page).click();

  await expect(page.getByRole("alert").filter({ hasText: "This step was already decided" }).first()).toBeVisible();
  await expect(page.getByText(/already approved/i).first()).toBeVisible();
  expect(decisions.length).toBe(1);
});

test("a lost response stays locked across a reload until the record answers", async ({ page }) => {
  const decisions = countDecisions(page);
  let recordReadable = false;
  let recordDecided = false;
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 0, body: null, abort: true }),
    // While the record cannot be read, the unresolved attempt stays locked.
    history: () => {
      if (!recordReadable) {
        return { status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } };
      }
      return {
        status: 200,
        body: timeline([
          recordDecided
            ? historyStep({ decision: "approved", decided_at: "2026-12-31T10:00:00Z" })
            : historyStep(),
        ]),
      };
    },
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Approve after the bank details were confirmed.");
  await approveButton(page).click();
  await confirmButton(page).click();

  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(page.getByRole("group", { name: "Confirm approval decision" })).toHaveCount(0);
  expect(decisions.length).toBe(1);

  // A reload must not unlock the step on its own: the unresolved attempt is
  // restored from the store and stays locked until the record says something.
  await page.reload();
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(noteField(page)).toHaveValue("Approve after the bank details were confirmed.");
  expect(decisions.length).toBe(1);

  // The record answers that the step is still awaiting a decision. That is not a
  // non-admission: the record speaks about the step, not about the attempt that
  // was lost, so the lock stays and nothing is replayed.
  recordReadable = true;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);

  // Only the record carrying a decision for this exact step settles it.
  recordDecided = true;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/already approved/i).first()).toBeVisible();
  expect(decisions.length).toBe(1);
});

test("an unresolved attempt keeps its lock across another step and back (A to B to A)", async ({ page }) => {
  const decisions = countDecisions(page);
  const historyReads = countHistoryReads(page);
  const OTHER_STEP = "syn-step-7302";
  const OTHER_DOC = "syn-doc-7302";
  await signIn(page);
  await mockApi(page, {
    queue: () => [
      stepRow(),
      stepRow({ step_id: OTHER_STEP, document_id: OTHER_DOC, document_number: "SYN-INV-B-7302" }),
    ],
    decide: () => ({ status: 0, body: null, abort: true }),
    // The record cannot be read, so the aborted attempt is not settled at all —
    // it stays unresolved across the step switch and back.
    history: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Step A note.");
  await approveButton(page).click();
  await confirmButton(page).click();
  // The aborted request is over; the reconciliation for it has come back and
  // said it could not confirm the state of step A. That notice is the explicit
  // signal that the readback finished — nothing here waits on a clock.
  await expect(page.getByText(/Could not reach the approval service/i)).toBeVisible();
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  const readsAfterA = historyReads();
  expect(readsAfterA).toBeGreaterThan(0);

  // Move to the other step: its own note is its own, and it can be decided.
  await page.goto(`/dashboard/approvals?approvalStep=${OTHER_STEP}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(/SYN-INV-B-7302/);
  await expect(noteField(page)).toHaveValue("");
  await expect(approveButton(page)).toBeEnabled();

  // Back to A. The lock is read back from the store, reconciled, and only then
  // is the answer known: the notice below is written by that reconciliation, so
  // waiting for it proves the read happened rather than guessing at a delay.
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(noteField(page)).toHaveValue("Step A note.");
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect.poll(historyReads).toBeGreaterThan(readsAfterA);
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  await expect(page.getByRole("group", { name: "Confirm approval decision" })).toHaveCount(0);
  expect(decisions.length).toBe(1);
});

test("an unresolved attempt keeps its lock across a workspace switch and back", async ({ page }) => {
  const decisions = countDecisions(page);
  const historyReads = countHistoryReads(page);
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 0, body: null, abort: true }),
    history: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Step A note.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  expect(decisions.length).toBe(1);

  // Another tenant: the record is bound to the workspace and user that wrote
  // it, so nothing of this attempt is honoured there.
  await switchWorkspace(page, OTHER_WORKSPACE);
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  await expect(page.getByText(/could not confirm the current state of this step/i)).toHaveCount(0);
  await expect(noteField(page)).toHaveValue("");

  // Back in the first tenant the attempt is still unresolved and still locks.
  await switchWorkspace(page, WORKSPACE);
  const readsBefore = historyReads();
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect.poll(historyReads).toBeGreaterThan(readsBefore);
  // The note belonged to an identity that is no longer the active one, so it was
  // dropped when the other workspace's screen opened. The lock — the record that
  // may not be forgotten — is what survives, and it is still closed.
  await expect(noteField(page)).toHaveValue("");
  await expect
    .poll(async () => page.evaluate(() => sessionStorage.getItem("invoiai.approval-drafts.v1") ?? ""))
    .not.toContain("Step A note.");
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);
});

test("a second tab cannot dispatch the step the first tab already sent", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  // Both tabs share one browser profile, so they share the decision records.
  const otherTab = await page.context().newPage();
  const otherDecisions = countDecisions(otherTab);
  const options: MockOptions = {
    decide: () => ({ status: 0, body: null, abort: true }),
    history: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } }),
  };
  await mockApi(page, options);
  await mockApi(otherTab, options);

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("First tab.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  expect(decisions.length).toBe(1);

  // The second tab opens the very same step: the record written by the first
  // tab is read across tabs, so the controls are closed there too and nothing
  // can be sent from it.
  await otherTab.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(otherTab.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  await expect(otherTab.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(otherTab)).toBeDisabled();
  await expect(rejectButton(otherTab)).toBeDisabled();
  await expect(returnButton(otherTab)).toBeDisabled();
  await expect(otherTab.getByRole("group", { name: "Confirm approval decision" })).toHaveCount(0);
  expect(otherDecisions.length).toBe(0);

  // And the record is one record: the second tab never overwrote or duplicated it.
  const stored = await otherTab.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)) : [];
  });
  expect(stored.length).toBe(1);
  await otherTab.close();
  expect(decisions.length).toBe(1);
});

test("a legacy record is scrubbed in raw storage on mount, and its lock survives without sending anything", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    history: () => ({ status: 200, body: timeline([historyStep()]) }),
  });
  // What a previous build left in the browser: the record fingerprint (invoice
  // number, supplier, amount, currency, risk, recommendation) beside the note,
  // in the dispatch record, in its storage key, and in the step selection.
  await page.addInitScript(({ fingerprint }) => {
    if (localStorage.getItem("synthetic-legacy-seeded")) return;
    localStorage.setItem("synthetic-legacy-seeded", "1");
    localStorage.setItem("invoiai.approval-dispatches.v1", JSON.stringify({
      [`syn-ws-7301/syn-user-syn-ws-7301/syn-doc-7301/syn-wf-7301/syn-step-7301/${encodeURIComponent(fingerprint)}/approved`]: {
        workspaceId: "syn-ws-7301",
        userId: "syn-user-syn-ws-7301",
        documentId: "syn-doc-7301",
        workflowId: "syn-wf-7301",
        stepId: "syn-step-7301",
        version: fingerprint,
        action: "approved",
        attemptId: "aaaaaaaa-1111-4222-8333-444444444444",
        payloadComment: "legacy private note about the supplier",
        payloadExpiresAt: "2026-12-31T09:30:00Z",
        state: "unknown",
        dispatchedAt: "2026-12-31T09:00:00Z",
        updatedAt: "2026-12-31T09:00:00Z",
        claim: "legacy-tab",
      },
    }));
    localStorage.setItem("invoiai:approval-attempt:syn-ws-7301:syn-user-syn-ws-7301", JSON.stringify({
      workspaceId: "syn-ws-7301",
      userId: "syn-user-syn-ws-7301",
      stepId: "syn-step-7301",
      documentId: "syn-doc-7301",
      workflowId: "syn-wf-7301",
      version: fingerprint,
      action: "approved",
      comment: "legacy private note about the supplier",
      at: Date.now(),
    }));
  }, {
    fingerprint: "syn-ws-7301|syn-doc-7301|SYN-INV-B-7301|Synthetic Supply Ltd|syn-wf-7301|1|Finance manager approval|1840.00|USD|2026-12-02T09:00:00Z||invoice|low|91|review",
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  // The legacy record is still a lock: the decision cannot be taken here.
  await expect(approveButton(page)).toBeDisabled();
  // Scrubbing and reconciling sent nothing.
  await expect(page.getByRole("button", { name: /send this attempt again/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Check again" }).click();
  await page.waitForTimeout(1500);
  expect(decisions.length).toBe(0);

  // The raw storage — not merely what the reader returns — carries no note, no
  // supplier, no amount and no record fingerprint.
  const raw = await page.evaluate(() => ({
    dispatches: localStorage.getItem("invoiai.approval-dispatches.v1") ?? "",
    selection: localStorage.getItem("invoiai:approval-attempt:syn-ws-7301:syn-user-syn-ws-7301") ?? "",
  }));
  for (const secret of ["legacy private note", "Synthetic Supply Ltd", "1840", "SYN-INV-B-7301", "review", "payloadComment", "version", "risk_level"]) {
    expect(raw.dispatches, secret).not.toContain(secret);
    expect(raw.selection, secret).not.toContain(secret);
  }
  const records = Object.values(JSON.parse(raw.dispatches) as Record<string, Record<string, unknown>>);
  expect(records.length).toBe(1);
  // The identity and the lock are kept, at the key this build gives it.
  expect(Object.keys(JSON.parse(raw.dispatches) as object)).toEqual([
    "syn-ws-7301/syn-user-syn-ws-7301/syn-doc-7301/syn-wf-7301/syn-step-7301/approved",
  ]);
  expect(records[0].stepId).toBe("syn-step-7301");
  expect(records[0].state).toBe("unknown");
  expect(records[0].attemptId).toBe("aaaaaaaa-1111-4222-8333-444444444444");
  // The permitted selection is the opaque step alone.
  expect(Object.keys(JSON.parse(raw.selection) as object).sort()).toEqual(["at", "stepId", "userId", "workspaceId"]);
});

test("a malformed approval record keeps the step locked", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } }),
    // The record came back without its history: a decision could be in the part
    // that is missing, so nothing is settled.
    history: () => {
      const body = timeline([historyStep()]);
      delete (body[0] as Record<string, unknown>).history;
      return { status: 200, body };
    },
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await approveButton(page).click();
  await confirmButton(page).click();

  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);
});

test("a rapid double click dispatches exactly one decision", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 200, body: { ok: true } }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await approveButton(page).click();
  await expect(confirmButton(page)).toBeEnabled();

  // Two clicks in the same task: React state has not re-rendered in between, so
  // both handlers run with the same open confirmation. Only one may dispatch.
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll("button"))
      .find((candidate) => /^Confirm approval$/.test(candidate.textContent?.trim() ?? ""));
    button?.click();
    button?.click();
  });

  await expect.poll(() => decisions.length).toBe(1);
  // Let any second request surface before asserting there was none.
  await page.waitForTimeout(500);
  expect(decisions.length).toBe(1);
  expect(decisions[0].body).toMatchObject({ decision: "approved" });
});

test("an explicit URL step never inherits another step's draft", async ({ page }) => {
  const OTHER_STEP = "syn-step-7302";
  const OTHER_DOC = "syn-doc-7302";
  await signIn(page);
  await mockApi(page, {
    queue: () => [
      stepRow(),
      stepRow({ step_id: OTHER_STEP, document_id: OTHER_DOC, document_number: "SYN-INV-B-7302" }),
    ],
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Only for step one.");

  // Open the other step explicitly: it starts empty, not with step one's note.
  await page.goto(`/dashboard/approvals?approvalStep=${OTHER_STEP}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(/SYN-INV-B-7302/);
  await expect(noteField(page)).toHaveValue("");

  // Back to the first step: its own note is still its own.
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(noteField(page)).toHaveValue("Only for step one.");
});

test("the decision board fits a 320px viewport without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page);
  await mockApi(page);
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("a browser that cannot read its decision records stays closed", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page);

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));

  // A store that cannot be parsed cannot prove that nothing is outstanding.
  await page.evaluate(() => {
    localStorage.setItem("invoiai.approval-dispatches.v1", "{not json");
  });
  await page.reload();

  await expect(page.getByText(/could not read its decision records/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  await expect(returnButton(page)).toBeDisabled();
  expect(decisions.length).toBe(0);
});

test("the 320px invoice identity is readable in full and the notices stay compact", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  // A long invoice number: the fixture's own is short enough to fit by luck, so
  // the identity is measured on the longest number the queue can carry here.
  const LONG_NUMBER = "INV-2026-000148-A";
  await signIn(page);
  await mockApi(page, {
    queue: () => [stepRow({ document_number: LONG_NUMBER })],
    // A notice is on screen, so its own geometry is measured too.
    readiness: readiness({
      invoice: {
        configuration_status: "configured",
        workspace_authority_count: 1,
        caller_status: "no_authority",
        caller_authorities: [],
      },
    }),
  });
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);

  const identity = page.getByLabel("Invoice / workflow version");
  await expect(identity).toHaveValue(LONG_NUMBER);

  // The invoice identity is shown on its own full-width line, and the whole
  // number fits inside the field: measured against the real text width, because
  // an input reports scrollWidth === clientWidth even when its text is cut off.
  const fits = await identity.evaluate((el) => {
    const input = el as HTMLInputElement;
    const style = getComputedStyle(input);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return { text: 0, inner: 0 };
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return {
      text: context.measureText(input.value).width,
      inner: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    };
  });
  expect(fits.text).toBeGreaterThan(0);
  expect(fits.text).toBeLessThanOrEqual(fits.inner);
  const identityBox = await identity.boundingBox();
  const noteBox = await noteField(page).boundingBox();
  expect(identityBox && noteBox).toBeTruthy();
  expect(Math.abs((identityBox!.x) - (noteBox!.x))).toBeLessThanOrEqual(2);
  expect(identityBox!.width).toBeGreaterThan(230);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // The notice is compact: no padding bigger than the phone's own spacing.
  const notice = page.locator(".ap-wiz-notice").first();
  const padding = await notice.evaluate((el) => {
    const style = getComputedStyle(el);
    return { top: parseFloat(style.paddingTop), left: parseFloat(style.paddingLeft) };
  });
  expect(padding.top).toBeLessThanOrEqual(8);
  expect(padding.left).toBeLessThanOrEqual(10);
});

test("a slow decision response is never unlocked by a pending read while it is still in flight", async ({ page }) => {
  const decisions = countDecisions(page);
  const historyReads = countHistoryReads(page);
  let releaseDecision: () => void = () => {};
  let recordDecided = false;
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 200, body: { ok: true } }),
    history: () => recordDecided
      ? { status: 200, body: timeline([historyStep({ decision: "approved", decided_at: "2026-12-31T10:00:00Z" })]) }
      : { status: 200, body: timeline([historyStep()]) },
  });
  // A response that takes a while: the queue and the record still say "pending"
  // while the request is on the wire.
  await page.route("**/api/bff/approvals/*/decide", async (route) => {
    await new Promise<void>((resolve) => { releaseDecision = resolve; });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Delayed response.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect.poll(() => decisions.length).toBe(1);

  // The readback for this step has been answered and says the step is still
  // awaiting a decision. That notice is written when the read comes back, so it
  // is the signal that the read ran — and the request is still on the wire, so
  // the write may still land and the persisted record must stand.
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect.poll(historyReads).toBeGreaterThan(0);
  const persisted = await page.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)).length : 0;
  });
  expect(persisted).toBe(1);
  await expect(approveButton(page)).toBeDisabled();
  // The confirmation is still open, but its own button is disabled: there is no
  // way to send a second decision from it.
  await expect(page.getByRole("group", { name: "Confirm approval decision" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Saving/ })).toBeDisabled();
  expect(decisions.length).toBe(1);

  // The response lands and the route reports success. The reconciliation that
  // follows it is the second record read; it still finds the step pending, and
  // a reported success is never settled by a pending read.
  const readsBeforeRelease = historyReads();
  releaseDecision();
  await expect.poll(historyReads).toBeGreaterThan(readsBeforeRelease);
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Check again$/ })).toBeVisible();
  const persistedAfter = await page.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)).length : 0;
  });
  expect(persistedAfter).toBe(1);
  expect(decisions.length).toBe(1);

  // Only the record itself saying the step is decided settles it.
  recordDecided = true;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/already approved/i).first()).toBeVisible();
  expect(decisions.length).toBe(1);
});

test("an unresolved dispatch survives a reload in the middle of the request", async ({ page }) => {
  const decisions = countDecisions(page);
  const historyReads = countHistoryReads(page);
  let releaseDecision: () => void = () => {};
  // While the abandoned request is unaccounted for, the record cannot be read —
  // so the reloaded screen is proving that the lock is read back from storage,
  // not that a delay happened to be long enough.
  let recordReadable = false;
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 200, body: { ok: true } }),
    history: () => recordReadable
      ? { status: 200, body: timeline([historyStep()]) }
      : { status: 503, body: { detail: { code: "AP_APPROVAL_SERVICE_UNAVAILABLE" } } },
  });
  await page.route("**/api/bff/approvals/*/decide", async (route) => {
    await new Promise<void>((resolve) => { releaseDecision = resolve; });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Reload mid-flight.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect.poll(() => decisions.length).toBe(1);

  // Reload while the request is still on the wire: the persisted record must
  // come back with the step, and nothing may be despatched automatically.
  await page.reload();
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  // The restored record is reconciled — the notice is written by that read.
  await expect(page.getByText(/could not confirm the current state of this step/i)).toBeVisible();
  const readsAfterReload = historyReads();
  expect(readsAfterReload).toBeGreaterThan(0);
  const persisted = await page.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)).length : 0;
  });
  expect(persisted).toBe(1);
  await expect(approveButton(page)).toBeDisabled();
  // No second decision left the browser by itself while the record was
  // unreadable — the only requests made were reads.
  expect(decisions.length).toBe(1);

  // The record answers that the step is still awaiting a decision. The original
  // request was never answered, so it may still land: a pending readback is not
  // a non-admission and the lock stays exactly where it was.
  recordReadable = true;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect.poll(historyReads).toBeGreaterThan(readsAfterReload);
  await expect(approveButton(page)).toBeDisabled();
  await expect(rejectButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);

  // The abandoned request finally lands and the route reports success. A
  // reported success is settled by the record and by nothing else, so the lock
  // still stands.
  releaseDecision();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);
});

/**
 * Hold the decision route open until the returned function is called, so a
 * request that has been sent and not yet answered stays exactly that way for as
 * long as the journey needs — no clock, no guess.
 */
async function holdDecide(target: Page): Promise<() => void> {
  let release: () => void = () => {};
  await target.route("**/api/bff/approvals/*/decide", async (route) => {
    await new Promise<void>((resolve) => { release = resolve; });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  return () => release();
}

test("two tabs that both rendered an enabled Approve send exactly one decision", async ({ page, context }) => {
  await signIn(page);
  const otherTab = await context.newPage();
  await signIn(otherTab);
  const decisions = countDecisions(page);
  const otherDecisions = countDecisions(otherTab);
  const options: MockOptions = {
    // The record answers that the step is still awaiting a decision, which says
    // nothing about either attempt: only the claim decides who sent it.
    history: () => ({ status: 200, body: timeline([historyStep()]) }),
  };
  await mockApi(page, options);
  await mockApi(otherTab, options);
  const releaseFirst = await holdDecide(page);
  const releaseSecond = await holdDecide(otherTab);

  // Both tabs render the same step with the same enabled button. There is no
  // rendered state in common between them and no record yet, so nothing on
  // screen can decide this.
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await otherTab.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(approveButton(page)).toBeEnabled();
  await expect(approveButton(otherTab)).toBeEnabled();

  // Both open the confirmation, then both confirm in the same moment. Each click
  // runs in its own tab's process: neither can see the other's React state.
  await approveButton(page).click();
  await approveButton(otherTab).click();
  await expect(confirmButton(page)).toBeEnabled();
  await expect(confirmButton(otherTab)).toBeEnabled();
  await Promise.all([confirmButton(page).click(), confirmButton(otherTab).click()]);

  // One claim, on the shared record, and one decision on the wire.
  await expect.poll(() => decisions.length + otherDecisions.length).toBe(1);
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)) : [];
  });
  expect(stored.length).toBe(1);
  // Exactly one tab lost: it reads the winner's value back and says so, and it
  // sends nothing. Which tab that is depends on the claim, so it is counted.
  const shows = (target: Page, text: RegExp) =>
    target.evaluate((pattern) => new RegExp(pattern).test(document.body.innerText), text.source);
  await expect
    .poll(async () =>
      Number(await shows(page, /already sent from this browser/i)) +
      Number(await shows(otherTab, /already sent from this browser/i)))
    .toBe(1);
  expect(decisions.length + otherDecisions.length).toBe(1);

  // The held request is finally answered. It reports success, which is never
  // settled by a readback that says the step is still awaiting a decision.
  releaseFirst();
  releaseSecond();
  await expect.poll(() => decisions.length + otherDecisions.length).toBe(1);
  await expect
    .poll(async () =>
      Number(await shows(page, /has not been settled yet/i)) +
      Number(await shows(otherTab, /has not been settled yet/i)))
    .toBeGreaterThan(0);
  await otherTab.close();
  // One decision in total, whichever tab sent it, and none afterwards.
  expect(decisions.length + otherDecisions.length).toBe(1);
});

test("a decision still waiting on the server is claimed once and never re-sent from another tab", async ({ page, context }) => {
  await signIn(page);
  const otherTab = await context.newPage();
  await signIn(otherTab);
  const decisions = countDecisions(page);
  const otherDecisions = countDecisions(otherTab);
  const options: MockOptions = {
    history: () => ({ status: 200, body: timeline([historyStep()]) }),
  };
  await mockApi(page, options);
  await mockApi(otherTab, options);
  const release = await holdDecide(page);

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await otherTab.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  // The second tab is open on the same step with an enabled button before any
  // record exists — the stale rendered state READY-03B names.
  await otherTab.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(confirmButton(otherTab)).toBeEnabled();

  // The first tab claims the step and its request is held on the server.
  await noteField(page).fill("Held on the server.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect.poll(() => decisions.length).toBe(1);

  // The second tab confirms with nothing but its stale button to go on. The
  // claim is on the shared record, so it is refused and nothing is sent.
  await confirmButton(otherTab).click();
  await expect(otherTab.getByText(/already sent from this browser/i)).toBeVisible();
  await expect(otherTab.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(approveButton(otherTab)).toBeDisabled();
  expect(otherDecisions.length).toBe(0);
  expect(decisions.length).toBe(1);

  const stored = await otherTab.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    return raw ? Object.keys(JSON.parse(raw)) : [];
  });
  expect(stored.length).toBe(1);

  // The server answers late: the request is over, and neither tab sends again.
  release();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  expect(decisions.length).toBe(1);
  expect(otherDecisions.length).toBe(0);
  await otherTab.close();
});

/**
 * READY-05 — the invoice's AP processing page is the second decision entry
 * point. It runs the same claim, the same unknown-outcome lock and the same
 * authoritative settlement, so a decision started on one screen cannot be sent
 * again from the other.
 */
test("a lost response is never re-sent from the invoice's AP processing page either, and leaves nothing sensitive in storage", async ({ page }) => {
  const decisions = countDecisions(page);
  let recordDecided = false;
  await signIn(page);
  await mockApi(page, {
    // The only decision this browser will make loses its answer in transit.
    decide: () => ({ status: 0, body: null, abort: true }),
    history: () => ({
      status: 200,
      body: recordDecided
        ? timeline(
            [historyStep({ decision: "approved", decided_at: "2026-12-02T10:05:00Z" })],
            [{
              id: "syn-event-1",
              workflow_id: "syn-wf-7301",
              step_id: STEP_ID,
              org_id: WORKSPACE.id,
              actor_id: "syn-user-syn-ws-7301",
              action: "document.approved",
              old_status: "pending",
              new_status: "approved",
              metadata: {
                decision: "approved",
                comment: "",
                attempt_id: (decisions[0]?.body as { attempt_id?: string } | undefined)?.attempt_id ?? "",
              },
              created_at: "2026-12-02T10:05:00Z",
            }],
          )
        : timeline([historyStep()]),
    }),
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Approve after the bank details were confirmed.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  expect(decisions.length).toBe(1);
  // The attempt lock is opaque: no note and no record fingerprint in storage.
  const stored = await page.evaluate(() => localStorage.getItem("invoiai.approval-dispatches.v1") ?? "");
  expect(stored).not.toContain("bank details were confirmed");
  expect(stored).not.toContain("Synthetic Supply Ltd");
  expect(stored).not.toContain("1840");
  expect(stored).not.toContain("recommendation");

  // The operator moves to the invoice itself: the same attempt is still open
  // there, and no second decision leaves the browser — on this surface too.
  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`);
  const card = page.locator('[data-approval-bound="true"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText(/has not been settled yet/i)).toBeVisible();
  await expect(card.getByRole("button", { name: /^Approve$/ })).toBeDisabled();
  // READY-06: no retry control is offered here, whatever the record's state.
  await expect(card.getByRole("button", { name: /send this attempt again/i })).toHaveCount(0);
  const settledBefore = countDecisions(page);
  await card.getByRole("button", { name: /^Check again$/ }).click();
  await page.waitForTimeout(1500);
  expect(decisions.length).toBe(1);
  expect(settledBefore.length).toBe(0);

  // Only the record's own answer — the committed decision event naming this
  // exact attempt — lifts the lock. Nothing was sent to make that happen.
  recordDecided = true;
  await card.getByRole("button", { name: /^Check again$/ }).click();
  await expect(card.getByRole("button", { name: /^Approve$/ })).toBeEnabled({ timeout: 15_000 });
  expect(decisions.length).toBe(1);
});

test("the AP processing screen claims nothing in a browser that cannot coordinate", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  // A browser without the cross-tab lock primitive: no claim, so nothing sent.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
  });
  await mockApi(page);

  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`);
  const card = page.locator('[data-approval-bound="true"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: /^Approve$/ }).click();
  await card.getByRole("button", { name: /Confirm approval/i }).click();
  await expect(card.getByText(/cannot coordinate a decision safely/i)).toBeVisible();
  expect(decisions.length).toBe(0);
  await expect(card.getByRole("button", { name: /^Approve$/ })).toBeEnabled();
});

test("a MFA step-up refusal returns the AP processing screen to the same invoice, step and note", async ({ page }) => {
  const decisions = countDecisions(page);
  await signIn(page);
  await mockApi(page, {
    decide: () => ({ status: 403, body: { detail: { code: "MFA_STEP_UP_REQUIRED", message: "Verify your authenticator." } } }),
  });

  await page.goto(`/dashboard/document/${DOC_ID}/ap-processing`);
  const card = page.locator('[data-approval-bound="true"]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  const note = card.locator("textarea").first();
  await note.fill("Approve only after the second signature arrives.");
  await card.getByRole("button", { name: /^Approve$/ }).click();
  await card.getByRole("button", { name: /Confirm approval/i }).click();

  // The route refused this exact attempt with the published step-up pair, so it
  // is over — and the round trip keeps the operator on the same invoice.
  await expect.poll(() => new URL(page.url()).pathname).toBe("/mfa");
  expect(decisions.length).toBe(1);
  const returnTo = await page.evaluate(() => sessionStorage.getItem("invoiai:mfa-return-to"));
  expect(returnTo ?? "").toContain(`/dashboard/document/${DOC_ID}/ap-processing`);

  await page.goto(returnTo ?? `/dashboard/document/${DOC_ID}/ap-processing`);
  const returned = page.locator('[data-approval-bound="true"]').first();
  await expect(returned).toBeVisible({ timeout: 20_000 });
  // The same note is still there, and the refusal released the attempt.
  await expect(returned.locator("textarea").first()).toHaveValue("Approve only after the second signature arrives.");
  await expect(returned.getByRole("button", { name: /^Approve$/ })).toBeEnabled();
  expect(decisions.length).toBe(1);
});

test("a 2xx without the attempt-outcome header keeps the lock until the record proves this exact attempt", async ({ page }) => {
  const decisions = countDecisions(page);
  let recordDecided = false;
  await signIn(page);
  await mockApi(page, {
    // 2xx but no X-Approval-Attempt-Outcome header: that settles nothing by itself.
    decide: () => ({ status: 200, body: { id: STEP_ID, decision: "approved" } }),
    history: () => {
      if (!recordDecided) return { status: 200, body: timeline([historyStep()]) };
      const attemptId = (decisions[0]?.body as { attempt_id?: string } | undefined)?.attempt_id ?? "";
      return {
        status: 200,
        body: timeline(
          [historyStep({ decision: "approved", decided_at: "2026-12-31T11:00:00Z" })],
          [{
            id: "syn-event-header",
            workflow_id: "syn-wf-7301",
            step_id: STEP_ID,
            org_id: WORKSPACE.id,
            actor_id: "syn-user-syn-ws-7301",
            action: "document.approved",
            old_status: "pending",
            new_status: "approved",
            metadata: { decision: "approved", comment: "", attempt_id: attemptId },
            created_at: "2026-12-31T11:00:00Z",
          }],
        ),
      };
    },
  });

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Approved with no outcome header.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  expect(decisions.length).toBe(1);
  const states = await page.evaluate(() => {
    const raw = localStorage.getItem("invoiai.approval-dispatches.v1");
    const blob = raw ? (JSON.parse(raw) as Record<string, { state?: string }>) : {};
    return Object.values(blob).map((record) => record.state);
  });
  expect(states).toEqual(["unknown"]);
  await expect(approveButton(page)).toBeDisabled();

  // Only the record itself, matching the exact attempt id, actor, step and
  // backend action, confirms the attempt and settles the lock.
  recordDecided = true;
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/already approved/i).first()).toBeVisible();
  expect(decisions.length).toBe(1);
});

test("two tabs on the same unresolved attempt both refuse to send anything more", async ({ page, context }) => {
  await signIn(page);
  const otherTab = await context.newPage();
  await signIn(otherTab);
  const decisions = countDecisions(page);
  const otherDecisions = countDecisions(otherTab);
  const options: MockOptions = {
    // The one request this browser makes loses its answer.
    decide: () => ({ status: 0, body: null, abort: true }),
    history: () => ({ status: 200, body: timeline([historyStep()]) }),
  };
  await mockApi(page, options);
  await mockApi(otherTab, options);

  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await noteField(page).fill("Retry once across tabs.");
  await approveButton(page).click();
  await confirmButton(page).click();
  await expect(page.getByText(/has not been settled yet/i)).toBeVisible();
  expect(decisions.length).toBe(1);

  // The second tab opens the same unresolved step: shared storage shows the
  // attempt, and nothing is sent automatically — there is no control that
  // could send it, on either tab.
  await otherTab.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(otherTab.getByText(/has not been settled yet/i)).toBeVisible();
  for (const target of [page, otherTab]) {
    await expect(target.getByRole("button", { name: /send this attempt again/i })).toHaveCount(0);
    await expect(target.getByRole("button", { name: /^Approve$/ })).toBeDisabled();
  }
  expect(otherDecisions.length).toBe(0);

  // Even a second confirm attempt from the stale confirmation of the first tab
  // cannot get past the claim, and the shared record carries no note.
  await expect(page.getByRole("button", { name: /^Confirm approval$/ })).toHaveCount(0);
  await otherTab.getByRole("button", { name: /^Check again$/ }).click();
  await page.getByRole("button", { name: /^Check again$/ }).click();
  await page.waitForTimeout(1500);
  expect(decisions.length).toBe(1);
  expect(otherDecisions.length).toBe(0);

  const stored = await page.evaluate(() => localStorage.getItem("invoiai.approval-dispatches.v1") ?? "");
  expect(stored).not.toContain("Retry once across tabs");
  const records = Object.values(JSON.parse(stored) as Record<string, Record<string, unknown>>);
  expect(records.length).toBe(1);
  expect(records[0].state).toBe("unknown");
  expect(Object.keys(records[0]).sort()).toEqual([
    "action", "attemptId", "claim", "dispatchedAt", "documentId", "state", "stepId", "updatedAt", "userId", "workflowId", "workspaceId",
  ]);
  await otherTab.close();
});
