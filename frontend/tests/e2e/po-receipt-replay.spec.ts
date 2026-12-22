import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Batch 2 — goods-receipt replay safety.
 *
 * Kevin's finding: an empty readback was treated as proof that nothing had been
 * admitted, so a user could re-record a delivery while the original request was
 * still completing. Every case below counts the outgoing financial mutations, not
 * the wording on screen: the assertion is the number of POSTs that left the browser.
 *
 *   1. a lost answer sends nothing further;
 *   2. a lost answer that was admitted is reconciled, never re-sent;
 *   3. an empty readback alone offers no replay;
 *   4. a header without lines is unresolved, not success;
 *   5. a refused storage write refuses the dispatch;
 *   6. a reload keeps the attempt and sends nothing;
 *   7. a settled, absent attempt replays exactly one identical request;
 *   8. repeated clicks send one request;
 *   9. a workspace switch does not replay the attempt into the new workspace.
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
    // Seed once: addInitScript runs on every navigation, and a reload after a
    // workspace switch would otherwise restore the first workspace.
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
async function seedAttempt(page: Page, options: { ageMs: number; reference?: string; workspaceId?: string }) {
  const reference = options.reference ?? "GRN-2026-SEED0001";
  await page.addInitScript(({ workspaceId, ageMs, reference, poId, storeKey }) => {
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
        lines: [{ purchase_order_line_id: "line-1", description: "Hydraulic valve assembly", sku: "HVA-400", quantity_ordered: 10, quantity_received: 10, quantity_accepted: 10, quantity_rejected: 0, unit_price: 100 }],
      },
      createdAt: new Date(Date.now() - ageMs).toISOString(),
    };
    localStorage.setItem(storeKey, JSON.stringify(all));
  }, { workspaceId: options.workspaceId ?? workspace, ageMs: options.ageMs, reference, poId: PO_ID, storeKey: STORE_KEY });
}

type PostPlan = {
  /** How the first POST answers. */
  answer: "lose-answer" | "accept" | "accept-committed-then-lose" | "header-only";
  /** What the receipt read returns. */
  readback: "empty" | "stored" | "fails";
};

async function mockReplaySurface(page: Page, plan: PostPlan) {
  const state = { posts: [] as Array<Record<string, unknown>>, reads: 0, stored: false };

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
        await route.abort("failed");
        return;
      }
      state.stored = true;
      if (plan.answer === "header-only") {
        // A header without its lines is not a recorded delivery.
        return json(200, { id: "grn-header", receipt_number: String(body.receipt_number ?? ""), status: "confirmed", lines: [] });
      }
      return json(200, {
        id: "grn-new",
        receipt_number: String(body.receipt_number ?? ""),
        status: "confirmed",
        purchase_order_id: PO_ID,
        lines: [receiptLine],
      });
    }
    if (path.includes("/ap/matching/receipts/")) {
      state.reads += 1;
      if (plan.readback === "fails") return json(500, { detail: "Receipt register unavailable" });
      if (plan.readback === "stored" && (state.stored || state.posts.length > 0)) {
        return json(200, [{ id: "grn-stored", receipt_number: String(state.posts[0]?.receipt_number ?? ""), purchase_order_id: PO_ID, status: "confirmed", received_at: "2026-11-05T12:00:00Z", lines: [receiptLine] }]);
      }
      return json(200, []);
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

test("a lost answer sends nothing further and offers no replay while settling", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "lose-answer", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);

  // The readback is authoritative and finds nothing — and that alone is not proof.
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
  await expect(page.getByText(/may still be completing/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a lost answer that was admitted is reconciled, never re-sent", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept-committed-then-lose", readback: "stored" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();

  // The stored receipt is found, so the attempt closes on evidence.
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("button", { name: /Record again/i })).toHaveCount(0);
  expect(state.posts).toHaveLength(1);
});

test("a header without lines is unresolved, not a recorded delivery", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "header-only", readback: "empty" });
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: /^Record receipt$/ }).click();

  await expect(page.getByText(/We could not confirm whether this receipt was saved/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Goods receipt .* recorded/i)).toHaveCount(0);
  // The attempt is still in durable storage, so nothing was silently accepted.
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORE_KEY);
  expect(stored && stored.includes(PO_ID)).toBe(true);
  expect(state.posts).toHaveLength(1);
});

test("a refused storage write refuses the dispatch", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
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
  // A reload is not a reason to re-send a financial write.
  expect(state.posts).toHaveLength(1);
});

test("a settled, absent attempt replays exactly one identical request", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  await seedAttempt(page, { ageMs: 5 * 60_000 });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  // Opening the page never dispatches.
  expect(state.posts).toHaveLength(0);

  await page.getByRole("button", { name: /Check receipt status/i }).first().click();
  await expect(page.getByText(/has had time to complete/i).first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /^Record receipt$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Record goods receipt/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: /Check receipt status/i }).click();
  const replay = dialog.getByRole("button", { name: /Record again \(same reference\)/i });
  await expect(replay).toBeVisible({ timeout: 20_000 });
  await replay.click();

  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
  // The replay carries the stored identity and the stored payload verbatim.
  const leftover = await page.evaluate((key) => localStorage.getItem(key), STORE_KEY);
  expect(state.posts[0].receipt_number).toBe("GRN-2026-SEED0001");
  expect(state.posts[0].external_id).toBe("grn-po-replay-SEED0001");
  expect(state.posts[0].received_at).toBe("2026-11-05T12:00:00.000Z");
  expect(state.posts[0].lines).toEqual([
    { purchase_order_line_id: "line-1", description: "Hydraulic valve assembly", sku: "HVA-400", quantity_ordered: 10, quantity_received: 10, quantity_accepted: 10, quantity_rejected: 0, unit_price: 100 },
  ]);
  // A successful replay clears its own attempt, leaving nothing behind.
  expect(leftover === null || !leftover.includes("GRN-2026-SEED0001")).toBe(true);
});

test("repeated clicks send one request", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  const dialog = await openForm(page);
  const submit = dialog.getByRole("button", { name: /^Record receipt$/ });
  // Two more clicks while the first is in flight must not become two more writes.
  await submit.click();
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await submit.click({ force: true, timeout: 1_000 }).catch(() => {});
  await expect(page.getByText(/Goods receipt .* recorded/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(1);
});

test("a workspace switch does not replay the attempt into another workspace", async ({ page }) => {
  await signIn(page);
  const state = await mockReplaySurface(page, { answer: "accept", readback: "empty" });
  await seedAttempt(page, { ageMs: 5 * 60_000 });

  await page.goto(`/dashboard/purchase-orders/${PO_ID}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/An earlier receipt attempt is still unresolved/i).first()).toBeVisible({ timeout: 20_000 });
  expect(state.posts).toHaveLength(0);

  // The other workspace has no attempt of its own: switching must not adopt this one.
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
