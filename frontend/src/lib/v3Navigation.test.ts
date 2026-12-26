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

test("V3 Procurement group owns Suppliers, Purchase orders and Goods receipts", () => {
  const procurement = NAV_GROUPS.find((g) => g.heading === "Procurement");
  assert.ok(procurement, "Procurement group exists");
  assert.deepEqual(
    procurement.items.map((i) => i.href),
    ["/dashboard/vendors", "/dashboard/purchase-orders", "/dashboard/purchase-orders?view=receipts"],
  );
  assert.deepEqual(
    procurement.items.map((i) => i.label),
    ["Suppliers", "Purchase orders", "Goods receipts"],
    "the approved board labels are the display labels",
  );
});

test("V3 Settings group carries the six approved children in order", () => {
  const settings = NAV_GROUPS.find((g) => g.heading === "Settings");
  assert.ok(settings, "Settings group exists");
  assert.deepEqual(
    settings.items.map((i) => i.label),
    ["Company", "Team & access", "Accounting", "Integrations", "Billing", "My account"],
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

test("V3 Reconciliation group carries the five approved children", () => {
  const reconciliation = NAV_GROUPS.find((g) => g.heading === "Reconciliation");
  assert.ok(reconciliation, "Reconciliation group exists");
  assert.deepEqual(
    reconciliation.items.map((i) => i.label),
    ["Overview", "Advances", "Credits & refunds", "Delivery vs invoice", "Statements & close"],
  );
  assert.equal(
    reconciliation.items[0].href,
    "/dashboard/ap/reconciliation",
    "Overview is the reconciliation landing destination",
  );
  assert.equal(
    reconciliation.items[4].href,
    "/dashboard/ap/reconciliation/statements",
    "Statements & close keeps its live destination",
  );
});

test("the Reconciliation group is active from its own routes and from a case detail", () => {
  const groups = navGroupsFor("business");
  assert.equal(activeHref(groups, "/dashboard/ap/reconciliation"), "/dashboard/ap/reconciliation");
  assert.equal(
    activeHref(groups, "/dashboard/ap/reconciliation/cases/abc-123"),
    "/dashboard/ap/reconciliation",
    "a case detail belongs to the Reconciliation overview destination",
  );
  assert.equal(
    activeHref(groups, "/dashboard/ap/reconciliation/cases", "workflow=supplier_advances"),
    "/dashboard/ap/reconciliation/cases?workflow=supplier_advances",
    "the workflow query selects the approved child",
  );
});
