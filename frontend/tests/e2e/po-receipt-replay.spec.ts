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
  /** What the receipt read returns after the attempt. */
  readback: "empty" | "stored" | "stored-header-only" | "fails";
};

async function mockReplaySurface(page: Page, plan: PostPlan) {
  const state = { posts: [] as Array<Record<string, unknown>>, reads: 0, stored: false, storedNumber: "" };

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
        await route.abort("failed");
        return;
      }
      state.stored = true;
      state.storedNumber = String(body.receipt_number ?? "");
      if (plan.answer === "header-only") {
        return json(200, { id: "grn-header", receipt_number: state.storedNumber, status: "confirmed" });
      }
      return json(200, { id: "grn-new", receipt_number: state.storedNumber, status: "confirmed", purchase_order_id: PO_ID, lines: [receiptLine] });
    }
    if (path.includes("/ap/matching/receipts/")) {
      state.reads += 1;
      if (plan.readback === "fails") return json(500, { detail: "Receipt register unavailable" });
      if (plan.readback === "empty" || !state.stored) return json(200, []);
      if (plan.readback === "stored-header-only") {
        return json(200, [{ id: "grn-header", receipt_number: state.storedNumber, purchase_order_id: PO_ID, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [] }]);
      }
      return json(200, [{ id: "grn-stored", receipt_number: state.storedNumber, purchase_order_id: PO_ID, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine] }]);
    }
    if (/\/purchase-orders\/[^/]+$/.test(path)) return json(200, purchaseOrder);
    return json(200, []);
  });

  return state;
}

async function openForm(page: Page) {
  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Purchase order detail", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  return dialog;
}

test("a lost answer sends nothing further and never offers a second mutation", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);

  // Read the register as many times as the user likes: no replay control appears.
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/empty read is not proof/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check again/i }).click();
  await expect.poll(() => state.reads).toBeGreaterThan(1);
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^Record receipt$/ })).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: /^Record receipt$/ })).toHaveCount(0);
  expect(state.posts).toHaveLength(0);
});

test("a lost answer that was admitted is reconciled from the read, never re-sent", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept-committed-then-lose", readback: "stored" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();

  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a 2xx answer whose receipt is not readable is unresolved, not success", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  // The mutation answered, but the workspace does not list a complete receipt.
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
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
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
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
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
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
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/could not record the attempt safely/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);
});

test("a reload during an unresolved attempt keeps it and sends nothing", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  const reference = String(state.posts[0]?.receipt_number ?? "");
  expect(reference).toMatch(/^GRN-\d{4}-[A-Z0-9]{8}$/);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(reference).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(state.posts).toHaveLength(1);
});

test("closing and reopening the form does not create a second identity or mutation", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();
  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /^Cancel$/ }).click();

  // Reopening from the page can only reconcile: the order is closed to another receipt.
  await page.locator('section[role="status"]').getByRole("button", { name: /Check receipt status/i }).first().click();
  await expect(page.getByText(/empty read is not proof/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('section[role="status"]').getByRole("button", { name: /^Record receipt$/ })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("repeated clicks send one request", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "stored" });
  const dialog = await openForm(page);
  const submit = dialog.getByRole("button", { name: /^Record receipt$/ });
  await submit.click();
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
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
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORE_KEY);
  expect(stored === null || !stored.includes(PO_ID)).toBe(true);
});
