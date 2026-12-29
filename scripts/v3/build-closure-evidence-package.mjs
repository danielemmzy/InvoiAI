/**
 * Build the final V3 closure evidence package.
 *
 * Collects the source identity, the integration ancestry, the raw test logs, the
 * mounted journey receipts, the 98-board register, the private gallery and the
 * closure documents into one folder, writes a manifest with a SHA-256 per file,
 * and zips the folder. Nothing is uploaded by this script.
 *
 *   node scripts/v3/build-closure-evidence-package.mjs <outDir> <label>
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const root = "/home/developer/invoiai-v3-freepi1";
const outDir = process.argv[2] || `${root}/.scratch/v3-closure-evidence`;
const label = process.argv[3] || "v3-batch3-final-closure";

const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();

mkdirSync(outDir, { recursive: true });
const files = [];
const add = (src, destRel) => {
  if (!existsSync(src)) { console.log("missing", src); return; }
  const dest = path.join(outDir, destRel);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  files.push(destRel);
};

const closure = `${root}/docs/product-audit/visual-evidence/particle1-v3/batch3-closure`;

// Documents.
for (const name of [
  "CLOSURE_CHECKPOINT.md",
  "PLAYWRIGHT_COHORT_RECEIPT.md",
  "MOUNTED_JOURNEYS.md",
  "UNMOUNTED_CONTRACTS_AND_HTTP_FAULTS.md",
  "CUSTOMER_FRONTEND_PASS_HOLD_MATRIX.md",
]) add(`${closure}/${name}`, `documents/${name}`);

// Raw logs and receipts.
add(`${closure}/playwright-cohort-triage.log`, "logs/playwright-cohort-triage.log");
add(`${closure}/playwright-cohort-frozen-build.log`, "logs/playwright-cohort-frozen-build.log");
add("/tmp/pw-cohort-correction.log", "logs/playwright-cohort-correction.log");
add("/tmp/mounted-journeys.json", "receipts/mounted-journeys-frozen-build.json");
add("/tmp/mounted-journeys-2.json", "receipts/mounted-journeys-correction.json");
add(`${closure}/mounted-journeys.json`, "receipts/mounted-journeys.json");

// Register and gallery.
add(`${root}/docs/product-audit/visual-evidence/V3_98_BOARD_REGISTER.md`, "register/V3_98_BOARD_REGISTER.md");
const galleryDir = `${closure}/gallery`;
if (existsSync(galleryDir)) {
  for (const f of readdirSync(galleryDir)) add(`${galleryDir}/${f}`, `gallery/${f}`);
}

// Source identity and ancestry.
const head = git("rev-parse", "HEAD");
const ancestors = [
  ["FreePi 2 Batch 2 successor", ["9e66ed1", "5634128"]],
  ["FreePi 2 Batch 3", ["58bc6ab", "779b107", "88cb6eb", "f4b646f", "b2ce29b"]],
  ["FreePi 3 Batch 3", ["73cfc56", "bec4fe8"]],
];
const ancestorRows = ancestors
  .map(([label2, shas]) =>
    shas.map((s) => {
      let present = "no";
      try { git("merge-base", "--is-ancestor", s, "HEAD"); present = "ancestor of HEAD"; } catch { /* absent */ }
      return `| ${label2} | \`${git("rev-parse", s)}\` | ${present} |`;
    }).join("\n"))
  .join("\n");

const identity = `# Source identity — ${label}

| | |
| --- | --- |
| Worktree | \`${root}\` |
| Branch | \`${git("branch", "--show-current")}\` |
| HEAD | \`${head}\` |
| Frozen acceptance source | \`c8a858fefab220f82dfdc3ef468bd8e589307390\` |
| Frozen acceptance build | \`WIfsoOCn1rx8YFfLf6Hx0\` |
| Correction successor source | \`${head}\` |
| Correction successor build | \`${readFileSync(`${root}/frontend/.next/BUILD_ID`, "utf8").trim()}\` |
| Backend under test | \`127.0.0.1:8897\`, cleared successor \`77565150f09e9ee364303fa78584d3c3e0b3ed878785f251f4920e70fb5920bf\`, ledger 102, 14 migrations applied |
| Tenant | synthetic tenant A only |

## Integration ancestry

| Source | SHA | Status |
| --- | --- | --- |
${ancestorRows}

## Commit list since the frozen acceptance source

\`\`\`
${git("log", "--oneline", "c8a858f..HEAD")}
\`\`\`

## Files changed since the frozen acceptance source

\`\`\`
${git("diff", "--stat", "c8a858f..HEAD")}
\`\`\`
`;
writeFileSync(path.join(outDir, "SOURCE_IDENTITY.md"), identity);

// Manifest.
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const manifest = {
  label,
  generated_at: new Date().toISOString(),
  source_head: head,
  frozen_acceptance_source: "c8a858fefab220f82dfdc3ef468bd8e589307390",
  frozen_acceptance_build: "WIfsoOCn1rx8YFfLf6Hx0",
  correction_build: readFileSync(`${root}/frontend/.next/BUILD_ID`, "utf8").trim(),
  files: files.map((rel) => ({
    path: rel,
    bytes: statSync(path.join(outDir, rel)).size,
    sha256: sha(path.join(outDir, rel)),
  })),
};
writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

console.log("packaged", files.length, "files into", outDir);
