import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_SHELL_RAIL, railForPath } from "./shellRail.ts";

test("each approved frame family keeps its measured rail width", () => {
  assert.equal(railForPath("/dashboard/work-queue"), 256);
  assert.equal(railForPath("/dashboard/ap/payments"), 256);
  assert.equal(railForPath("/integrations"), 256);
  assert.equal(railForPath("/dashboard/ap/aging"), 256);
  assert.equal(railForPath("/dashboard/settings/ap-rules"), 256);
  assert.equal(railForPath("/dashboard/settings/intake"), 256);
  assert.equal(railForPath("/dashboard/billing"), 240);
  assert.equal(railForPath("/dashboard/insights"), 240);
  assert.equal(railForPath("/dashboard/settings"), 240);
  assert.equal(railForPath("/dashboard/settings/accounting"), 240);
  assert.equal(railForPath("/dashboard/settings/organization"), 240);
  assert.equal(railForPath("/dashboard/settings/organization-access"), 288);
});

test("the longest matching route wins over its parent", () => {
  // A 240px parent must not steal the 288px Team frame, in either direction.
  assert.equal(railForPath("/dashboard/settings/organization-access/invite"), 288);
  assert.equal(railForPath("/dashboard/settings/organization/advanced"), 240);
  assert.equal(railForPath("/dashboard/settings/accounting/chart"), 240);
});

test("unlisted and missing paths fall back to the documented default", () => {
  assert.equal(railForPath("/dashboard/vendors/v-1"), DEFAULT_SHELL_RAIL);
  assert.equal(railForPath("/dashboard/personal"), DEFAULT_SHELL_RAIL);
  assert.equal(railForPath(""), DEFAULT_SHELL_RAIL);
  assert.equal(railForPath(null), DEFAULT_SHELL_RAIL);
  // A prefix that is not a path segment boundary must not match.
  assert.equal(railForPath("/dashboard/billing-history"), DEFAULT_SHELL_RAIL);
});
