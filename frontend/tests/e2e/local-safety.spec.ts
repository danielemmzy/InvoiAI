import { expect, test } from "@playwright/test";

test("B02: unauthenticated protected navigation returns to login", async ({ page }) => {
  await page.goto("/dashboard/work-queue", { waitUntil: "domcontentloaded" });

  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("B02: invalid login input is rejected before an API request", async ({ page }) => {
  let bffRequests = 0;
  await page.route("**/api/bff/**", async (route) => {
    bffRequests += 1;
    await route.fulfill({ status: 501, body: "Local acceptance fixture only" });
  });

  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByRole("textbox", { name: "Email address" }).fill("not-an-email");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: /sign in/i }).click();

  const emailIsInvalid = await page.locator("#login-email").evaluate((input) => (input as HTMLInputElement).validity.typeMismatch);
  expect(emailIsInvalid).toBe(true);
  expect(bffRequests).toBe(0);
});

test("B20: login controls are reachable by keyboard", async ({ page }) => {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.keyboard.press("Tab");

  await expect(page.locator(":focus")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email address" })).toBeAttached();
  await expect(page.getByLabel("Password", { exact: true })).toBeAttached();
});
