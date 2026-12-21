import assert from "node:assert/strict";
import test from "node:test";

import { accountCounts, filterAccounts, matchesAccountSearch } from "./chartOfAccounts.ts";

const accounts = [
  { account_code: "5120-00", account_name: "Industrial Supplies", account_type: "expense", account_subtype: "cogs_direct_materials", is_active: true, is_postable: true },
  { account_code: "6999-00", account_name: "Suspense — awaiting coding", account_type: "liability", account_subtype: null, is_active: true, is_postable: false },
  { account_code: "6100-00", account_name: "Software & Subscriptions", account_type: "expense", account_subtype: "operating_expense", is_active: false, is_postable: true },
];

test("inactive accounts are hidden until asked for", () => {
  assert.deepEqual(
    filterAccounts(accounts).map((account) => account.account_code),
    ["5120-00", "6999-00"],
  );
  assert.deepEqual(
    filterAccounts(accounts, { showInactive: true }).map((account) => account.account_code),
    ["5120-00", "6999-00", "6100-00"],
  );
});

test("search matches code, name, type and subtype regardless of case", () => {
  assert.equal(matchesAccountSearch(accounts[0], "5120"), true);
  assert.equal(matchesAccountSearch(accounts[0], "INDUSTRIAL"), true);
  assert.equal(matchesAccountSearch(accounts[0], "cogs_direct"), true);
  assert.equal(matchesAccountSearch(accounts[1], "liability"), true);
  assert.equal(matchesAccountSearch(accounts[1], "nope"), false);
  assert.equal(matchesAccountSearch(accounts[1], "   "), true, "blank search shows everything");
});

test("search and the inactive filter combine", () => {
  assert.deepEqual(
    filterAccounts(accounts, { search: "software", showInactive: false }).map((account) => account.account_code),
    [],
  );
  assert.deepEqual(
    filterAccounts(accounts, { search: "software", showInactive: true }).map((account) => account.account_code),
    ["6100-00"],
  );
});

test("counts read the same records the table renders", () => {
  assert.deepEqual(accountCounts(accounts), { active: 2, postable: 1, inactive: 1 });
  assert.deepEqual(accountCounts([]), { active: 0, postable: 0, inactive: 0 });
});

test("a header-only account is active but never postable", () => {
  const counts = accountCounts([accounts[1]]);
  assert.equal(counts.active, 1);
  assert.equal(counts.postable, 0, "AP coding must hold the line when no postable account exists");
});
