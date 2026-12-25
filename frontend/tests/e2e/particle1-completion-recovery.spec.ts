import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * FreePi 3 / Particle 1 — company-creation recovery (Kevin's release-critical finding).
 *
 * The previous recovery picked the first workspace in the list and, if the list
 * was empty, told the user to create the company again. Both are wrong: an
 * unrelated membership is not proof of this onboarding, and a dispatched write
 * may already have committed.
 *
 * Every test below counts outgoing `POST /onboarding/complete` requests and
 * asserts that an unresolved attempt never produces a second one.
 */

const DRAFT = {
  name: "Cedarline Consulting Ltd", country: "GB", currency: "GBP",
  business_type: "registered_company", industry: "consulting",
  company_size: "2-10", monthly_invoice_volume: "11-25",
  accounting_software: "quickbooks", invite_emails: [], approver_email: "",
};

const STORE = "invoiai.onboarding-completion.v1";

function workspace(id: string, name = "Cedarline Consulting Ltd") {
  return {
    id, name, slug: id, type: "business", role: "owner",
    plan: "free", currency: "GBP", created_at: "2026-12-24T00:00:00.000Z",
  };
}

async function seedPrincipal(page: Page, userId: string) {
  await page.addInitScript((id: string) => {
    if (!window.localStorage.getItem("invoiai-store")) {
      window.localStorage.setItem(
        "invoiai-store",
        JSON.stringify({
          state: {
            user: { user_id: id, email: "owner@cedarline.test", plan: "free", usage: {} },
            isAuthenticated: true,
            sidebarOpen: true,
            uploadProgress: 0,
            activeWorkspace: null,
          },
          version: 3,
        }),
      );
    }
  }, userId);
  await page.context().addCookies([
    { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
  ]);
}

interface Api {
  complete: number;
  completeBodies: Record<string, unknown>[];
  draftPut: number;
  draftGet: number;
  workspacesGet: number;
}

async function mockApi(
  page: Page,
  opts: {
    /** `failFrom` fails the draft read from the Nth GET on (default 1). */
    draft?: {
      completed?: boolean;
      workspace_id?: string | null;
      fail?: boolean;
      failFrom?: number;
      /** From this draft GET on, the completion is committed (delayed commit). */
      completedFrom?: number;
    };
    /** `failFrom` fails the workspace read from the Nth GET on (default 1). */
    workspaces?: {
      list: ReturnType<typeof workspace>[];
      /** What the account could see before the attempt was dispatched. */
      before?: ReturnType<typeof workspace>[];
      fail?: boolean;
      failFrom?: number;
      delayMs?: number;
    };
    /** `"abort"` drops the connection: the server may have acted, the client never hears back. */
    complete?: (attempt: number) => { status: number; body?: unknown; delayMs?: number } | "abort";
  } = {},
): Promise<Api> {
  const api: Api = { complete: 0, completeBodies: [], draftPut: 0, draftGet: 0, workspacesGet: 0 };
  // The server's state only changes once a completion was actually dispatched.
  const attempted = () => api.complete > 0;

  await page.route("**/api/bff/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) {
      api.workspacesGet += 1;
      if (opts.workspaces?.delayMs) await new Promise((r) => setTimeout(r, opts.workspaces?.delayMs));
      if (opts.workspaces?.fail && api.workspacesGet >= (opts.workspaces.failFrom ?? 1)) {
        return json({ detail: "Service unavailable" }, 503);
      }
      if (!attempted() && opts.workspaces?.before) return json(opts.workspaces.before);
      return json(opts.workspaces?.list ?? []);
    }
    if (path.endsWith("/onboarding/draft")) {
      if (method === "PUT") {
        api.draftPut += 1;
        return json({ step: 6, completed: false, data: DRAFT });
      }
      api.draftGet += 1;
      if (opts.draft?.fail && api.draftGet >= (opts.draft.failFrom ?? 1)) {
        return json({ detail: "Service unavailable" }, 503);
      }
      const committed = opts.draft?.completedFrom !== undefined
        ? api.draftGet >= opts.draft.completedFrom
        : (opts.draft?.completed ?? false);
      return json({
        step: 6,
        completed: committed,
        workspace_id: committed ? (opts.draft?.workspace_id ?? null) : (opts.draft?.workspace_id ?? null),
        data: DRAFT,
      });
    }
    if (path.endsWith("/auth/mfa/factors")) {
      return json({ factors: [{ id: "f1", status: "verified", type: "totp" }], step_up_fresh: false });
    }
    if (path.endsWith("/onboarding/complete")) {
      api.complete += 1;
      api.completeBodies.push(JSON.parse(route.request().postData() ?? "{}"));
      if (opts.complete) {
        const answer = opts.complete(api.complete);
        if (answer === "abort") return route.abort("connectionreset");
        if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
        return json(answer.body ?? {}, answer.status);
      }
      return json({ workspace: workspace("org-new") });
    }
    return json({});
  });

  return api;
}

async function gotoReview(page: Page) {
  await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
  // Either the review step or an unresolved completion owns the screen.
  await expect(page.locator('[data-anchor="completion-create"], [data-anchor="completion-check"]').first())
    .toBeVisible();
}

async function doubleClickCreate(page: Page) {
  // Fire both clicks in one synchronous turn: Playwright's actionability wait
  // would otherwise serialise them and hide the real double-submit window.
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-anchor="completion-create"]');
    button?.click();
    button?.click();
  });
}

test.describe("Particle 1 — company creation recovery", () => {
  test("a rapid double submission sends exactly one creation request", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      draft: { completed: false },
      workspaces: { list: [] },
      // A slow answer keeps both synchronous clicks inside the in-flight window.
      complete: () => ({ status: 200, body: { workspace: workspace("org-new") }, delayMs: 400 }),
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.complete).toBe(1);
  });

  test("a lost response after a successful creation recovers the exact company", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { completed: true, workspace_id: "org-new" },
      // Nothing existed before the attempt; the created company is new to it.
      workspaces: { list: [workspace("org-new")], before: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.complete).toBe(1);
    const active = await page.evaluate(() => localStorage.getItem("active_workspace_id"));
    expect(active).toBe("org-new");
    // The resolved attempt is cleared only after the authoritative answer.
    expect(await page.evaluate((key) => localStorage.getItem(key), STORE)).toBe("{}");
  });

  test("a lost response with an incomplete draft keeps the attempt unresolved", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      // The draft read lands before (or outside) the commit: an incomplete draft
      // is *not* proof that nothing happened.
      draft: { completed: false, workspace_id: null },
      workspaces: { list: [], before: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/hasn't come back yet/i)).toBeVisible();
    expect(api.complete).toBe(1);
    // No second creation is offered while the outcome is unresolved.
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Check again/ })).toBeVisible();
    expect(api.complete).toBe(1);
  });

  test("a delayed commit resolves on a later read without a second creation", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      // The first reconciliation read sees an incomplete draft; the later
      // check sees the transaction committed.
      draft: { completed: false, workspace_id: "org-new", completedFrom: 3 },
      workspaces: { list: [workspace("org-new")], before: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/hasn't come back yet/i)).toBeVisible();
    expect(api.complete).toBe(1);

    await page.getByRole("button", { name: /Check again/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-new");
    expect(api.complete).toBe(1);
  });

  test("the documented replay recovers the company from the same attempt", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      // First answer lost, second answer is the backend's replay-safe reply.
      complete: (attempt) =>
        attempt === 1
          ? "abort"
          : { status: 200, body: { workspace: workspace("org-new") } },
      draft: { completed: false, workspace_id: null },
      workspaces: { list: [workspace("org-new")], before: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/hasn't come back yet/i)).toBeVisible();
    expect(api.complete).toBe(1);

    await page.locator('[data-anchor="completion-replay"]').click();
    await expect(page).toHaveURL(/\/dashboard/);
    // The replay re-sends the identical payload of the same attempt.
    expect(api.complete).toBe(2);
    expect(api.completeBodies[1]).toEqual(api.completeBodies[0]);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-new");
  });

  test("an unrelated earlier completion is not proof for this attempt", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      // The draft is completed, but it names a company that already existed when
      // this attempt was dispatched.
      draft: { completed: true, workspace_id: "org-old" },
      workspaces: { list: [workspace("org-old")], before: [workspace("org-old")] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/i)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    expect(api.complete).toBe(1);
  });

  test("a completed draft naming a company this account cannot see is not success", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { completed: true, workspace_id: "org-elsewhere" },
      workspaces: { list: [], before: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/i)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
    expect(api.complete).toBe(1);
  });

  test("an existing unrelated workspace is never taken as this onboarding's result", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => ({ status: 500 }),
      draft: { completed: false, workspace_id: null },
      workspaces: {
        list: [workspace("org-unrelated", "Somebody Else Ltd")],
        before: [workspace("org-unrelated", "Somebody Else Ltd")],
      },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/hasn't come back yet/i)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    expect(api.complete).toBe(1);
  });

  test("an existing workspace with the same display name proves nothing", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => ({ status: 500 }),
      draft: { completed: false, workspace_id: null },
      // Same name as the submitted payload, different company — and one that
      // already existed when the attempt was sent.
      workspaces: {
        list: [workspace("org-namesake", "Cedarline Consulting Ltd")],
        before: [workspace("org-namesake", "Cedarline Consulting Ltd")],
      },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/hasn't come back yet/i)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
    expect(api.complete).toBe(1);
  });

  test("multiple newly visible workspaces resolve to the exact created company", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { completed: true, workspace_id: "org-third" },
      workspaces: {
        list: [workspace("org-first"), workspace("org-third"), workspace("org-second")],
        before: [workspace("org-first")],
      },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-third");
    expect(api.complete).toBe(1);
  });

  test("an unreadable workspace list stays unresolved and offers only read-only recovery", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { completed: true, workspace_id: "org-new" },
      // The list reads fine on load and for the pre-dispatch read; it fails
      // only once reconciliation asks.
      workspaces: { list: [], fail: true, failFrom: 3 },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Check again/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    expect(api.complete).toBe(1);
    // Re-checking is read-only unless the authoritative read resolves it.
    await page.getByRole("button", { name: /Check again/ }).click();
    await page.waitForTimeout(200);
    expect(api.complete).toBe(1);
  });

  test("reload during an unresolved completion keeps the attempt and never re-sends", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { fail: true, failFrom: 2 },
      workspaces: { list: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/)).toBeVisible();
    expect(api.complete).toBe(1);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByText(/couldn't confirm whether your company was created/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Check again/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    expect(api.complete).toBe(1);
  });

  test("navigating away and returning keeps the attempt unresolved", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      complete: () => "abort",
      draft: { fail: true, failFrom: 2 },
      workspaces: { list: [] },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/)).toBeVisible();

    await page.goto("/login", { waitUntil: "networkidle" });
    await gotoReview(page);
    await expect(page.getByText(/couldn't confirm whether your company was created/)).toBeVisible();
    expect(api.complete).toBe(1);
  });

  test("corrupted attempt storage is uncertainty, not a clean slate", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    await page.addInitScript((key: string) => {
      if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, "{not json");
    }, STORE);
    const api = await mockApi(page, { draft: { completed: false }, workspaces: { list: [] } });
    await gotoReview(page);
    await expect(page.getByText(/can't read the record of your last setup attempt/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Create company/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Check again/ })).toBeVisible();
    expect(api.complete).toBe(0);
  });

  test("unavailable storage refuses the dispatch instead of sending it unprotected", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    await page.addInitScript((key: string) => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function patched(name: string, value: string) {
        if (name === key) throw new Error("QuotaExceededError");
        return original.call(this, name, value);
      };
    }, STORE);
    const api = await mockApi(page, { draft: { completed: false }, workspaces: { list: [] } });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/can't securely record your setup attempt/)).toBeVisible();
    expect(api.complete).toBe(0);
  });

  test("another account's attempt does not block this principal", async ({ page }) => {
    await seedPrincipal(page, "user-b");
    await page.addInitScript((key: string) => {
      if (!window.localStorage.getItem(key)) {
        window.localStorage.setItem(key, JSON.stringify({
          "user-a": { id: "attempt-a", userId: "user-a", payload: { name: "Old" }, beforeWorkspaceIds: [], createdAt: "2026-12-24T00:00:00.000Z" },
        }));
      }
    }, STORE);
    const api = await mockApi(page, {
      draft: { completed: false },
      workspaces: { list: [] },
      complete: () => ({ status: 200, body: { workspace: workspace("org-b") } }),
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.complete).toBe(1);
  });

  test("a definitive refusal clears the attempt so a corrected retry is legitimate", async ({ page }) => {
    await seedPrincipal(page, "user-a");
    const api = await mockApi(page, {
      draft: { completed: false },
      workspaces: { list: [] },
      complete: (attempt) =>
        attempt === 1
          ? { status: 422, body: { detail: "Enter your company name" } }
          : { status: 200, body: { workspace: workspace("org-new") } },
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page.getByText(/refused/)).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding/);
    expect(await page.evaluate((key) => localStorage.getItem(key), STORE)).toBe("{}");

    await page.getByRole("button", { name: /Create company/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.complete).toBe(2);
  });

  test("another account's unresolved attempt is never resolved with this principal's session", async ({ page }) => {
    await seedPrincipal(page, "user-b");
    await page.addInitScript((key: string) => {
      if (!window.localStorage.getItem(key)) {
        window.localStorage.setItem(key, JSON.stringify({
          "user-a": { id: "attempt-a", userId: "user-a", payload: { name: "Old" }, beforeWorkspaceIds: [], createdAt: "2026-12-24T00:00:00.000Z" },
        }));
      }
    }, STORE);
    await mockApi(page, {
      draft: { completed: false },
      workspaces: { list: [] },
      complete: () => ({ status: 200, body: { workspace: workspace("org-b") } }),
    });
    await gotoReview(page);
    await doubleClickCreate(page);
    await expect(page).toHaveURL(/\/dashboard/);
    // user-a's record survives untouched: it was never read or cleared here.
    const stored = JSON.parse(
      (await page.evaluate((key) => localStorage.getItem(key), STORE)) ?? "{}",
    ) as Record<string, { id: string }>;
    expect(stored["user-a"]?.id).toBe("attempt-a");
  });
});
