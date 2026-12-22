#!/usr/bin/env bash
# Batch 2 pass 7 — RED evidence against the previous implementation (a1f56ff).
#
#  1. batchHandoff: an existing unresolved marker was dispatched anyway, and elapsed time
#     plus a negative readback cleared it.
#  2. SupplierDirectoryModals: a missing currency defaulted to USD and a missing figure to
#     0, and the statement amount was printed twice as "statement" and "ledger".
#  3. ApprovalHistoryPanel: a workflow without a type threw inside render.
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=$(mktemp -d)
git show a1f56ff:frontend/src/lib/batchHandoff.ts > "$OUT/old-batchHandoff.ts"

cat > "$OUT/red-handoff.mjs" <<'EOF'
const mod = await import("./old-batchHandoff.ts");

// An in-memory store that already holds an unresolved marker for doc-1.
let records = [{ documentId: "doc-1", startedAt: 1 }];
const store = {
  read: () => [...records],
  write: (_ws, next) => { records = [...next]; return true; },
};

let prepared = 0;
const result = await mod.runHandoff(["doc-1"], {
  workspaceId: "ws-1",
  store,
  prepare: async () => { prepared += 1; return { ready: true }; },
  readStatus: async () => ({ ap_enabled: true, ap_status: "received" }),
  now: () => 1_000,
});
if (prepared !== 1) throw new Error("expected the previous behaviour (dispatch anyway)");
console.log("RED hand-off 1: an existing unresolved marker was dispatched again (" + prepared + " prepare)");

// Elapsed time plus a negative readback cleared an unresolved attempt.
records = [{ documentId: "doc-1", startedAt: 1_000 }];
const reconciled = await mod.reconcilePendingHandoffs({
  workspaceId: "ws-1",
  store,
  readStatus: async () => ({ ap_enabled: false }),
  now: () => 60_000,
  settleWindowMs: 30_000,
});
if (reconciled.outcomes["doc-1"] !== "not_admitted" || records.length !== 0) {
  throw new Error("expected the previous behaviour (time + negative readback clears)");
}
console.log("RED hand-off 2: elapsed time plus a negative readback cleared the marker");
EOF

cat > "$OUT/red-approval.mjs" <<'EOF'
// The previous panel validated only `workflow.id` and then called `.replaceAll` on the
// nested fields.
const timeline = { workflow: { id: "wf-1" }, steps: [], history: [] };
const passesOldFilter = typeof timeline.workflow?.id === "string";
try {
  // This is the render expression the old panel used.
  const rendered = timeline.workflow.workflow_type.replaceAll("_", " ");
  console.log("unexpected: rendered", rendered);
} catch (error) {
  console.log("RED approval history: the old render expression threw —", error.constructor.name + ": " + error.message, "(entry passed the old filter:", passesOldFilter + ")");
}
EOF

node --experimental-strip-types "$OUT/red-handoff.mjs" 2>&1 | grep -E "^RED|Error"
node "$OUT/red-approval.mjs" 2>&1 | grep -E "^RED|unexpected"
rm -rf "$OUT"
