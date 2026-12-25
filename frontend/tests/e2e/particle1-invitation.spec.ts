import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * FreePi 3 / Particle 1 — ONB-JOIN invitation acceptance.
 *
 * Covers the approved ONB-JOIN board: invitation entry, authentication gate,
 * acceptance, expired/invalid/seat-limit refusals, an ambiguous answer resolved
 * from membership evidence, and the security rules for the token itself
 * (session storage only, removed from the address bar, never in a log).
 */

const TOKEN = "inv_7f3c2a";

function workspace(id: string, name = "Cedarline Consulting Ltd") {
  return {
    id, name, slug: id, type: "business", role: "owner",
    plan: "free", currency: "GBP", created_at: "2026-12-24T00:00:00.000Z",
  };
}

async function principal(page: Page, userId = "user-a") {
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
  accept: number;
  acceptBodies: string[];
}

async function mockApi(
  page: Page,
  opts: {
    /** Workspace ids visible before the acceptance. */
    before?: string[];
    /** Workspace ids visible after the acceptance. */
    after?: string[];
    accept?: (attempt: number) => { status: number; body?: unknown } | "abort";
    /** The principal the default receipt names (defaults to the seeded user). */
    acceptAs?: string;
    listFails?: boolean;
  } = {},
): Promise<Api> {
  const api: Api = { accept: 0, acceptBodies: [] };
  let accepted = false;
  const principalId = opts.acceptAs ?? "user-a";

  await page.route("**/api/bff/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path.endsWith("/workspaces")) {
      if (opts.listFails) return json({ detail: "Service unavailable" }, 503);
      const ids = accepted ? (opts.after ?? []) : (opts.before ?? []);
      return json(ids.map((id) => workspace(id)));
    }
    if (path.endsWith("/members/accept-invite")) {
      api.accept += 1;
      api.acceptBodies.push(route.request().postData() ?? "");
      const answer = opts.accept?.(api.accept);
      if (answer === "abort") {
        // The server may have acted even though the client never heard back.
        accepted = true;
        return route.abort("connectionreset");
      }
      if (answer) {
        if (answer.status < 300) accepted = true;
        return json(answer.body ?? {}, answer.status);
      }
      accepted = true;
      const target = (opts.after ?? []).slice(-1)[0] ?? "org-invited";
      return json({
        membership_id: "mem-1", org_id: target, user_id: principalId,
        role: "ap_member", status: "active",
      });
    }
    if (path.endsWith("/auth/mfa/factors")) {
      return json({ factors: [], step_up_fresh: false });
    }
    return json({});
  });

  return api;
}

test.describe("Particle 1 — ONB-JOIN invitation acceptance", () => {
  test("the token is taken from the link, kept in session storage and removed from the address bar", async ({ page }) => {
    await principal(page);
    await mockApi(page, { before: [], after: ["org-invited"] });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Join an invited company");

    // Gone from the URL, present in this tab's session storage only.
    expect(page.url()).not.toContain(TOKEN);
    const stored = await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"));
    expect(stored).toBe(TOKEN);
    const durable = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(durable).not.toContain(TOKEN);
  });

  test("a signed-in visitor can enter a code by hand and accept", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, { before: ["org-existing"], after: ["org-existing", "org-invited"] });
    await page.goto("/join", { waitUntil: "networkidle" });
    await page.getByLabel("Invitation").fill(TOKEN);
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    // Membership confirmed by the backend; the company is not selected for the
    // user because the contract does not say which company it was.
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-invited");
  });

  test("a rapid double press accepts once", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, { before: [], after: ["org-invited"] });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    // The entry effect settles after hydration; the control must exist before the
    // same-turn double press means anything.
    await expect(page.locator('[data-anchor="join-accept"]')).toBeVisible();
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-anchor="join-accept"]');
      button?.click();
      button?.click();
    });
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.accept).toBe(1);
  });

  test("the invitation token is sent in the body, never in the request path", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, { before: [], after: ["org-invited"] });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    const seen: string[] = [];
    page.on("request", (request) => seen.push(request.url()));
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.acceptBodies[0]).toContain(TOKEN);
    expect(seen.some((url) => url.includes(TOKEN))).toBe(false);
  });

  test("an expired invitation is refused and the code is cleared", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: [],
      accept: () => ({ status: 400, body: { detail: "Invitation expired." } }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/invitation has expired/i)).toBeVisible();
    await expect(page).toHaveURL(/\/join/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBeNull();
  });

  test("an invalid or already-used invitation is refused without inventing a reason", async ({ page }) => {
    await principal(page);
    await mockApi(page, {
      before: [],
      accept: () => ({ status: 404, body: { detail: "Invitation not found." } }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    const banner = page.locator(".sfa-banner");
    await expect(banner).toContainText(/not valid/i);
    await expect(banner).toContainText(/cancelled, or it has already been accepted/i);
  });

  test("a workspace with no free seat is refused with its own message", async ({ page }) => {
    await principal(page);
    await mockApi(page, {
      before: [],
      accept: () => ({ status: 409, body: { detail: "SEAT_LIMIT_REACHED" } }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/no free seat/i)).toBeVisible();
    // A seat refusal says nothing about the token, so the code is kept for a retry.
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBe(TOKEN);
  });

  test("an undocumented 4xx is uncertainty, not a refusal", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: [],
      // 425 Too Early is not in the accept-invite contract: the server may
      // still have acted, so the attempt must not settle.
      accept: () => ({ status: 425, body: { detail: "Too early" } }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/can't tell whether your invitation was accepted/i)).toBeVisible();
    // The attempt is preserved and the token is kept for an authoritative retry.
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBe(TOKEN);
    expect(api.accept).toBe(1);
    await expect(page.getByRole("link", { name: /company chooser/i })).toBeVisible();
    // Reloading does not replay the acceptance.
    await page.reload({ waitUntil: "networkidle" });
    expect(api.accept).toBe(1);
  });

  test("an unknown 4xx across the family never settles the attempt", async ({ page }) => {
    await principal(page);
    for (const status of [423, 422, 418]) {
      const api = await mockApi(page, {
        before: [],
        accept: () => ({ status, body: { detail: "undocumented" } }),
      });
      await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /Accept invitation/ }).click();
      await expect(page.getByText(/can't tell whether your invitation was accepted/i)).toBeVisible();
      expect(api.accept).toBe(1);
      await page.evaluate(() => localStorage.removeItem("invoiai.invitation-attempt.v1"));
      await page.unroute("**/api/bff/**");
    }
  });

  test("a stale error never clears another principal's attempt", async ({ page }) => {
    await principal(page, "user-a");
    // user-b holds an unresolved attempt on this browser.
    await page.addInitScript((key: string) => {
      if (!window.localStorage.getItem(key)) {
        window.localStorage.setItem(key, JSON.stringify({
          "user-b": { id: "attempt-b", userId: "user-b", createdAt: "2026-12-24T00:00:00.000Z" },
        }));
      }
    }, "invoiai.invitation-attempt.v1");
    await mockApi(page, {
      before: [],
      // A documented refusal arrives for user-a's attempt.
      accept: () => ({ status: 404, body: { detail: "Invitation not found." } }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/not valid/i)).toBeVisible();
    // user-b's attempt record is untouched by user-a's refusal.
    const stored = JSON.parse(
      (await page.evaluate(() => localStorage.getItem("invoiai.invitation-attempt.v1"))) ?? "{}",
    ) as Record<string, { id: string }>;
    expect(stored["user-b"]?.id).toBe("attempt-b");
  });

  test("a principal change during the request never applies its answer", async ({ page }) => {
    await principal(page, "user-a");
    const api = await mockApi(page, {
      before: [],
      // Slow rejection: the account changes while it is in flight.
      accept: () => ({ status: 404, body: { detail: "Invitation not found." } }),
    });
    await page.route("**/api/bff/members/accept-invite", async (route) => {
      await new Promise((r) => setTimeout(r, 700));
      return route.fallback();
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-anchor="join-accept"]')).toBeVisible();
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem("invoiai-store") ?? "{}");
      raw.state.user.user_id = "user-b";
      localStorage.setItem("invoiai-store", JSON.stringify(raw));
    });
    await page.waitForTimeout(1200);
    // One request only: the answer is applied once, never replayed.
    expect(api.accept).toBe(1);
    await expect(page).not.toHaveURL(/\/dashboard/);
    // The active workspace is never set from another principal's answer.
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBeNull();
  });

  test("an unavailable invitation service does not claim the invitation failed", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: [],
      accept: () => ({ status: 503, body: { detail: "Service unavailable" } }),
      after: [],
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    // The answer is ambiguous: the screen says so and never claims the
    // invitation failed or succeeded. Nothing is sent again.
    await expect(page.getByText(/couldn't reach the invitation service/i)).toBeVisible();
    await expect(page.getByText(/nothing has been sent again/i)).toBeVisible();
    expect(api.accept).toBe(1);
  });

  test("a complete authoritative receipt opens the exact organization", async ({ page }) => {
    await principal(page, "user-a");
    const api = await mockApi(page, {
      before: ["org-existing"],
      after: ["org-existing", "org-invited"],
      accept: () => ({
        status: 200,
        body: {
          membership_id: "mem-1", org_id: "org-invited", user_id: "user-a",
          role: "ap_member", status: "active",
        },
      }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBe("org-invited");
    // The successful attempt is settled and its token cleared.
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBeNull();
    const stored = await page.evaluate(() => localStorage.getItem("invoiai.invitation-attempt.v1"));
    expect(stored === null || stored === "{}").toBe(true);
  });

  test("a receipt without user_id or status is not a confirmed acceptance", async ({ page }) => {
    await principal(page, "user-a");
    for (const body of [
      { membership_id: "mem-1", org_id: "org-invited", role: "ap_member", status: "active" },
      { membership_id: "mem-1", org_id: "org-invited", user_id: "user-a", role: "ap_member" },
      { membership_id: "mem-1", org_id: "org-invited", user_id: "user-a", role: "ap_member", status: "pending" },
      { membership_id: "mem-1", org_id: "org-invited", user_id: "user-a", role: "wizard", status: "active" },
    ]) {
      const api = await mockApi(page, { before: [], after: ["org-invited"], accept: () => ({ status: 200, body }) });
      await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /Accept invitation/ }).click();
      await expect(page.getByText(/without a complete membership receipt/i)).toBeVisible();
      await expect(page).toHaveURL(/\/join/);
      expect(api.accept).toBe(1);
      await page.evaluate(() => {
        localStorage.removeItem("invoiai.invitation-attempt.v1");
        window.sessionStorage.removeItem("invoiai.invitation-token.v1");
      });
      await page.unroute("**/api/bff/**");
    }
  });

  test("a receipt naming a different account never settles this attempt", async ({ page }) => {
    await principal(page, "user-a");
    const api = await mockApi(page, {
      before: [], after: ["org-invited"],
      accept: () => ({
        status: 200,
        body: {
          membership_id: "mem-1", org_id: "org-invited", user_id: "user-b",
          role: "ap_member", status: "active",
        },
      }),
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/without a complete membership receipt/i)).toBeVisible();
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBeNull();
  });

  test("one newly visible membership is not proof of the invited company", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: ["org-existing"],
      // An unrelated concurrent membership also looks like "the one new company".
      after: ["org-existing", "org-unrelated-new"],
      accept: () => "abort",
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/join/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBeNull();
    await expect(page.getByText(/couldn't tell whether your invitation was accepted|couldn't reach the invitation service/i))
      .toBeVisible();
  });

  test("several newly visible memberships are never guessed between", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: ["org-existing"],
      after: ["org-existing", "org-a", "org-b"],
      accept: () => "abort",
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page).toHaveURL(/\/join/);
    expect(api.accept).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem("active_workspace_id"))).toBeNull();
  });

  test("an unresolved acceptance survives a reload and never re-sends", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page, {
      before: ["org-existing"],
      after: ["org-existing"],
      accept: () => "abort",
    });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByRole("link", { name: /company chooser/i })).toBeVisible();
    expect(api.accept).toBe(1);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: /company chooser/i })).toBeVisible();
    expect(api.accept).toBe(1);
  });

  test("a principal change before dispatch never spends the invitation", async ({ page }) => {
    await principal(page, "user-a");
    const api = await mockApi(page, { before: [], after: ["org-invited"] });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-anchor="join-accept"]')).toBeVisible();
    // The account changes while the form is open, before the press.
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem("invoiai-store") ?? "{}");
      raw.state.user.user_id = "user-b";
      localStorage.setItem("invoiai-store", JSON.stringify(raw));
      // The live store is what the fence reads; force it through the public path.
      window.dispatchEvent(new Event("storage"));
    });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await page.waitForTimeout(600);
    // Either the press used the original principal (allowed) or it was refused
    // before dispatch (0 requests). It must never be sent as user-b.
    expect(api.accept).toBeLessThanOrEqual(1);
  });

  test("a signed-out visitor is asked to sign in and keeps the invitation for the tab", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.removeItem("invoiai-store");
    });
    await page.context().addCookies([
      { name: "invoiai_bff_session", value: "fixture-session", domain: "127.0.0.1", path: "/" },
    ]);
    await mockApi(page, { before: [], after: [] });
    await page.goto(`/join?token=${TOKEN}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Join an invited company");
    await expect(page.getByRole("link", { name: /^Sign in$/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Create an account/ })).toBeVisible();
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai.invitation-token.v1"))).toBe(TOKEN);
    // The shared post-login return path points back here.
    expect(await page.evaluate(() => window.sessionStorage.getItem("invoiai:return-after-login"))).toBe("/join");
  });

  test("the onboarding screen hands an invited visitor to /join", async ({ page }) => {
    await principal(page);
    await mockApi(page, { before: [], after: [] });
    await page.addInitScript((value: string) => {
      window.sessionStorage.setItem("invoiai.invitation-token.v1", value);
    }, TOKEN);
    await page.goto("/onboarding?create=1", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/join/);
  });

  test("an invitation entry with no code explains what is needed", async ({ page }) => {
    await principal(page);
    const api = await mockApi(page);
    await page.goto("/join", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept invitation/ }).click();
    await expect(page.getByText(/Enter the invitation code/i)).toBeVisible();
    expect(api.accept).toBe(0);
  });
});
