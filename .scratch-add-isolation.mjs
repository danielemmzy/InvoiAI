import fs from "node:fs";

const p = "/tmp/freepi2-batch-v/frontend/tests/e2e/po-hub-freshness.spec.ts";
const s = fs.readFileSync(p, "utf8");
if (s.includes("a delayed second page of workspace A can never land in workspace B")) {
  console.log("already present");
  process.exit(0);
}
const extra = `
/**
 * Kevin's Batch U finding: the earlier isolation test used three purchase orders, so the Hub never
 * issued a second page and the "delayed response" it released did not exist. This test makes the
 * Hub paginate for real (250 POs = two 200-row pages), holds workspace A's second page open, switches
 * to workspace B while it is in flight, and then releases it.
 */
test("a delayed second page of workspace A can never land in workspace B", async ({ page }) => {
  const rowsA = Array.from({ length: 250 }, (_, index) =>
    po(\`a\${index}\`, { po_number: \`PO-A-\${String(index).padStart(3, "0")}\`, amount: 10 }),
  );
  const rowsB = [po("b-only", { po_number: "PO-B-ONLY", amount: 42 })];

  let releaseSecondPageA: () => void = () => {};
  const secondPageHeld = new Promise<void>((resolve) => {
    releaseSecondPageA = resolve;
  });
  const pagesRequested: { org: string; offset: number }[] = [];

  await signIn(page, workspaceA);
  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const org = request.headers()["x-org-id"] ?? "unknown";

    if (path.endsWith("/workspaces")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { id: workspaceA, name: "Workspace A", type: "business", role: "owner" },
          { id: workspaceB, name: "Workspace B", type: "business", role: "owner" },
        ]),
      });
      return;
    }
    if (path.endsWith("/ap/action-access")) {
      // Permissions are workspace-specific: B is read-only, and that must hold after the switch.
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          permissions:
            org === workspaceB
              ? ["vendors:view", "finance:view"]
              : ["vendors:view", "vendors:manage", "finance:view", "finance:manage"],
        }),
      });
      return;
    }
    if (path.endsWith("/purchase-orders")) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 25), 200);
      const offset = Number(url.searchParams.get("offset") || 0);
      pagesRequested.push({ org, offset });
      if (org === workspaceA && offset > 0) {
        // Hold A's second page until the test releases it, after the workspace has switched.
        await secondPageHeld;
      }
      const rows = org === workspaceB ? rowsB : rowsA;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: rows.slice(offset, offset + limit), total: rows.length, limit, offset }),
      });
      return;
    }
    if (path.includes("receipts")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  // 1-3. A's first page completes; its second page is held.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("PO-A-000", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => pagesRequested.some((entry) => entry.org === workspaceA && entry.offset === 200)).toBe(true);

  // 4-5. Switch to B with A's second page still in flight.
  await page.getByRole("button", { name: /Workspace A|Local test workspace/ }).click();
  await page.getByRole("button", { name: /Workspace B/ }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });

  // 7. Release the delayed A response after the switch.
  releaseSecondPageA();

  // 6. B's authoritative records and totals, and none of A's.
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("PO-B-ONLY").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("£42.00").first()).toBeVisible();
  // A's committed total for 250 x £10 would be £2,500: nothing of the kind may appear.
  await expect(page.getByText("£2,500.00")).toHaveCount(0);
  await expect(page.getByText("PO-A-000", { exact: true })).toHaveCount(0);

  // 8. No A permission state carries into B: the manage controls are fail-closed for B.
  await expect(page.getByRole("link", { name: /Record Goods Receipt/i })).toHaveCount(0);

  // 10. Switch back safely: A's own records return, and B's do not.
  await page.getByRole("button", { name: /Workspace B|Workspace A|Local test workspace/ }).first().click();
  await page.getByRole("button", { name: /Workspace A/ }).first().click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await page.goto("/dashboard/purchase-orders", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("PO-A-000", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("PO-B-ONLY")).toHaveCount(0);
});
`;
fs.writeFileSync(p, s + extra);
console.log("appended");
