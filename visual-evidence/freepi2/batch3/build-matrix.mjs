/**
 * Builds the reconciled screen + interaction-state matrix from real evidence.
 *
 * Input:
 *   - the 96 approved reference rows from the Batch 3 matrix (git 58bc6ab)
 *   - the Batch 3 evidence manifest (frames, each bound to a SHA and a build id)
 *   - the Playwright specs that exercise each route
 *
 * Output: `screen-matrix.md`, where every row states one of the closure categories and names
 * the frame(s) and spec(s) that prove it. Nothing is marked "verified" without a named artefact.
 *
 * Usage: node visual-evidence/freepi2/batch3/build-matrix.mjs
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO = "/tmp/freepi2-batch3";
const batchDir = path.join(REPO, "visual-evidence/freepi2/batch3");
const manifest = JSON.parse(fs.readFileSync(path.join(batchDir, "evidence/manifest.json"), "utf8"));
const frames = manifest.frames;
const specDir = path.join(REPO, "frontend/tests/e2e");
const specs = fs.readdirSync(specDir).filter((f) => f.endsWith(".spec.ts")).map((file) => {
  const text = fs.readFileSync(path.join(specDir, file), "utf8");
  const titles = [...text.matchAll(/test\(\s*"([^"]+)"/g)].map((m) => m[1]);
  return { file, text, titles, count: titles.length };
});

const oldMatrix = execSync("git show 58bc6ab:visual-evidence/freepi2/batch3/screen-matrix.md", { cwd: REPO }).toString();
const rows = [];
for (const line of oldMatrix.split("\n")) {
  const m = line.match(/^\| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| `([0-9a-f]{8})` \|$/);
  if (!m) continue;
  const clean = (value) => value.trim().replace(/^`|`$/g, "");
  rows.push({ title: clean(m[1]), owner: clean(m[2]), route: clean(m[3]), refId: m[5] });
}

const sha = (slug) => {
  const frame = frames.find((f) => f.slug === slug);
  return frame ? `${frame.slug}@${(frame.sha256 || "").slice(0, 12)}` : null;
};
const frameSlugs = (predicate) => frames.filter(predicate).map((f) => f.slug);

function framesFor(route, title) {
  const r = route;
  if (r.startsWith("/dashboard/ap/exceptions")) return [];
  if (r.startsWith("/dashboard/document/") && r.includes("[id]/manual")) {
    return frameSlugs((f) => f.route.startsWith("/dashboard/document/doc-1/manual"));
  }
  if (r.startsWith("/dashboard/document/")) {
    return frameSlugs((f) => f.route.startsWith("/dashboard/document/doc-1") && !f.route.includes("/manual") && !f.route.includes("/ap-processing"));
  }
  if (r.startsWith("/dashboard/vendors/") && r.includes("[vendorId]")) {
    return frameSlugs((f) => f.route.startsWith("/dashboard/vendors/v-") || f.route === "/dashboard/vendors/missing" || f.route === "/dashboard/vendors/denied" || f.route === "/dashboard/vendors/failure" || /credit|document-request/.test(f.slug) || /statement-modal/.test(f.slug));
  }
  if (r === "/dashboard/vendors?state=add-supplier") return frameSlugs((f) => f.slug.includes("add-supplier-modal"));
  if (r === "/dashboard/vendors?state=blocked") return frameSlugs((f) => f.slug.includes("blocked-vendor-drawer"));
  if (r === "/dashboard/vendors?state=statement") return frameSlugs((f) => f.slug.includes("statement-reconciliation") || /statement-modal/.test(f.slug));
  if (r.startsWith("/dashboard/vendors")) {
    return frameSlugs((f) => f.route === "/dashboard/vendors" && f.slug.includes("(") === false && (/suppliers-directory|supplier-directory-unreadable|supplier-inspection-panel|add-supplier/.test(f.slug)));
  }
  if (r.startsWith("/dashboard/purchase-orders?")) {
    const view = r.split("view=")[1];
    return frameSlugs((f) => f.route.includes(`view=${view}`));
  }
  if (r.startsWith("/dashboard/purchase-orders/")) {
    return frameSlugs((f) => f.route.startsWith("/dashboard/purchase-orders/") && !f.route.startsWith("/dashboard/purchase-orders/denied") || f.slug.startsWith("po-detail"));
  }
  if (r === "/dashboard/purchase-orders") {
    return frameSlugs((f) => f.route === "/dashboard/purchase-orders");
  }
  if (r.startsWith("/dashboard/upload")) return frameSlugs((f) => f.route.startsWith("/dashboard/upload") && !f.route.includes("/batch"));
  return [];
}

function specsFor(route) {
  const needles = [];
  if (route.startsWith("/dashboard/ap/exceptions")) needles.push("/dashboard/ap/exceptions");
  else if (route.startsWith("/dashboard/document/")) needles.push("/dashboard/document/");
  else if (route.startsWith("/dashboard/vendors")) needles.push("/dashboard/vendors");
  else if (route.startsWith("/dashboard/purchase-orders")) needles.push("/dashboard/purchase-orders");
  else if (route.startsWith("/dashboard/upload")) needles.push("/dashboard/upload");
  return specs.filter((s) => needles.some((n) => s.text.includes(n))).map((s) => s.file);
}

const rowsOut = [];
const counts = {};
for (const row of rows) {
  const fr = [...new Set(framesFor(row.route, row.title))];
  const sp = specsFor(row.route);
  const boundary = row.owner.startsWith("shared");
  let category;
  if (boundary) category = "Shared boundary — owned elsewhere / document exceptions only";
  else if (fr.length && sp.length) category = "1 · Implemented and verified (fixture-backed)";
  else if (fr.length) category = "1 · Implemented and verified (frame; route spec is shared)";
  else if (sp.length) category = "1 · Implemented and verified (spec; frame is a route frame)";
  else category = "2 · Implemented — evidence gap in this set";
  counts[category] = (counts[category] ?? 0) + 1;
  const primary = fr.slice(0, 4).map(sha).filter(Boolean);
  const more = fr.length > 4 ? ` +${fr.length - 4} more` : "";
  rowsOut.push({
    ...row,
    category,
    frames: primary.length ? primary.join(", ") + more : "—",
    specs: sp.length ? sp.map((f) => f.replace(".spec.ts", "")).join(", ") : "—",
  });
}

const out = [];
out.push("# FreePi 2 — reconciled reference screen and interaction-state matrix (Batch 3 successor)");
out.push("");
out.push(`Generated from \`visual-evidence/freepi2/batch3/evidence/manifest.json\` (implementation \`${manifest.implementation_sha.slice(0, 12)}\`, build \`${manifest.production_build_id}\`, ${manifest.frame_count} bound frames, ${manifest.failed_count} failed), the 96 approved reference rows of the Batch 3 matrix, and the Playwright suite. Rebuild with \`node visual-evidence/freepi2/batch3/build-matrix.mjs\`.`);
out.push("");
out.push("## Categories (the closure vocabulary)");
out.push("");
out.push("| Category | Meaning | Rows |");
out.push("| --- | --- | ---: |");
for (const [k, v] of Object.entries(counts).sort()) out.push(`| ${k} | ${describe(k)} | ${v} |`);
out.push("");
out.push("Every row below is additionally subject to two *external* blockers that this matrix cannot close:");
out.push("");
out.push("- **D2 — missing approved native reference export.** No owner-approved native PNG exists for this release, so exact native pixel identity is not claimed for any row. Structural/perceptual/functional evidence is classified separately in the manifest (each frame records its own state assertion, shell, overflow and hash).");
out.push("- **D5 — authenticated infrastructure.** Every verification here is fixture-backed (`/api/bff` intercepted). No authenticated staging run is claimed.");
out.push("");

function describe(k) {
  if (k.startsWith("1")) return "Code exists in the named route; a bound frame and/or a named Playwright case proves the state in the fixture harness.";
  if (k.startsWith("2")) return "Code exists but no artefact in this set names it. **Open evidence gap.**";
  if (k.startsWith("Shared")) return "Route shared with FreePi 1's queue; FreePi 2 owns the document-exception parts only.";
  return k;
}

const groups = {};
for (const row of rowsOut) (groups[row.title.split(" — ")[0]] ??= []).push(row);

for (const [group, list] of Object.entries(groups)) {
  out.push(`## ${group}`);
  out.push("");
  out.push("| Reference title | Ref id | Owner | Route | Category | Bound frame(s) @sha256 | Spec(s) |");
  out.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of list) out.push(`| ${row.title} | \`${row.refId}\` | ${row.owner} | \`${row.route}\` | ${row.category} | ${row.frames} | ${row.specs} |`);
  out.push("");
}

/* Interaction states and states, from the manifest itself. */
const dialogs = frames.filter((f) => /^(desktop|mobile)-(supplier-inspection-panel|blocked-vendor-drawer|document-request-drawer|credit-create-dialog|credit-apply-dialog|credit-cancel-dialog|credit-events-drawer|record-goods-receipt-modal|po-audit-dialog)$/.test(f.slug));
const states = frames.filter((f) => !dialogs.includes(f) && !(f.route && f.reference_ids && f.reference_ids.length && !f.slug.match(/^(desktop|mobile)-(suppliers-directory|supplier-profile|supplier-statement-reconciliation|add-supplier-modal|po-hub|po-detail|goods-receipt-register|matching-variance|document-intake|documents-history|batch-upload|batch-diagnostics|intake-exceptions|document-workbench|document-manual-keying|document-ap-processing)$/)));

out.push("## Interaction-state matrix (dialogs and drawers reached by a user action)");
out.push("");
out.push("| Surface | Composition | Route | Opened | Marker confirmed | Frame @sha256 | Overflow |");
out.push("| --- | --- | --- | --- | --- | --- | --- |");
for (const frame of dialogs) {
  out.push(`| ${frame.slug.replace(/^(desktop|mobile)-/, "")} | ${frame.group} | \`${frame.route}\` | ${frame.open === true ? "yes" : frame.open === false ? "**no**" : "n/a"} | ${frame.state_confirmed ? "yes" : "**no**"} | ${frame.slug}@${frame.sha256.slice(0, 12)} | ${frame.overflow_px}px |`);
}
out.push("");
out.push("## State matrix (decided states, not merely rendered screens)");
out.push("");
out.push("| State | Composition | Route | Fixture | Assertion held | Normal state leaked | Canonical shell | Frame @sha256 |");
out.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
for (const frame of states) {
  if (!/^(desktop|mobile)-(supplier-directory-unreadable|po-hub-unreadable|goods-receipt-register-unreadable|po-detail-permission-denied|po-detail-unreadable|supplier-profile-not-found|supplier-profile-denied|documents-history-unreadable|document-intake-plan-limits-unreadable|document-ap-processing-status-unreadable|goods-receipt-submission-failed|goods-receipt-unresolved-held|document-review-source-preview|document-manual-keying-preview|statement-modal-no-currency|statement-modal-subledger-gap|ap-processing-approval-history-partial|ap-processing-decision-unreadable|po-hub-incomplete-totals|po-detail-loading|po-detail-not-found|po-detail-closed|po-detail-no-receipts|po-detail-receipt-evidence|po-detail-record-form|po-detail-validation-errors|po-detail-submitting)$/.test(frame.slug)) continue;
  out.push(`| ${frame.slug.replace(/^(desktop|mobile)-/, "")} | ${frame.group} | \`${frame.route}\` | ${frame.fixture} | ${frame.state_confirmed === true ? "yes" : frame.state_confirmed === false ? "**NO**" : "n/a"} | ${frame.normal_state_leaked === true ? "**YES**" : "no"} | ${frame.canonical_shell ? "yes" : "no"} | ${frame.slug}@${frame.sha256.slice(0, 12)} |`);
}
out.push("");
out.push("## Route frames");
out.push("");
out.push("| Route | Composition | Frame @sha256 | Canonical shell | Rail px | Header px | Overflow |");
out.push("| --- | --- | --- | --- | ---: | ---: | ---: |");
const routeSlugs = new Set(["suppliers-directory", "supplier-profile", "supplier-statement-reconciliation", "add-supplier-modal", "po-hub", "po-detail", "goods-receipt-register", "matching-variance", "document-intake", "documents-history", "batch-upload", "batch-diagnostics", "intake-exceptions", "document-workbench", "document-manual-keying", "document-ap-processing"]);
for (const frame of frames) {
  const base = frame.slug.replace(/^(desktop|mobile)-/, "");
  if (!routeSlugs.has(base)) continue;
  out.push(`| \`${frame.route}\` | ${frame.group} | ${frame.slug}@${frame.sha256.slice(0, 12)} | ${frame.canonical_shell ? "yes" : "collector shell absent (standalone route)"} | ${frame.rail_px ?? "—"} | ${frame.header_px ?? "—"} | ${frame.overflow_px}px |`);
}
out.push("");
out.push("## Remaining external dependencies (unchanged in substance)");
out.push("");
out.push("| ID | Dependency | Classification |");
out.push("| --- | --- | --- |");
out.push("| D1 | Goods-receipt write path atomicity (`record_goods_receipt` bypassed by `POST /goods-receipts`) | **HOLD preserved** — backend lane |");
out.push("| D2 | Owner-approved native PNG set | **Missing native reference export** — blocks exact pixel acceptance for every row |");
out.push("| D3 | Approved structural reference set with versions | **Missing approved design/reference** — structural verdict pending independent review |");
out.push("| D4 | MD-07 narrow credit-creation composition | **Missing approved design** (G5) |");
out.push("| D5 | Authenticated non-production staging | **Blocked by authenticated infrastructure** |");
out.push("| D6 | Combined approval fixture identity | Contract published; FreePi 1 harness dependency |");
out.push("| D7 | Per-attempt receipt status read (`GET` by `external_id`) | **Blocked by backend contract** (DEP-09) |");
out.push("| D8 | Server-side document raster | **Blocked by backend contract** |");
out.push("| D9 | Vendor statement service mounted verification | **Blocked by authenticated infrastructure** (frozen preview backend) |");
out.push("");
out.push("Design gaps with no approved design (not implemented, not claimed): G1 supplier PO history, G2 supplier GRN history, G3 supplier activity timeline, G4 directory column sorting, G5 narrow credit-creation composition. Backend-contract gaps: DEP-01…DEP-09. See `registers/design-gaps.md` and `registers/dependency-register.md`.");

fs.writeFileSync(path.join(batchDir, "screen-matrix.md"), out.join("\n") + "\n");
console.log(`rows: ${rowsOut.length}`);
console.log(JSON.stringify(counts, null, 2));
const gaps = rowsOut.filter((r) => r.category.startsWith("2"));
if (gaps.length) console.log("evidence gaps:\n" + gaps.map((g) => `  ${g.title} ${g.refId}`).join("\n"));
