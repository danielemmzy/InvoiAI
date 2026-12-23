#!/usr/bin/env bash
# Batch 3 successor — RED evidence against the previous implementation (58bc6ab).
#
# Each block reproduces a financial-correctness defect from the Batch 3 gate with the *old*
# module and prints what the old code did. The GREEN tests live in:
#
#   frontend/src/lib/purchaseOrderTotals.test.ts   "no currency", "not returned is unpriced", "genuine zero"
#   frontend/src/lib/approvalHistory.test.ts       "recorded decision that cannot be read"
#   frontend/src/lib/batchHandoff.test.ts          "empty-string stored payload", "empty-string storage dispatches zero prepares"
#   frontend/src/lib/financialValues.test.ts       (new shared rule)
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=$(mktemp -d)
git show 58bc6ab:frontend/src/lib/purchaseOrderTotals.ts > "$OUT/old-purchaseOrderTotals.ts"
git show 58bc6ab:frontend/src/lib/approvalHistory.ts > "$OUT/old-approvalHistory.ts"
git show 58bc6ab:frontend/src/lib/batchHandoff.ts > "$OUT/old-batchHandoff.ts"

cat > "$OUT/red-currency.mjs" <<'EOF'
const mod = await import("./old-purchaseOrderTotals.ts");
const row = (over) => ({ id: "po", po_number: "PO-1", vendor_id: null, vendor_name: null, amount: 0, matched_amount: 0, currency: "USD", is_open: true, issued_date: null, expiry_date: null, status: "open", ...over });
const result = mod.summarizePurchaseOrderTotals([row({ amount: 18450, matched_amount: 0, currency: "" })]);
if (result.currency === "USD") {
  console.log("RED currency: a purchase order with no currency was labelled USD by the previous implementation");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(result.currency));
}
EOF

cat > "$OUT/red-amount.mjs" <<'EOF'
const mod = await import("./old-purchaseOrderTotals.ts");
const row = (over) => ({ id: "po", po_number: "PO-1", vendor_id: null, vendor_name: null, amount: 0, matched_amount: 0, currency: "GBP", is_open: true, issued_date: null, expiry_date: null, status: "open", ...over });
// Missing amount → 0 through `Number(x || 0)`: the total silently equals the readable rows and
// says nothing about the row it left out.
const missing = mod.summarizePurchaseOrderTotals([
  row({ amount: 1000, matched_amount: 0 }),
  row({ amount: null, matched_amount: null }),
]);
if (missing.unpricedRows === undefined && missing.totals.amount === 1000) {
  console.log("RED amount: a PO with no amount was counted as zero and the total did not say it was incomplete");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(missing));
}
// Malformed amount → NaN through `Number("not-a-number")`: the whole total becomes NaN.
const malformed = mod.summarizePurchaseOrderTotals([
  row({ amount: 1000, matched_amount: 0 }),
  row({ amount: "not-a-number", matched_amount: "abc" }),
]);
if (Number.isNaN(malformed.totals.amount)) {
  console.log("RED amount: a malformed amount turned the whole committed total into NaN");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(malformed));
}
EOF

cat > "$OUT/red-decision.mjs" <<'EOF'
const mod = await import("./old-approvalHistory.ts");
const safe = mod.readApprovalHistory([{
  workflow: { id: "wf-1", status: "in_progress", workflow_type: "invoice_approval" },
  steps: [{ id: "step-1", step_name: "AP approval", approver_role: "finance_manager", decision: 42 }],
  history: [],
}]);
const step = safe.workflows[0].steps[0];
// The panel rendered `step.decision ? … : step.claimed_by ? "Claimed" : "Pending"`.
if (step.decision === null && step.decision_unreadable === undefined && safe.partial === false) {
  console.log('RED decision: a recorded decision of 42 read as null with no unreadable flag, so the panel rendered "Pending"');
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(step));
}
EOF

cat > "$OUT/red-empty-string.mjs" <<'EOF'
const box = new Map([["invoiai.handoff.pending:ws-1", ""]]);
globalThis.window = { sessionStorage: {
  getItem: (k) => (box.has(k) ? box.get(k) : null),
  setItem: (k, v) => box.set(k, String(v)),
  removeItem: (k) => box.delete(k),
} };
const mod = await import("./old-batchHandoff.ts");
const read = mod.sessionHandoffStore.read("ws-1");
if (Array.isArray(read) && read.length === 0) {
  console.log("RED storage: an empty-string stored marker payload read as an empty healthy store, so the document could be dispatched again");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(read));
}
EOF

echo "— previous implementation (58bc6ab) —"
node --experimental-strip-types "$OUT/red-currency.mjs" 2>&1 | grep -E "^RED|Error"
node --experimental-strip-types "$OUT/red-amount.mjs" 2>&1 | grep -E "^RED|Error"
node --experimental-strip-types "$OUT/red-decision.mjs" 2>&1 | grep -E "^RED|Error"
node --experimental-strip-types "$OUT/red-empty-string.mjs" 2>&1 | grep -E "^RED|Error"

echo "— display helpers that defaulted an unknown currency to USD (grep of 58bc6ab) —"
git show 58bc6ab:frontend/src/components/documents/DocumentHistoryRow.tsx | grep -n 'currency || "USD"' | sed 's/^/RED display: DocumentHistoryRow.tsx:/'
git show 58bc6ab:frontend/src/components/supplier-procurement/SupplierProfilePage.tsx | grep -n '|| "USD"' | sed 's/^/RED display: SupplierProfilePage.tsx:/'
git show 58bc6ab:frontend/src/components/supplier-procurement/BlockedVendorDirectory.tsx | grep -n '|| "USD"' | sed 's/^/RED display: BlockedVendorDirectory.tsx:/'
git show 58bc6ab:frontend/src/components/supplier-procurement/SupplierDirectoryPage.tsx | grep -n '|| "USD"' | sed 's/^/RED display: SupplierDirectoryPage.tsx:/'
git show 58bc6ab:frontend/src/components/documents/ManualKeyingWorkbench.tsx | grep -n 'amount: line.amount || 0' | sed 's/^/RED payload: ManualKeyingWorkbench.tsx:/'
git show 58bc6ab:frontend/src/components/documents/DocumentCaptureEditor.tsx | grep -n 'amount: line.amount || 0' | sed 's/^/RED payload: DocumentCaptureEditor.tsx:/'

rm -rf "$OUT"
