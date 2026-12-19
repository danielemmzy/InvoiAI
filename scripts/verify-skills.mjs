// Verifies FreePi skill discovery using the same resolution rules as free-pi-cli 0.6.41
// (@earendil-works/pi-coding-agent 1.2.0): user ~/.agents/skills + ~/.pi/agent/skills always,
// project <cwd>/.agents/skills and <cwd>/.pi/skills only when the folder is trusted.
import { existsSync, readFileSync, readdirSync } from "fs";
import { homedir } from "os";
import { dirname, join, resolve } from "path";
import { pathToFileURL } from "url";

// Resolve the installed loader. Override with FREEPI_PKG_DIST=<...>/pi-coding-agent/dist
function findPkgDist() {
  if (process.env.FREEPI_PKG_DIST) return process.env.FREEPI_PKG_DIST;
  const cacheDir = join(homedir(), ".npm", "_npx");
  if (existsSync(cacheDir)) {
    for (const entry of readdirSync(cacheDir)) {
      const dist = join(
        cacheDir,
        entry,
        "node_modules/free-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist",
      );
      if (existsSync(join(dist, "core/skills.js"))) return dist;
    }
  }
  throw new Error(
    "Could not locate @earendil-works/pi-coding-agent/dist; set FREEPI_PKG_DIST",
  );
}

const PKG = findPkgDist();
const { loadSkillsFromDir, formatSkillsForPrompt } = await import(
  pathToFileURL(join(PKG, "core/skills.js")).href
);

const TRUST = "/home/developer/.free-pi/agent/trust.json";
const AGENT_DIR = "/home/developer/.free-pi/agent";

const ASSUME_TRUST = process.env.ASSUME_TRUST === "1";
// FreePi resolves trust with findNearestTrustEntry(): the closest recorded ancestor wins.
function isTrusted(cwd) {
  if (ASSUME_TRUST) return true;
  let map;
  try {
    map = JSON.parse(readFileSync(TRUST, "utf-8"));
  } catch {
    return false;
  }
  let dir = resolve(cwd);
  while (true) {
    if (dir in map) return map[dir] === true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

function findGitRoot(startDir) {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function ancestorAgentsSkillDirs(cwd) {
  const out = [];
  const root = findGitRoot(cwd);
  let dir = resolve(cwd);
  while (true) {
    out.push(join(dir, ".agents", "skills"));
    if (root && dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return out;
}

function collect(cwd, { trusted }) {
  const skills = new Map();
  const diagnostics = [];
  const add = (res) => {
    diagnostics.push(...res.diagnostics);
    for (const s of res.skills) {
      if (skills.has(s.name)) {
        diagnostics.push({
          type: "collision",
          message: `name "${s.name}" collision`,
          path: s.filePath,
          collision: { winnerPath: skills.get(s.name).filePath, loserPath: s.filePath },
        });
        continue;
      }
      skills.set(s.name, s);
    }
  };

  // --- project scope first, exactly as the resource loader ranks it (project wins collisions)
  const projectDirsSeen = [];
  if (trusted) {
    projectDirsSeen.push(join(cwd, ".pi", "skills"));
    for (const d of ancestorAgentsSkillDirs(cwd)) {
      if (resolve(d) !== resolve(join(homedir(), ".agents", "skills"))) projectDirsSeen.push(d);
    }
  }
  for (const d of projectDirsSeen) add(loadSkillsFromDir({ dir: d, source: "project" }));

  // --- always-on user scope
  add(loadSkillsFromDir({ dir: join(homedir(), ".agents", "skills"), source: "user" }));
  add(loadSkillsFromDir({ dir: join(AGENT_DIR, "skills"), source: "user" }));

  return { skills: [...skills.values()], diagnostics, projectDirsSeen };
}

const KEY_SKILLS = [
  "ui-ux-pro-max",
  "design-system",
  "ui-styling",
  "emil-design-eng",
  "scroll-craft",
  "break-ui",
  "karpathy-guidelines",
  "ponytail",
  "ponytail-review",
  "test-driven-development",
  "systematic-debugging",
  "verification-before-completion",
  "requesting-code-review",
  "receiving-code-review",
  "writing-plans",
  "executing-plans",
  "animate",
  "animation-performance",
  "review-animations",
  "pick-ui-library",
];

const targets = process.argv.slice(2);
for (const cwd of targets) {
  const trusted = isTrusted(cwd);
  const { skills, diagnostics, projectDirsSeen } = collect(cwd, { trusted });
  const userSkills = skills.filter((s) => s.sourceInfo?.scope === "user");
  const projectSkills = skills.filter((s) => s.sourceInfo?.scope === "project");
  console.log("=".repeat(78));
  console.log(`cwd: ${cwd}`);
  console.log(`trusted: ${trusted}`);
  console.log(`project skill dirs scanned: ${projectDirsSeen.join(", ") || "(none - not trusted)"}`);
  console.log(`discoverable skills: ${skills.length} (user ${userSkills.length}, project ${projectSkills.length})`);
  const promptSection = formatSkillsForPrompt(skills);
  console.log(`system-prompt skill block: ${promptSection.length} bytes, ${skills.filter((s) => !s.disableModelInvocation).length} entries`);
  const warns = diagnostics.filter((d) => d.type !== "collision");
  const collisions = diagnostics.filter((d) => d.type === "collision");
  console.log(`metadata warnings: ${warns.length}`);
  for (const w of warns) console.log(`  WARN ${w.message} :: ${w.path}`);
  console.log(`collisions: ${collisions.length}`);
  for (const c of collisions) console.log(`  COLLIDE ${c.message} :: winner=${c.collision.winnerPath} loser=${c.collision.loserPath}`);
  console.log("skills:");
  for (const s of [...skills].sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`  ${s.sourceInfo?.scope === "project" ? "P" : "U"} ${s.name.padEnd(32)} ${s.filePath}`);
  }
  const names = new Set(skills.map((s) => s.name));
  const missingKey = KEY_SKILLS.filter((n) => !names.has(n));
  console.log(`key frontend skills present: ${KEY_SKILLS.length - missingKey.length}/${KEY_SKILLS.length}`);
  if (missingKey.length) console.log(`  MISSING KEY: ${missingKey.join(", ")}`);
}

// --- on-demand loadability: every skill's SKILL.md must be readable and non-trivial
console.log("=".repeat(78));
const repo = "/home/developer/invoiai-shared-skills";
const shared = loadSkillsFromDir({ dir: repo, source: "path" });
console.log(`shared collection loadable entries: ${shared.skills.length}`);
let bad = 0;
for (const s of shared.skills) {
  try {
    const body = readFileSync(s.filePath, "utf-8");
    const bodyLen = body.length - (body.indexOf("---", 4) + 3);
    if (bodyLen < 200) {
      console.log(`  THIN ${s.name} (${bodyLen} body bytes)`);
      bad++;
    }
  } catch (e) {
    console.log(`  UNREADABLE ${s.name}: ${e.message}`);
    bad++;
  }
}
console.log(`shared collection problems: ${bad}`);
