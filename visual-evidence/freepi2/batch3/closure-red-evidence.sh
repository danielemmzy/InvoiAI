#!/usr/bin/env bash
# Final Closure Protocol — RED evidence for the residual corrections, taken against the
# previous successor (ef45d1d4 / 71bd03a).
#
#   C1  ManualKeyingWorkbench: displayed currency and outgoing currency did not share one
#       validated authority (the header read the raw row values; the payload used the
#       validated code, so USD + keyed "gbp" showed USD while sending GBP).
#   C2  ui.money / ui.moneyIn / supplierLedger: whitespace and malformed amounts rendered as
#       0.00 and an unreadable currency bucket was formatted as a zero total; money() had a
#       USD default.
#   C3  AP processing preview was a raw iframe/src handed the signed URL directly, not the
#       secure preview hook (no byte check, no expired/invalid/unavailable state).
#   C4  The subledger frame claimed a GBP one-invoice fixture but captured the default USD
#       five-invoice statement.
#
# GREEN: frontend/src/lib/financialValues.test.ts, supplierLedger.test.ts,
#        tests/e2e/document-preview.spec.ts (AP-processing cases).
set -u
cd "$(dirname "$0")/../../.." || exit 1
BASE_SHA=71bd03a
OUT=$(mktemp -d)

git show "$BASE_SHA:frontend/src/lib/supplierLedger.ts" > "$OUT/old-supplierLedger.ts"

echo "— manual keying: two currency authorities (grep of $BASE_SHA) —"
git show "$BASE_SHA:frontend/src/components/documents/ManualKeyingWorkbench.tsx" | grep -n 'Unit Rate ({documentCurrency' | sed 's/^/RED C1: ManualKeyingWorkbench.tsx:/'
git show "$BASE_SHA:frontend/src/components/documents/ManualKeyingWorkbench.tsx" | grep -n 'currency: currencyForPayload' | sed 's/^/RED C1: (payload used the validated code while the header used the raw values) :/'

echo "— money formatting (grep of $BASE_SHA) —"
git show "$BASE_SHA:frontend/src/components/supplier-procurement/ui.tsx" | grep -n 'export function money(value: number | string | null | undefined, currency = "USD"' | sed 's/^/RED C2: ui.tsx:/'
git show "$BASE_SHA:frontend/src/components/supplier-procurement/ui.tsx" | grep -n 'const n = Number(value);' | sed 's/^/RED C2: ui.tsx:/'

cat > "$OUT/red-c2.mjs" <<'EOF'
const mod = await import("./old-supplierLedger.ts");
const rows = [{ id: "c1", remaining_amount: "   ", currency: "GBP" }];
const summary = mod.summariseAmounts(rows, (c) => c.remaining_amount, (c) => c.currency);
const text = mod.formatAmountSummary(summary, (total, currency) => `${currency} ${total.toFixed(2)}`);
if (text.includes("0.00")) {
  console.log("RED C2: a credit whose remaining balance was whitespace formatted as " + JSON.stringify(text) + " instead of naming it unpriced");
} else {
  throw new Error("expected the previous behaviour, got " + JSON.stringify(text));
}
EOF
node --experimental-strip-types "$OUT/red-c2.mjs" 2>&1 | grep -E "^RED|Error"

echo "— AP processing preview (grep of $BASE_SHA) —"
git show "$BASE_SHA:frontend/src/app/dashboard/document/[id]/ap-processing/page.tsx" | grep -n 'iframe src={source.url}' | sed 's/^/RED C3: ap-processing used the raw signed URL rather than the secure preview hook: /'

echo "— subledger frame fixture (grep of $BASE_SHA) —"
git show "$BASE_SHA:visual-evidence/freepi2/batch3/capture-batch3-jobs.mjs" | grep -n 'fixture: "harness statement fixture (GBP, one recent invoice)"' | sed 's/^/RED C4: the job stated a GBP one-invoice fixture: /'
git show "$BASE_SHA:visual-evidence/freepi2/harness/fixtures.mjs" | grep -n 'vendor_id: "v-apex", vendor_name: "Apex Industrial Supply Co.", currency: "USD"' | sed 's/^/RED C4: while the harness statement it captured was USD (five invoices): /'

rm -rf "$OUT"
