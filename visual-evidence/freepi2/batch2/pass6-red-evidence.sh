#!/usr/bin/env bash
# Batch 2 pass 6 — RED evidence against the previous implementation (commit 449b2b1).
#
# Each check runs the previous code (extracted from git) against the exact defective
# inputs Kevin reported, and shows that the old implementation accepted them. The
# passing tests for the corrected implementation live in the unit suites:
#   frontend/src/lib/goodsReceipts.test.ts  (reconciliation authority)
#   frontend/src/lib/batchHandoff.test.ts   (hand-off persistence)
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=$(mktemp -d)
git show 449b2b1:frontend/src/lib/goodsReceipts.ts > "$OUT/old-goodsReceipts.ts"
git show 449b2b1:frontend/src/lib/batchHandoff.ts > "$OUT/old-batchHandoff.ts"

cat > "$OUT/red-receipt.test.ts" <<'EOF'
import assert from "node:assert/strict";
import { assessCreatedReceipt } from "./old-goodsReceipts.ts";

const ONE = [{ purchase_order_line_id: "l1", quantity_received: 4 }];
const old = (rec: unknown, lines: unknown) => assessCreatedReceipt(rec as never, lines as never).authoritative;

// 1. NaN stored quantity passed the ">= submitted" comparison
assert.equal(old({ id: "g", lines: [{ purchase_order_line_id: "l1", quantity_received: Number.NaN }] }, ONE), true, "old accepted NaN");
// 2. duplicated stored lines were summed into a pass
assert.equal(old({ id: "g", lines: [{ purchase_order_line_id: "l1", quantity_received: 2 }, { purchase_order_line_id: "l1", quantity_received: 2 }] }, ONE), true, "old accepted duplicates");
// 3. a NaN submitted quantity produced an empty expectation that any receipt satisfied
assert.equal(old({ id: "g", lines: [{ purchase_order_line_id: "zz", quantity_received: 99 }] }, [{ purchase_order_line_id: "l1", quantity_received: Number.NaN }]), true, "old accepted a NaN submission against a wrong line");
// 4. no receipt, workspace or submission identity was checked at all
assert.equal(old({ id: "g", lines: [{ purchase_order_line_id: "l1", quantity_received: 4 }] }, ONE), true, "old never checked identity");
// 5. an over-stored quantity was treated as covering the submission
assert.equal(old({ id: "g", lines: [{ purchase_order_line_id: "l1", quantity_received: 6 }] }, ONE), true, "old accepted 6 for 4");
console.log("RED receipt: the previous reconciliation authority accepted all 5 defective cases");
EOF

cat > "$OUT/red-handoff.mjs" <<'EOF'
const store = new Map();
globalThis.window = { sessionStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
} };
const mod = await import("./old-batchHandoff.ts");
mod.writePendingHandoffs("ws-1", ["doc-9"]);
mod.writePendingHandoffs("ws-1", ["doc-1"]);
if (mod.readPendingHandoffs("ws-1").includes("doc-9")) throw new Error("expected the previous behaviour");
console.log("RED hand-off: another batch's unresolved marker was silently discarded");
EOF

node --experimental-strip-types --test "$OUT/red-receipt.test.ts" 2>&1 | grep -E "^# (pass|fail)|RED receipt"
node --experimental-strip-types "$OUT/red-handoff.mjs" 2>&1 | grep -E "RED hand-off"
rm -rf "$OUT"
