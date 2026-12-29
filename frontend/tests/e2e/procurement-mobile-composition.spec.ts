import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Batch 1 procurement — approved mobile composition (390 x 844).
 *
 * Fixture lane: the BFF answers are the labelled fixtures from
 * `visual-evidence/freepi2/batch1-procurement/fixtures.mjs`, the same ones the
 * ten-board capture uses. Structural contracts only:
 *
 *   - every board mounts the corrected canonical mobile shell (header, crumb
 *     band, bottom navigation) and the shell's own fixed action bar;
 *   - a detail board (PR-03 / PR-07D / PR-10) renders its record cards in a
 *     single measured column; the register pair (PR-01 / PR-06 / PR-08) stays
 *     2-up;
 *   - the form boards present 46px controls on an 82px row pitch, one column;
 *   - nothing overflows horizontally at 390 or 320, and no element is clipped.
 */

const MOBILE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 720 };

const BOARDS = [
  { code: "PR-02", route: "/dashboard/vendors/new", action: "Create supplier" },
  { code: "PR-03", route: "/dashboard/vendors/ven-101", action: "Edit supplier" },
  { code: "PR-04", route: "/dashboard/vendors/ven-101/edit", action: "Save changes" },
  { code: "PR-07", route: "/dashboard/purchase-orders/new", action: "Save purchase order" },
  // The detail board's second mobile control reaches its receipt evidence board
  // (the desktop action bar is hidden at 390px), so the audit record stays reachable.
  { code: "PR-07D", route: "/dashboard/purchase-orders/po-100", action: "Record goods receipt · HOLD", secondary: "Receipts" },
  { code: "PR-09", route: "/dashboard/purchase-orders/po-100/receipts/new", action: "Record receipt · HOLD" },
  // The evidence board's second control opens its audit record at 390px.
  { code: "PR-10", route: "/dashboard/purchase-orders/po-100?evidence=grn-01", action: "Open linked invoice", secondary: "Audit" },
];

async function signIn(page: Page) {
  await page.context().addCookies([{ name: "invoiai_bff_session", value: "fixture-lane", url: "http://127.0.0.1:3100" }]);
  await page.addInitScript((ws) => {
    if (localStorage.getItem("invoiai-store")) return;
    localStorage.setItem("active_workspace_id", ws);
    localStorage.setItem(
      "invoiai-store",
      JSON.stringify({
        state: {
          user: { id: "user-1", email: "owner@cedarline.example" },
          isAuthenticated: true,
          activeWorkspace: { id: ws, name: "Cedarline Consulting", type: "business" },
        },
        version: 3,
      }),
    );
  }, "ws-cedarline");
}

async function mockApi(page: Page) {
  const fixturesPath = path.resolve(process.cwd(), "../visual-evidence/freepi2/batch1-procurement/fixtures.mjs");
  const fixtures = (await import(pathToFileURL(fixturesPath).href)) as {
    bffResolver: (seen: string[]) => (pathname: string, url: URL) => Promise<{ status: number; body: unknown }>;
  };
  const seen: string[] = [];
  const resolveBff = fixtures.bffResolver(seen);
  await page.route("**/api/bff/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname.replace(/^\/api\/bff/, "");
    const answer = await resolveBff(pathname, url);
    await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
}

async function open(page: Page, route: string) {
  await page.goto(route, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => {
      const h = document.querySelector("h1");
      return Boolean(h && h.textContent && h.textContent.trim().length > 2);
    },
    { timeout: 25_000 },
  );
}

for (const board of BOARDS) {
  test(`${board.code} mobile composition mounts the shell action bar`, async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await signIn(page);
    await mockApi(page);
    await open(page, board.route);

    // The corrected canonical mobile chrome, not the desktop shell.
    await expect(page.locator(".v3m-header").first()).toBeVisible();
    await expect(page.locator(".v3m-crumbbar").first()).toBeVisible();
    await expect(page.locator(".v3m-bottomnav").first()).toBeVisible();
    // One shell, no second chrome: the shell's own search boundary can paint its
    // fallback for a frame, so the count is settled rather than read mid-hydration.
    await expect(page.locator(".v3m-header")).toHaveCount(1);
    await expect(page.locator(".v3m-crumbbar")).toHaveCount(1);
    await expect(page.locator(".v3m-bottomnav")).toHaveCount(1);

    // The page's primary action is the shell's fixed action bar (primary + More).
    const bar = page.locator(".v3m-actionwrap");
    await expect(bar).toBeVisible();
    await expect(bar.locator(".v3m-action-primary")).toHaveText(board.action);
    await expect(bar.locator(".v3m-action-secondary")).toHaveText(board.secondary ?? "More");

    // The desktop sticky bar is not part of the mobile composition.
    await expect(page.locator(".sp-action-bar")).toBeHidden();

    // The heading action belongs to the desktop heading row only.
    await expect(page.locator(".sp-board .v3-page-actions")).toBeHidden();

    // No horizontal overflow, and nothing clipped inside the board.
    const health = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const clipped = Array.from(document.querySelectorAll(".sp-board *")).filter(
        (el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === "visible",
      ).length;
      return { overflow, clipped };
    });
    expect(health.overflow, `${board.code} overflows horizontally at 390`).toBeLessThanOrEqual(1);
    expect(health.clipped, `${board.code} has clipped elements at 390`).toBe(0);
  });

  test(`${board.code} stays inside 320px without clipping`, async ({ page }) => {
    await page.setViewportSize(NARROW);
    await signIn(page);
    await mockApi(page);
    await open(page, board.route);

    const health = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const clipped = Array.from(document.querySelectorAll(".sp-board *")).filter(
        (el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === "visible",
      ).length;
      return { overflow, clipped };
    });
    expect(health.overflow, `${board.code} overflows horizontally at 320`).toBeLessThanOrEqual(1);
    expect(health.clipped, `${board.code} has clipped elements at 320`).toBe(0);
  });
}

test("a detail board's record cards are a single measured column", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await signIn(page);
  await mockApi(page);
  await open(page, "/dashboard/vendors/ven-101");
  // The board paints its shell before the profile read resolves, so the record band
  // this measurement is about is waited for rather than assumed present.
  await page.waitForFunction(() => {
    const card = document.querySelector(".sp-card-grid > *") as HTMLElement | null;
    return Boolean(card && card.getBoundingClientRect().width > 0);
  }, { timeout: 25_000 });

  const cards = await page.evaluate(() => {
    const grid = document.querySelector(".sp-card-grid") as HTMLElement | null;
    if (!grid) return null;
    const rects = Array.from(grid.children).map((c) => {
      const r = (c as HTMLElement).getBoundingClientRect();
      return { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height) };
    });
    return { cols: getComputedStyle(grid).gridTemplateColumns, rects };
  });
  expect(cards).not.toBeNull();
  // One column (no second x offset), 358 wide inside the 16px gutters.
  expect(new Set(cards!.rects.map((r) => r.x)).size).toBe(1);
  expect(cards!.rects[0].w).toBe(358);
  // One column of full-width record cards (the approved band is the canonical
  // summary card; its height follows the panel's 8px inset and 48px tile).
  expect(cards!.rects[0].h).toBeGreaterThanOrEqual(96);
});

test("a register pair stays 2-up at 390", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await signIn(page);
  await mockApi(page);
  await open(page, "/dashboard/vendors");

  const xs = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".sp-card-grid > *")).map((c) => Math.round((c as HTMLElement).getBoundingClientRect().x)),
  );
  expect(xs.length).toBeGreaterThan(1);
  expect(new Set(xs).size).toBe(2);
});

test("form boards present one column of 46px controls", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await signIn(page);
  await mockApi(page);
  await open(page, "/dashboard/vendors/new");
  await page.waitForFunction(() => {
    const field = document.querySelector(".sp-form-grid .v3-field") as HTMLElement | null;
    return Boolean(field && field.getBoundingClientRect().width > 0);
  }, { timeout: 25_000 });

  const fields = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".sp-form-grid .v3-field")).slice(0, 4).map((f) => {
      const input = f.querySelector("input, select, textarea") as HTMLElement | null;
      const r = f.getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        control: input ? Math.round(input.getBoundingClientRect().height) : null,
      };
    }),
  );
  // Single column: every field shares the same x and width.
  expect(new Set(fields.map((f) => f.x)).size).toBe(1);
  expect(fields[0].w).toBe(358);
  // 46px control (the legacy `.dash-body input` 42px reset must not win).
  expect(fields[0].control).toBe(46);
  // 82px row pitch: field n+1 sits 82px under field n.
  expect(fields[1].y - fields[0].y).toBe(82);
});

test("the receipt editor keeps the board form grid at 390", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await signIn(page);
  await mockApi(page);
  await open(page, "/dashboard/purchase-orders/po-100/receipts/new");

  await expect(page.locator(".sp-form-grid .v3-field").first()).toBeVisible({ timeout: 20_000 });
  const first = await page.evaluate(() => {
    const f = document.querySelector(".sp-form-grid .v3-field") as HTMLElement | null;
    if (!f) return null;
    const c = f.querySelector("input, select, textarea, .v3-input") as HTMLElement | null;
    const r = f.getBoundingClientRect();
    return { y: Math.round(r.y), w: Math.round(r.width), control: c ? Math.round(c.getBoundingClientRect().height) : null };
  });
  expect(first).not.toBeNull();
  expect(first!.w).toBe(358);
  // The read-only identity field is a 46px control box, not a 40px one.
  expect(first!.control).toBe(46);
});

test("the register's accepted-units total is never a cross-unit sum", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await signIn(page);
  await mockApi(page);
  await open(page, "/dashboard/purchase-orders?view=receipts");

  const figure = await page.locator(".sp-card-grid .v3-summary-card-figure").nth(1).textContent();
  expect(figure ?? "").toMatch(/units \(not cross-item total\)|—/);
});
