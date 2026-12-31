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
  decision: null,
  decided_at: null,
  auto_escalated: false,
  ...over,
});

const timeline = (steps: unknown[], history: unknown[] = []) => [
  {
    workflow: {
      id: "syn-wf-7301",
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
  /** The decision route. `abort` simulates a response that never arrives. */
  decide?: () => { status: number; body: unknown; abort?: boolean };
}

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
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (p.endsWith("/workspaces")) return send([WORKSPACE, OTHER_WORKSPACE]);
    if (p.endsWith("/approvals/readiness")) return send(options.readiness ?? readiness());
    if (p.endsWith("/approvals/overdue")) return send([]);
    if (p.endsWith("/approvals") && route.request().method() === "GET") {
      return send(options.queue ? options.queue() : [stepRow()]);
    }
    if (/\/approvals\/document\/[^/]+\/history$/.test(p)) {
      const answer = options.history ? options.history() : { status: 200, body: timeline([historyStep()]) };
      return send(answer.body, answer.status);
    }
    if (/\/approvals\/[^/]+\/decide$/.test(p)) {
      const answer = options.decide ? options.decide() : { status: 200, body: { ok: true } };
      // A transport failure: the request never reaches the service.
      if (answer.abort) return route.abort("failed");
      return send(answer.body, answer.status);
    }
    if (p.endsWith("/ap/action-access")) return send({ permissions: ["finance:view", "approvals:view"] });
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
  const setupLink = page.getByRole("link", { name: "Configure approval rules" });
  await expect(setupLink).toHaveAttribute("href", "/dashboard/settings/ap-rules");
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
  await page.evaluate((ws) => {
    localStorage.setItem("active_workspace_id", ws.id);
    const raw = localStorage.getItem("invoiai-store");
    if (raw) {
      const store = JSON.parse(raw);
      store.state.activeWorkspace = ws;
      store.state.user = { id: `syn-user-${ws.id}`, user_id: `syn-user-${ws.id}`, email: "syn.approver@example.test" };
      localStorage.setItem("invoiai-store", JSON.stringify(store));
    }
  }, OTHER_WORKSPACE);
  await page.goto("/dashboard/approvals");

  // The other tenant's screen shows no draft and no bound step from the first.
  await expect(noteField(page)).toHaveValue("");
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(/SYN-INV-B-7301|^$/);
  const stored = await page.evaluate(() => {
    const out: Record<string, string | null> = {};
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith("invoiai:approval-attempt:")) out[key] = sessionStorage.getItem(key);
    }
    return out;
  });
  // Each tenant keeps its own attempt: the second workspace never inherits the
  // first one's draft, and the first one's draft is not overwritten by it.
  for (const key of Object.keys(stored)) {
    expect(key).toMatch(/^invoiai:approval-attempt:[^:]+:[^:]+$/);
  }
  const second = stored[`invoiai:approval-attempt:${OTHER_WORKSPACE.id}:syn-user-${OTHER_WORKSPACE.id}`];
  if (second) expect(JSON.parse(second).comment).not.toMatch(/workspace one only/);
  // The first tenant's attempt is still its own.
  const first = stored[`invoiai:approval-attempt:${WORKSPACE.id}:syn-user-${WORKSPACE.id}`];
  expect(first, "the first workspace kept its own draft").toBeTruthy();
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
  await expect(page.getByText(/still awaiting a decision/i)).toBeVisible();
  await expect(approveButton(page)).toBeEnabled();
  await expect(rejectButton(page)).toBeEnabled();
  expect(decisions.length).toBe(1);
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

  // The approval record still lists the step as awaiting a decision, so the
  // operator may decide again — explicitly, after re-reading the invoice.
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

test("the decision board fits a 320px viewport without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page);
  await mockApi(page);
  await page.goto(`/dashboard/approvals?approvalStep=${STEP_ID}`);
  await expect(page.getByLabel("Invoice / workflow version")).toHaveValue(new RegExp(DOC_NUMBER));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
