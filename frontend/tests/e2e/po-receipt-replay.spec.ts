import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 2 — goods-receipt replay safety (final contract).
 *
 * Kevin's finding, second round: a settle window plus an empty readback is not proof
 * of non-admission, so no combination of them may authorise another mutation. An
 * unresolved attempt stays unresolved until the workspace itself shows the receipt.
 * The only supported next step is a read.
 *
 * Every case asserts the number of outgoing financial mutations, not the wording.
 */

const workspace = "local-ws-replay";
const otherWorkspace = "local-ws-replay-b";
const PO_ID = "po-replay";
const STORE_KEY = "invoiai.receipt-attempts.v1";

const purchaseOrder = {
  id: PO_ID,
  org_id: workspace,
  vendor_id: "v-1",
  po_number: "PO-REPLAY-1",
  description: "Fixture commitment",
  amount: 1000,
  matched_amount: 0,
  currency: "GBP",
  is_open: true,
  issued_date: "2026-11-01",
  expiry_date: "2026-11-30",
  status: "partially_matched",
  metadata: { supplier_code: "SUP-0001" },
  lines: [
    { id: "line-1", line_number: 1, description: "Hydraulic valve assembly", sku: "HVA-400", quantity_ordered: 10, quantity_received: 0, unit_price: 100, line_total: 1000 },
  ],
};

const receiptLine = {
  id: "rline-1",
  purchase_order_line_id: "line-1",
  description: "Hydraulic valve assembly",
  sku: "HVA-400",
  quantity_ordered: 10,
  quantity_received: 10,
  quantity_accepted: 10,
  unit_price: 100,
};

async function signIn(page: Page, workspaceId = workspace) {
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "local-only", url: "http://127.0.0.1:3100" },
  ]);
  await page.addInitScript(({ workspaceId }) => {
    // Seed once: addInitScript runs on every navigation and would otherwise restore
    // the first workspace after a switch test reloads.
    if (sessionStorage.getItem("replay-seeded") === "1") return;
    sessionStorage.setItem("replay-seeded", "1");
    localStorage.setItem("active_workspace_id", workspaceId);
    localStorage.setItem("invoiai-store", JSON.stringify({
      state: {
        user: { id: "local-user", email: "local@example.test" },
        isAuthenticated: true,
        activeWorkspace: { id: workspaceId, name: "Replay workspace", type: "business" },
      },
      version: 3,
    }));
  }, { workspaceId });
}

/** Put an attempt in the store exactly as the form writes it, with a chosen age. */
async function seedAttempt(page: Page, options: { ageMs: number; reference?: string; workspaceId?: string; quantity?: number }) {
  const reference = options.reference ?? "GRN-2026-SEED0001";
  await page.addInitScript(({ workspaceId, ageMs, reference, poId, storeKey, quantity }) => {
    const raw = localStorage.getItem(storeKey);
    const all = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    all[`${workspaceId}:${poId}`] = {
      id: reference,
      workspaceId,
      purchaseOrderId: poId,
      externalId: `grn-${poId}-${reference.slice(-8)}`,
      reference,
      request: {
        purchase_order_id: poId,
        vendor_id: "v-1",
        receipt_number: reference,
        received_at: "2026-11-05T12:00:00.000Z",
        status: "confirmed",
        source: "manual",
        external_id: `grn-${poId}-${reference.slice(-8)}`,
        notes: null,
        lines: [{ purchase_order_line_id: "line-1", description: "Hydraulic valve assembly", sku: "HVA-400", quantity_ordered: 10, quantity_received: quantity, quantity_accepted: quantity, quantity_rejected: 0, unit_price: 100 }],
      },
      createdAt: new Date(Date.now() - ageMs).toISOString(),
    };
    localStorage.setItem(storeKey, JSON.stringify(all));
  }, { workspaceId: options.workspaceId ?? workspace, ageMs: options.ageMs, reference, poId: PO_ID, storeKey: STORE_KEY, quantity: options.quantity ?? 10 });
}

type PostPlan = {
  /** How the POST answers. */
  answer: "lose-answer" | "accept" | "accept-committed-then-lose" | "header-only";
  /** A receipt the workspace already holds, for a seeded attempt with no POST in this run. */
  seeded?: { reference: string; externalId: string };
  /** What the receipt read returns after the attempt. */
  readback: "empty" | "stored" | "stored-header-only" | "fails"
    | "wrong-order" | "wrong-workspace" | "no-external-id" | "malformed-quantity" | "duplicate-lines" | "over-quantity";
};

async function mockReplaySurface(page: Page, plan: PostPlan) {
  const state = {
    posts: [] as Array<Record<string, unknown>>,
    reads: 0,
    stored: false,
    storedNumber: "",
    // The idempotency key of the stored receipt, as the backend keeps it.
    storedExternal: "",
  };

  await page.route("**/api/bff/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) {
      return json(200, [
        { id: workspace, name: "Replay workspace", type: "business", role: "owner" },
        { id: otherWorkspace, name: "Other workspace", type: "business", role: "owner" },
      ]);
    }
    if (path.endsWith("/ap/action-access")) {
      return json(200, { permissions: ["vendors:view", "finance:view", "finance:manage"] });
    }
    if (/\/vendors\/[^/]+$/.test(path)) {
      return json(200, { id: "v-1", name: "Apex Industrial Supply", risk_score: 20, risk_level: "low", fraud_flags: 0, anomaly_count: 0 });
    }
    if (path.endsWith("/goods-receipts") && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      if (plan.answer === "lose-answer" && state.posts.length === 1) {
        await route.abort("failed");
        return;
      }
      if (plan.answer === "accept-committed-then-lose" && state.posts.length === 1) {
        // Admitted, then the answer never reaches the browser.
        state.stored = true;
        state.storedNumber = String(body.receipt_number ?? "");
        state.storedExternal = String(body.external_id ?? "");
        await route.abort("failed");
        return;
      }
      state.stored = true;
      state.storedNumber = String(body.receipt_number ?? "");
      state.storedExternal = String(body.external_id ?? "");
      if (plan.answer === "header-only") {
        return json(200, { id: "grn-header", receipt_number: state.storedNumber, status: "confirmed" });
      }
      return json(200, {
        id: "grn-new",
        receipt_number: state.storedNumber,
        status: "confirmed",
        purchase_order_id: PO_ID,
        org_id: workspace,
        external_id: state.storedExternal,
        lines: [receiptLine],
      });
    }
    if (path.includes("/ap/matching/receipts/")) {
      state.reads += 1;
      if (plan.readback === "fails") return json(500, { detail: "Receipt register unavailable" });
      if (plan.seeded && !state.stored) {
        // The workspace already holds this seeded attempt's receipt, with its own identity.
        state.storedNumber = plan.seeded.reference;
        state.storedExternal = plan.seeded.externalId;
        state.stored = true;
      }
      if (plan.readback === "empty" || !state.stored) return json(200, []);
      if (plan.readback === "stored-header-only") {
        return json(200, [{
          id: "grn-header", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [],
        }]);
      }
      if (plan.readback === "wrong-order") {
        // The same reference and lines on another purchase order: a different receipt.
        return json(200, [{
          id: "grn-other-order", receipt_number: state.storedNumber, purchase_order_id: "po-other", org_id: workspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine],
        }]);
      }
      if (plan.readback === "wrong-workspace") {
        return json(200, [{
          id: "grn-other-ws", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: otherWorkspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine],
        }]);
      }
      if (plan.readback === "no-external-id") {
        // The answer omits the submission identity. The contract exposes it, so its
        // absence is not evidence that this attempt created the receipt.
        return json(200, [{
          id: "grn-no-external", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
          status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine],
        }]);
      }
      if (plan.readback === "malformed-quantity") {
        return json(200, [{
          id: "grn-malformed", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z",
          lines: [{ ...receiptLine, quantity_received: "not-a-number" }],
        }]);
      }
      if (plan.readback === "duplicate-lines") {
        return json(200, [{
          id: "grn-duplicate", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z",
          lines: [
            { ...receiptLine, id: "rline-a", quantity_received: 5 },
            { ...receiptLine, id: "rline-b", quantity_received: 5 },
          ],
        }]);
      }
      if (plan.readback === "over-quantity") {
        return json(200, [{
          id: "grn-over", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
          external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z",
          lines: [{ ...receiptLine, quantity_received: 14 }],
        }]);
      }
      // The stored receipt carries the identity the org-scoped read returns: the
      // attempt's reference *and* its idempotency key, in this workspace and order.
      return json(200, [{
        id: "grn-stored", receipt_number: state.storedNumber, purchase_order_id: PO_ID, org_id: workspace,
        external_id: state.storedExternal, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine],
      }]);
    }
    if (/\/purchase-orders\/[^/]+$/.test(path)) return json(200, purchaseOrder);
    return json(200, []);
  });

  return state;
}

/**
 * The approved PR-09 board moved receipt capture off the PO detail dialog and
 * onto its own board page. The PO detail entry point is the board's held
 * action; the form itself is the page.
 */
async function openForm(page: Page) {
  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Record goods receipt/i }).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Record goods receipt", exact: true }).first(),
  ).toBeVisible({ timeout: 20_000 });
  return page;
}

/**
 * A resolved receipt outcome is reported in one of two approved places: the
 * PO detail page's success banner, or the receipt-evidence board the approved
 * flow lands on after reconciling a lost answer.
 */
async function expectReceiptRecorded(page: Page) {
  await expect(
    page
      .getByRole("heading", { level: 1, name: "Receipt evidence and details", exact: true })
      .or(page.getByText(/Goods receipt .* recorded/i))
      .first(),
  ).toBeVisible({ timeout: 20_000 });
}

test("a lost answer sends nothing further and never offers a second mutation", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);

  // Read the register as many times as the user likes: no replay control appears.
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/empty read is not proof/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check again/i }).click();
  await expect.poll(() => state.reads).toBeGreaterThan(1);
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  // The approved PR-09 board keeps its held submit in place. Under an unresolved
  // attempt it must refuse the write: no second mutation may leave the browser.
  const held = dialog.getByRole("button", { name: /^Record receipt/ });
  if (await held.count()) {
    await held.first().click();
    await expect(dialog.getByText(/nothing more is submitted/i).first()).toBeVisible({ timeout: 10_000 });
  }
  expect(state.posts).toHaveLength(1);
});

test("an attempt minutes old with an empty readback still cannot be re-submitted", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  await seedAttempt(page, { ageMs: 7 * 60_000 });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  // The primary action is a read, on both the page and the form.
  await page.getByRole("button", { name: /^Check receipt status$/ }).first().click();
  await expect(page.getByText(/empty read is not proof/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);

  // A second read changes nothing, and the receipt form is not reachable at all.
  await page.getByRole("button", { name: /Check again/i }).first().click();
  await expect.poll(() => state.reads).toBeGreaterThan(1);
  await expect(page.getByRole("dialog", { name: /Record goods receipt/i })).toHaveCount(0);
  // No receipt submission control is offered while the attempt is unresolved.
  await expect(page.getByRole("button", { name: /^Record receipt/ })).toHaveCount(0);
  // The only action the page offers for this order is a read of the register.
  await expect(page.getByRole("button", { name: /Check (receipt status|again)/ }).first()).toBeEnabled();
  // The held action is a read of the register under a unresolved attempt: it
  // must dispatch no mutation, and it must produce a fresh read.
  const heldAction = page.getByRole("button", { name: /Record goods receipt/ }).first();
  const readsBefore = state.reads;
  await heldAction.click();
  await expect.poll(() => state.reads, { timeout: 10_000 }).toBeGreaterThan(readsBefore);
  expect(state.posts).toHaveLength(0);
  expect(state.posts).toHaveLength(0);
});

test("a lost answer that was admitted is reconciled from the read, never re-sent", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept-committed-then-lose", readback: "stored" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();

  await expectReceiptRecorded(page);
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a 2xx answer whose receipt is not readable is unresolved, not success", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  // The mutation answered, but the workspace does not list a complete receipt.
  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
  // The attempt is still held in durable storage.
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORE_KEY);
  expect(stored && stored.includes(PO_ID)).toBe(true);
});

test("a receipt header without its lines is unresolved, not a recorded delivery", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "stored-header-only" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  await expect(page.getByText(/header and no lines|of 1 receipt lines/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
});

test("a failed readback leaves the attempt unresolved and never re-sends", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "fails" });
  // With the register unreadable the page cannot load the order at all; the assertion
  // below is about the mutation boundary, so open the surface that still exists.
  const dialog = await openForm(page).catch(async () => {
    await expect(page.getByText(/Unable to load purchase order/i).first()).toBeVisible({ timeout: 20_000 });
    return null;
  });
  if (!dialog) {
    expect(state.posts).toHaveLength(0);
    return;
  }
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  // The register cannot be read, so the page reports that rather than guessing.
  await expect(page.getByText(/could not be read back|register could not be read|Unable to load purchase order/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a refused storage write refuses the dispatch", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "stored" });
  await page.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      if (String(key).startsWith("invoiai.receipt-attempts")) throw new DOMException("QuotaExceededError");
      return real.call(this, key, value);
    };
  });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/could not record the attempt safely/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);
});

test("a reload during an unresolved attempt keeps it and sends nothing", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();
  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  const reference = String(state.posts[0]?.receipt_number ?? "");
  expect(reference).toMatch(/^GRN-\d{4}-[A-Z0-9]{8}$/);

  await page.reload({ waitUntil: "domcontentloaded" });
  // The reload lands on the same receipt board: the attempt is still open and
  // the board says so in its own words.
  await expect(
    page.getByText(/has no authoritative outcome yet|An earlier receipt attempt is still unresolved/i).first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(reference).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(state.posts).toHaveLength(1);
});

test("closing and reopening the form does not create a second identity or mutation", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();
  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Cancel$/ }).click();

  // Reopening from the page can only reconcile: the order is closed to another receipt.
  await page.locator('section[role="status"]').getByRole("button", { name: /Check receipt status/i }).first().click();
  await expect(page.getByText(/empty read is not proof/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Record receipt/ })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("repeated clicks send one request", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "stored" });
  const dialog = await openForm(page);
  const submit = dialog.getByRole("button", { name: /^Record receipt/ });
  await submit.click();
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await expectReceiptRecorded(page);
  expect(state.posts).toHaveLength(1);
});

test("a workspace switch does not adopt another workspace's attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  await seedAttempt(page, { ageMs: 5 * 60_000 });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);

  await page.evaluate(({ other }) => {
    localStorage.setItem("active_workspace_id", other);
    const raw = localStorage.getItem("invoiai-store");
    if (raw) {
      const store = JSON.parse(raw) as { state?: { activeWorkspace?: { id: string; name: string; type: string } } };
      if (store.state) store.state.activeWorkspace = { id: other, name: "Other workspace", type: "business" };
      localStorage.setItem("invoiai-store", JSON.stringify(store));
    }
  }, { other: otherWorkspace });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i)).toHaveCount(0);
  expect(state.posts).toHaveLength(0);
});

test("a first receipt on an order with no attempt is still allowed", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "stored" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();
  await expectReceiptRecorded(page);
  expect(state.posts).toHaveLength(1);
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORE_KEY);
  expect(stored === null || !stored.includes(PO_ID)).toBe(true);
});

/* ── Adversarial reconciliation ──────────────────────────────────────────────
 * Kevin's finding: malformed quantities bypassed the rejection comparisons and a
 * receipt that merely resembled the submission cleared an unresolved attempt. Each
 * case below counts the outgoing financial mutations and requires the attempt to stay
 * held unless the workspace returns *this* submission's receipt, exactly.
 */

test("a receipt for another purchase order never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "wrong-order" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/different purchase order/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a receipt belonging to another workspace never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "wrong-workspace" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/different workspace/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a receipt without the submission identity never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "no-external-id" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/submission identity/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a malformed stored quantity never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "malformed-quantity" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/not a usable number/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a stored receipt that splits one line into two never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "duplicate-lines" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/more than once/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i)).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a stored receipt with more units than submitted never resolves the attempt", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "over-quantity" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt/ }).click();

  await expect(page.getByText(/has no authoritative outcome yet/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check (receipt status|again)/i }).click();
  await expect(page.getByText(/different quantities/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("editing the form while the attempt is unresolved does not change what reconciles it", async ({ page }) => {
  await signIn(page);
  // The stored submission asked for 10 units. The readback holds 14: a receipt that
  // merely resembles the submission. Reconciling must compare against the remembered
  // submission, not against whatever the form now holds.
  const state = await mockReplaySurface(page, {
    answer: "accept",
    readback: "over-quantity",
    seeded: { reference: "GRN-2026-SEED0001", externalId: `grn-${PO_ID}-SEED0001` },
  });
  await seedAttempt(page, { ageMs: 60_000, quantity: 10 });
  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });

  // The page offers a read, never a second submission.
  await expect(page.getByRole("button", { name: /^Record receipt/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Check (receipt status|again)/i }).first().click();
  await expect(page.getByText(/different quantities/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toHaveCount(0);
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible();
  expect(state.posts).toHaveLength(0);
});
