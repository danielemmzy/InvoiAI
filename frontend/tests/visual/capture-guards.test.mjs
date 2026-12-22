import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFrame } from "./capture-guards.mjs";

const good = {
  expectedHeading: "AP Overview",
  visibleHeadings: ["AP Overview"],
  bodyText: "AP Overview US$842,610.45 USD reporting currency",
  regionText: "AP Overview US$842,610.45 USD reporting currency " + "x".repeat(240),
  pageErrors: [],
  settled: true,
  overflow: 0,
  overflowingNodes: [],
  clippedNodes: [],
  missingFonts: [],
  expectedTexts: ["US$842,610.45", "USD"],
};

test("a clean frame passes every guard", () => {
  assert.deepEqual(evaluateFrame(good), []);
});

test("negative controls are rejected", () => {
  assert.match(evaluateFrame({ ...good, visibleHeadings: ["Approvals"] }).join(";"), /heading "AP Overview" not visible/);
  assert.match(evaluateFrame({ ...good, bodyText: good.bodyText.replace("US$842,610.45", "US$94,320.00") }).join(";"), /expected fixture value missing: US\$842,610\.45/);
  assert.match(evaluateFrame({ ...good, expectedTexts: ["USD"], forbiddenTexts: ["US$94,320.00"], bodyText: good.bodyText + " US$94,320.00" }).join(";"), /forbidden\/conflicting value present/);
  assert.match(evaluateFrame({ ...good, regionText: "shell only" }).join(";"), /blank or incomplete page content/);
  assert.match(evaluateFrame({ ...good, bodyText: good.bodyText + " This page could not be displayed" }).join(";"), /unexpected state/);
  assert.match(evaluateFrame({ ...good, pageErrors: ["TypeError: x is not a function"] }).join(";"), /page error/);
  assert.match(evaluateFrame({ ...good, settled: false }).join(";"), /not settled/);
  assert.match(evaluateFrame({ ...good, overflow: 12 }).join(";"), /overflows by 12px/);
  assert.match(evaluateFrame({ ...good, overflowingNodes: ["span.sk-amount"] }).join(";"), /overflowing nodes/);
  assert.match(evaluateFrame({ ...good, clippedNodes: ["dd.sk-amount"] }).join(";"), /clipped text/);
  assert.match(evaluateFrame({ ...good, missingFonts: ["Manrope"] }).join(";"), /required font unavailable/);
});
