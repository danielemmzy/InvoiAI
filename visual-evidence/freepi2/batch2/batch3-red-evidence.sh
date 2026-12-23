#!/usr/bin/env bash
# Batch 3 — RED evidence for B2-C01, B2-C02 and B2-C03 against the previous
# implementation (5634128). Each block shows the old code accepting the defect Kevin
# reported; the GREEN tests are in the unit suites named in the header.
#
#   B2-C01  frontend/src/lib/batchHandoff.test.ts   "reconciliation authority" block
#   B2-C02  frontend/src/lib/batchHandoff.test.ts   "malformed member" block
#   B2-C03  frontend/src/lib/approvalHistory.test.ts
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=$(mktemp -d)
git show 5634128:frontend/src/lib/batchHandoff.ts > "$OUT/old-batchHandoff.ts"
git show 5634128:frontend/src/lib/approvalHistory.ts > "$OUT/old-approvalHistory.ts"

cat > "$OUT/red-c01.mjs" <<'EOF'
const mod = await import("./old-batchHandoff.ts");
let records = [{ documentId: "doc-1", startedAt: 100 }];
const store = { read: () => [...records], write: (_ws, next) => { records = [...next]; return true; } };
let current = true;
const reported = [];
const result = await mod.reconcilePendingHandoffs({
  workspaceId: "ws-1",
  store,
  readStatus: async () => { current = false; return { ap_enabled: true, ap_status: "received" }; },
  isWorkspaceCurrent: () => current,
  onOutcome: (id) => reported.push(id),
  now: () => 1_000,
});
if (result.outcomes["doc-1"] === "confirmed" && records.length === 0) {
  console.log("RED B2-C01: a stale successful response landed after the switch, was reported and cleared the marker");
} else {
  throw new Error("expected the previous behaviour");
}
EOF

cat > "$OUT/red-c02.mjs" <<'EOF'
const store = new Map();
globalThis.window = { sessionStorage: {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
} };
const mod = await import("./old-batchHandoff.ts");
store.set("invoiai.handoff.pending:ws-1", JSON.stringify([{ documentId: "doc-1", startedAt: 1 }, null, { documentId: "" }]));
const read = mod.sessionHandoffStore.read("ws-1");
if (Array.isArray(read) && read.length === 1) {
  console.log("RED B2-C02: a payload with two corrupt members read as a shorter, healthy one-marker list");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(read));
}
EOF

cat > "$OUT/red-c03.mjs" <<'EOF'
const mod = await import("./old-approvalHistory.ts");
const safe = mod.readApprovalHistory([{
  workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
  steps: "not-an-array",
  history: null,
}]);
if (safe.partial === false && safe.workflows.length === 1) {
  console.log("RED B2-C03: an unreadable steps/history collection was reported as a complete workflow with no steps");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(safe));
}
EOF

node --experimental-strip-types "$OUT/red-c01.mjs" 2>&1 | grep -E "^RED|Error"
node --experimental-strip-types "$OUT/red-c02.mjs" 2>&1 | grep -E "^RED|Error"
node --experimental-strip-types "$OUT/red-c03.mjs" 2>&1 | grep -E "^RED|Error"
rm -rf "$OUT"
