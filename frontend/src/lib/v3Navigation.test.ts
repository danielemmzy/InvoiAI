import { test } from "node:test";
import assert from "node:assert/strict";

import {
  NAV_GROUPS,
  MOBILE_NAV_MORE,
  navGroupsFor,
  mobileNavFor,
  activeHref,
  isActive,
} from "../components/stitch/nav.ts";

const itemHrefs = (groups: typeof NAV_GROUPS) => groups.flatMap((g) => g.items.map((i) => i.href));

test("V3 desktop navigation is grouped in the approved order", () => {
  const headings = navGroupsFor("business").map((g) => g.heading);
  assert.deepEqual(headings, [
    "Overview",
    "Accounts Payable",
    "Procurement",
    "Reconciliation",
    "Reports",
    "Settings",
  ]);
});

test("V3 navigation has no duplicate invoice/exception/approval global destinations", () => {
  const hrefs = itemHrefs(NAV_GROUPS);
  assert.equal(hrefs.includes("/dashboard/ap"), false, "Invoices register stays a deep link, not nav");
  assert.equal(hrefs.includes("/dashboard/ap/exceptions"), false, "Exceptions stays a deep link, not nav");
  assert.equal(hrefs.includes("/dashboard/approvals"), false, "Approvals stays a deep link, not nav");
});

test("V3 Accounts Payable group owns Work Queue, Documents and Payments", () => {
  const ap = NAV_GROUPS.find((g) => g.heading === "Accounts Payable");
  assert.ok(ap, "Accounts Payable group exists");
  assert.deepEqual(
    ap.items.map((i) => i.href),
    ["/dashboard/work-queue", "/dashboard/history", "/dashboard/ap/payments"],
  );
});

test("V3 Procurement group owns Suppliers, Purchase Orders and Goods Receipts", () => {
  const procurement = NAV_GROUPS.find((g) => g.heading === "Procurement");
  assert.ok(procurement, "Procurement group exists");
  assert.deepEqual(
    procurement.items.map((i) => i.href),
    ["/dashboard/vendors", "/dashboard/purchase-orders", "/dashboard/purchase-orders?view=receipts"],
  );
});

test("Mobile navigation is five stable destinations in the approved order", () => {
  const labels = mobileNavFor("business").map((i) => i.label);
  assert.deepEqual(labels, ["Home", "AP", "Procure", "Recon", "More"]);
});

test("Mobile More entry is a non-navigating action", () => {
  assert.equal(MOBILE_NAV_MORE.href, "", "More carries no route");
  assert.equal(typeof MOBILE_NAV_MORE.icon, "string");
});

test("Personal workspaces keep their own destination set", () => {
  const personal = navGroupsFor("personal");
  assert.equal(personal[0].heading, "Overview");
  assert.ok(itemHrefs(personal).includes("/dashboard/personal"));
});

test("Active-route resolution keeps longest-prefix behaviour (regression)", () => {
  assert.equal(activeHref(NAV_GROUPS, "/dashboard/vendors/abc"), "/dashboard/vendors");
  assert.equal(
    activeHref(NAV_GROUPS, "/dashboard/ap/exceptions"),
    "/dashboard/work-queue",
    "legacy exceptions deep link highlights its owning Work Queue destination",
  );
  assert.equal(activeHref(NAV_GROUPS, "/dashboard/settings/organization-access"), "/dashboard/settings/organization-access");
});

test("Active-route resolution distinguishes query-scoped destinations", () => {
  assert.equal(
    activeHref(NAV_GROUPS, "/dashboard/purchase-orders", "view=receipts"),
    "/dashboard/purchase-orders?view=receipts",
  );
  assert.equal(activeHref(NAV_GROUPS, "/dashboard/purchase-orders"), "/dashboard/purchase-orders");
  assert.equal(
    activeHref(NAV_GROUPS, "/dashboard/work-queue", "tab=exceptions"),
    "/dashboard/work-queue",
    "Work Queue tabs highlight the single Work Queue destination",
  );
});

test("isActive keeps matching plain destinations (regression)", () => {
  assert.equal(isActive("/dashboard", "/dashboard"), true);
  assert.equal(isActive("/dashboard/vendors", "/dashboard/vendors/x"), true);
});

test("V3 Reconciliation group points at the canonical FreePi 2 SRI routes", () => {
  const reconciliation = NAV_GROUPS.find((g) => g.heading === "Reconciliation");
  assert.ok(reconciliation, "Reconciliation group exists");
  assert.deepEqual(
    reconciliation.items.map((i) => i.href),
    [
      "/dashboard/ap/reconciliation",
      "/dashboard/ap/reconciliation/cases",
      "/dashboard/ap/reconciliation/statements",
      "/dashboard/ap/reconciliation/close",
    ],
  );
});

test("the Reconciliation group is active from its own routes and from a case detail", () => {
  const groups = navGroupsFor("business");
  assert.equal(activeHref(groups, "/dashboard/ap/reconciliation"), "/dashboard/ap/reconciliation");
  assert.equal(
    activeHref(groups, "/dashboard/ap/reconciliation/cases/abc-123"),
    "/dashboard/ap/reconciliation/cases",
  );
});
