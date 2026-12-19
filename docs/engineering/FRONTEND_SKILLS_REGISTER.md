# Frontend Skills Register

Status: **verified 2026-12-19 12:12 UTC** by FreePi 1 (foundation owner worktree
`/home/developer/invoiai-frontend-launch`).

This register is the single source of truth for which agent skills back InvoiAI frontend
work, where they live, whether FreePi can actually load them, and what is still blocked.
It records evidence, not intentions.

- Runtime: FreePi CLI `0.6.41`, `@earendil-works/pi-coding-agent 1.2.0`, Node `v22.23.5`.
- Re-verified on demand by `scripts/verify-skills.mjs` (see §6); the numbers in this file are
the script's output, not hand-counted.
- Approved collection: `/home/developer/invoiai-shared-skills` (33 skills, read-only source).
- Vendored copy: `<this worktree>/.agents/skills/` (32 skills, version controlled).
- Engineering rules: `docs/engineering/FRONTEND_ENGINEERING_STANDARD.md`.
- Permanent agent instructions and triggers: `AGENTS.md`.

## 1. How FreePi discovers skills (verified from installed source)

Read from `@earendil-works/pi-coding-agent/dist/core/skills.js` and
`dist/core/package-manager.js` in the installed 0.6.41 dependency tree:

| Rule | Evidence |
| --- | --- |
| User scope is always active: `~/.agents/skills` and `<agentDir>/skills`. `<agentDir>` is `~/.free-pi/agent`, so `<agentDir>/skills` = `~/.free-pi/agent/skills`. | `addAutoDiscoveredResources()` loads `~/.agents/skills` unconditionally; the trust gate does not apply to user scope. |
| Project scope is trust gated: `<cwd>/.agents/skills` and `<cwd>/.pi/skills` load only when the folder is trusted. | `projectAgentsSkillDirs = projectTrusted ? collectAncestorAgentsSkillDirs(this.cwd) : []`. |
| Ancestor `.agents/skills` directories are also scanned, up to the git repo root. | `collectAncestorAgentsSkillDirs()` walks from `cwd` to `findGitRepoRoot(cwd)`. |
| A directory containing `SKILL.md` is a skill root; recursion stops there. Supporting files (`references/`, `scripts/`, `data/`, `templates/`) are read relative to that directory. | `loadSkillsFromDirInternal()`. |
| `name` is `frontmatter.name` or the parent directory name; it must be `[a-z0-9-]+`, ≤64 chars, with no leading/trailing or doubled hyphen. `description` is required and ≤1024 chars. YAML block scalars (`description: >`) parse correctly. | `validateName()`, `validateDescription()`, `utils/frontmatter.js`. |
| On a name collision, the **project** copy wins (precedence rank project `0`, user `2`). Collisions are recorded as diagnostics and are not surfaced as warnings in the TUI. | `resourcePrecedenceRank()`, `toResolvedPaths()`, `loadSkills().collisionDiagnostics`. |
| `disable-model-invocation: true` keeps a skill loadable by explicit path but hides it from the model's skill list. | `formatSkillsForPrompt()` filters those entries. |
| There is no `--skill` CLI flag in the FreePi wrapper. Skills are discovered from the directories above and are loaded on demand with the `read` tool. | `npx free-pi-cli --help` (0.6.41) lists no skill flag. |
| Project trust is stored per absolute path in `~/.free-pi/agent/trust.json` and can be recorded with the in-session `/trust` slash command. | `dist/core/slash-commands.js` (`/trust`), `dist/core/trust.js`. |

The practical consequence: **a skill being present on disk is not the same as it being
discoverable.** For a worktree, `.agents/skills` is invisible until that worktree is trusted.

## 2. Vendored frontend skill inventory — 32 skills

All 32 below are byte-identical to the approved shared collection, are version controlled in
this worktree, and passed metadata validation (0 warnings) and relative-resource validation
(35 internal links, 0 missing).

| Skill | Description (abridged) |
| --- | --- |
| `animate` | Build an animation from scratch, making the decisions in the order that determines whether it feels right — should it... |
| `animation-performance` | Keep web animations inside the frame budget — animate composite-only properties, keep motion off the main thread when... |
| `animation-vocabulary` | Reverse-lookup glossary that turns a vague description of a web animation or motion effect into its exact term ("the ... |
| `brand` | Brand voice, visual identity, messaging frameworks, asset management, brand consistency. Activate for branded content... |
| `break-ui` | Try to break a piece of UI by feeding it worst-case data — long names, unbreakable emails, one-letter names, missing ... |
| `design` | Comprehensive design skill: brand identity, design tokens, UI styling, logo generation (55 styles, Gemini, Atlas Clou... |
| `design-system` | Token architecture, component specifications, and slide generation. Three-layer tokens (primitive→semantic→component)... |
| `emil-design-eng` | This skill encodes Emil Kowalski's philosophy on UI polish, component design, animation decisions, and the invisible ... |
| `executing-plans` | Use when executing an implementation plan in the current session as the implementer yourself — your human partner cho... |
| `find-animation-opportunities` | Search a codebase or UI for places that don't animate but should, and reject everything that shouldn't. Read-only; it... |
| `finishing-a-development-branch` | Use when implementation is complete, all tests pass, and you need to decide how to integrate the work |
| `improve-animations` | Survey a codebase's animation and motion code as a senior motion advisor, then produce a prioritized audit and self-c... |
| `karpathy-guidelines` | Behavioral guidelines to reduce common LLM coding mistakes. Use when writing, reviewing, or refactoring code to avoid... |
| `pick-ui-library` | Pick the right library for a given frontend task from a curated, opinionated list — numbers, OTP inputs, charts, comm... |
| `ponytail` | Lazy senior dev mode: the smallest change that fully solves the task, and a reply a busy human understands in one rea... |
| `ponytail-audit` | Quality audit of a whole repo: bugs, security holes, what breaks under real load, risky code without tests, slow path... |
| `ponytail-debt` | List every `shortcut:` comment (and older `ponytail:` ones) as a debt ledger. One-shot report, changes nothing. Use f... |
| `ponytail-gain` | Show ponytail's measured savings (code, cost, speed) from the benchmark. One-shot display. Use for /ponytail-gain, "w... |
| `ponytail-help` | Quick reference for ponytail levels, skills and commands. One-shot display. Use for /ponytail-help, "ponytail help", ... |
| `ponytail-review` | Quality review of a change: is the logic right, is it safe, does it hold under real load, is risky code tested, is it... |
| `receiving-code-review` | Use when receiving code review feedback, before implementing suggestions, especially if feedback seems unclear or tec... |
| `remove-animations` | Find the animations an interface doesn't need and remove them — motion on keyboard actions, high-frequency surfaces, ... |
| `requesting-code-review` | Use when completing tasks, implementing major features, or before merging to verify work meets requirements |
| `review-animations` | Reviews animation and motion code against a high craft bar derived from Emil Kowalski's design engineering philosophy... |
| `scroll-craft` | Build premium scroll-driven landing pages for service, product, food, and drink brands. Plan the visitor journey, pag... |
| `systematic-debugging` | Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes |
| `test-driven-development` | Use when implementing any feature or bugfix, before writing implementation code |
| `ui-styling` | Create beautiful, accessible user interfaces with shadcn/ui components (built on Radix UI + Tailwind), Tailwind CSS u... |
| `ui-ux-pro-max` | UI/UX design intelligence for web, mobile, and desktop. This skill should be used when designing, building, reviewing... |
| `using-git-worktrees` | Use when starting feature work that needs isolation from current workspace or before executing implementation plans -... |
| `verification-before-completion` | Use when about to claim work is complete, fixed, or passing, before committing or creating PRs - requires running ver... |
| `writing-plans` | Use when you have a spec or requirements for a multi-step task, before touching code |

Bundled supporting resources are present and were link-checked: `scroll-craft` (20 links,
23 resources incl. `engine/scrollcraft.js`, `references/*`, `scripts/*.mjs`), `ui-ux-pro-max`
(72 data/script resources), `ui-styling` (97, incl. `references/shadcn-*.md`, canvas fonts),
`design` (37), `design-system` (26), `brand` (17), `systematic-debugging` (10).

## 3. Pre-existing Matt Pocock collection — 39 skills, unchanged

`.agents/skills/` already contained the Matt Pocock engineering set, tracked by
`skills-lock.json` (source `mattpocock/skills`, commit `abeeaf95…`, `installMode: copy`):
`ask-matt`, `chief-of-staff`, `claude-handoff`, `code-review`, `codebase-design`,
`diagnosing-bugs`, `domain-modeling`, `git-guardrails-claude-code`, `grill-me`,
`grill-with-docs`, `grilling`, `handoff`, `implement`, `implement-spec`,
`improve-codebase-architecture`, `loop-me`, `migrate-to-shoehorn`, `pr`, `prototype`,
`research`, `retro`, `scaffold-exercises`, `setup-matt-pocock-skills`, `setup-pre-commit`,
`setup-ts-deep-modules`, `software-factory`, `tdd`, `teach`, `to-questionnaire`, `to-spec`,
`to-tickets`, `triage`, `wait-what`, `wayfinder`, `wizard`, `writing-beats`,
`writing-for-agents`, `writing-fragments`, `writing-shape`.

These were **not reinstalled or modified**. `.agents/skills/` went from 39 to 71
directories (39 existing + 32 vendored), and all 71 names are distinct — the only overlapping
name in the two sets is `prototype`, which is why the shared copy is not vendored (see §4).

## 4. Exclusions and conflicts

| Item | Decision | Reason |
| --- | --- | --- |
| `prototype` (shared collection) | **Not vendored.** The worktree keeps the installed Matt Pocock `prototype` | Real content conflict on a shared skill name. The shared variant ships `PICKER.md` (multi-variant picker), the installed one ships `LOGIC.md`/`UI.md` branches. Overwriting would break `skills-lock.json` hash tracking and the AGENTS.md routing that points at the Matt Pocock set. Divergent-design exploration remains available through `emil-design-eng`, `animate` and `find-animation-opportunities`. |
| `~/.agents/skills/prototype` | Shadowed in this worktree once trusted | Project scope wins, so the Matt Pocock `prototype` is the one that loads here. Verified in the installed loader's precedence rules and observed in a live session. |

## 5. Duplicate registrations (expected, benign)

The 32 vendored skills also exist at user scope in `~/.agents/skills` on this machine, so a
trusted run sees 32 same-name pairs. The project copy wins (rank 0 vs 2) and the content is
byte-identical, so behaviour does not change. The loader records these as collision
diagnostics only; the 0.6.41 TUI does not display them. This duplication is the price of a
version-controlled foundation that still works on a machine without a user-scope collection,
and it is the reason `docs/engineering/FRONTEND_ENGINEERING_STANDARD.md` names
`.agents/skills/<name>/SKILL.md` (project) as the authoritative path.

To make the authority unambiguous when editing skill content, edit the project copy and, if
you also maintain the user-scope collection, re-sync it from
`/home/developer/invoiai-shared-skills` rather than editing two divergent copies by hand.

## 6. Discoverability evidence

Verification harness: `scripts/verify-skills.mjs` in this worktree. It imports the installed
loader (`loadSkillsFromDir`, `formatSkillsForPrompt`) from the FreePi dependency tree, resolves
`<agentDir>/skills` to `~/.free-pi/agent/skills`, applies the same nearest-ancestor trust rule
as `findNearestTrustEntry()`, and loads **project scope before user scope** so the name
collisions it reports are the ones FreePi actually resolves.

| Worktree | Trusted | Discoverable skills | Project-scope skills | Key frontend skills | Metadata warnings | Collisions (project wins) |
| --- | --- | --- | --- | --- | --- | --- |
| `/home/developer/invoiai-frontend-launch` | **no** (today) | **33** — user scope only | 0 | 20/20 | 0 | 0 |
| `/home/developer/invoiai-frontend-launch` | yes (simulated with `ASSUME_TRUST=1`) | **71** | 71 | 20/20 | 0 | 33 (all resolved to the project copy) |
| `/tmp/pc-v2-a` | yes (live session) | 71 | 71 | 20/20 | 0 | 33 |

Bundled FreePi skills are outside this count: free-pi-cli adds its own `skills/` (27) and
`skills-gated/create-video` (5) as `additionalSkillPaths`, so a live session sees 65 before
trust and 103 after it. Both totals were measured with the same loader.

Reproduce:

```bash
node scripts/verify-skills.mjs /home/developer/invoiai-frontend-launch
ASSUME_TRUST=1 node scripts/verify-skills.mjs /home/developer/invoiai-frontend-launch
```

Until the trust decision is recorded, the 71 project skills (32 vendored + 39 Matt Pocock) are
on disk but not loaded, and a frontend session silently falls back to the 33 user-scope copies.
That is the single blocking item in §7.

## 7. Trust status and the exact instructions to finish

`~/.free-pi/agent/trust.json` as of this verification:

```json
{
  "/home/developer/InvoiAI": true,
  "/home/developer/invoiai-platform-work-AP-v1/pc-v4-integrated-s10": false,
  "/home/developer/invoiai-platform-work-AP-v1/pc-v4-integrated-s11": true,
  "/tmp/pc-v2-a": true
}
```

`/home/developer/invoiai-frontend-launch` has **no entry**, so it is untrusted and its
`.agents/skills` is ignored. Trust was deliberately **not** written by an agent: it is a
security decision about code this folder can run, and it is a one-time human answer.

What runs from this folder once trusted (audited, nothing else executes on load):

| Path | Kind | Runs automatically? |
| --- | --- | --- |
| `.agents/skills/*/SKILL.md` | Markdown instructions | No — read on demand as text |
| `.agents/skills/git-guardrails-claude-code/scripts/block-dangerous-git.sh` | Claude Code hook script (not installed as a hook here) | No |
| `.agents/skills/diagnosing-bugs/scripts/hitl-loop.template.sh`, `wizard/template.sh`, `setup-ts-deep-modules/dependency-cruiser.config.cjs` | Templates / config samples | No |
| `scroll-craft/scripts/*.mjs`, `*.sh`; `ui-ux-pro-max/scripts/*.py`; `design-system/scripts/*`; `ui-styling/scripts/*.py`; `brand/scripts/*.cjs` | Skill helper scripts | No — only when a skill explicitly invokes them |
| `.pi/` | — | Absent in this worktree, so no project extensions, prompts or themes |

Grant trust, one of:

1. In a session whose working directory is the worktree, run `/trust` and pick "Trust".
2. Start FreePi there and answer the first-run prompt
   `This folder has project settings for Freepi (.pi/ or .agents/skills) … Trust this folder? [y/N]`
   with `y`.

```bash
cd /home/developer/invoiai-frontend-launch && npx free-pi-cli@latest
# then, inside the session: /trust
```

A **restart of the FreePi session is required after trusting** — skill discovery happens at
session start, so the current session keeps its 33-skill view.

## 8. On-demand loading verification

| Check | Method | Result |
| --- | --- | --- |
| Skill inventory count | `find … -name SKILL.md` | 33 shared / 32 vendored / 71 worktree dirs |
| Frontmatter validity (name + description rules, block scalars) | installed `loadSkillsFromDir()` | 0 warnings across all 33 and all 71 |
| Supporting resources | relative links extracted from every `SKILL.md` | 35 links, 0 missing in the shared collection |
| Prompt registration | installed `formatSkillsForPrompt()` | user scope: 30 visible entries / 15,755 bytes; trusted project: 45 visible entries / 22,341 bytes (3 skills are `disable-model-invocation`: `pick-ui-library`, `prototype`, `review-animations`) |
| Live on-demand load | a trusted session (`/tmp/pc-v2-a`) listed the skills in its system prompt and loaded `SKILL.md` by path with `read` | 71 discoverable, project copy winning on name collisions |
| Loader re-check, untrusted | `node scripts/verify-skills.mjs` | 33 discoverable, 0 project, 0 warnings, 0 collisions |
| Loader re-check, trusted | `ASSUME_TRUST=1 node scripts/verify-skills.mjs` | 71 discoverable (all project), 0 warnings, 33 collisions all won by the project copy |
| Required key skills | explicit presence check | 20/20 — `ui-ux-pro-max`, `design-system`, `ui-styling`, `emil-design-eng`, `scroll-craft`, `break-ui`, `karpathy-guidelines`, `ponytail`, `ponytail-review`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `writing-plans`, `executing-plans`, `animate`, `animation-performance`, `review-animations`, `pick-ui-library` |

Note on the three `disable-model-invocation` skills: they are loadable by explicit path
(`read .agents/skills/review-animations/SKILL.md`) and by naming them in a prompt, but they
are not advertised in the model's skill list. AGENTS.md routes to them explicitly for that
reason.

## 9. Adoption by FreePi 2

FreePi 2 does not clone skill content by hand and does not edit this worktree. Adopt the
foundation as a unit, from the canonical worktree:

```bash
# from the FreePi 2 worktree, at its root
SRC=/home/developer/invoiai-frontend-launch
cp -a "$SRC/.agents/skills/." .agents/skills/            # additive; keeps any local skills
cp "$SRC/docs/engineering/FRONTEND_ENGINEERING_STANDARD.md" docs/engineering/
cp "$SRC/docs/engineering/FRONTEND_SKILLS_REGISTER.md"      docs/engineering/
# then merge the "Frontend engineering foundation" section of AGENTS.md into the local one
```

Then trust the FreePi 2 worktree (`/trust`), restart the session, and run
`node scripts/verify-skills.mjs <free-pi-2-worktree>` expecting 33 discoverable (project dirs
`(none - not trusted)`) before trust and 71 discoverable after. Keep the file set identical to this one; divergence between
worktrees is what this register exists to prevent.

## 10. Updating the collection

1. Update the approved source `/home/developer/invoiai-shared-skills` (never edit
   `.agents/skills` in a worktree first).
2. Re-sync, keeping the `prototype` exclusion:
   `rsync -a --delete --exclude '__pycache__' --exclude 'prototype' /home/developer/invoiai-shared-skills/ .agents/skills/`
   — use `--delete` only for the 32 vendored names; never point `--delete` at a directory
   that also holds the Matt Pocock set.
3. Re-run both verification commands in §6 and update the tables here with the new date.

## 11. Known gaps (recorded, not blocking)

| Gap | Effect | Owner |
| --- | --- | --- |
| `docs/design/README.md` referenced by `AGENTS.md` does not exist in this worktree (`docs/design/` is absent). | Frontend tasks cannot read the design-references entry point the instructions require. | Product/design owner + FreePi 1 |
| Two dead relative links inside third-party Matt Pocock skills (`setup-ts-deep-modules` → `./src/packages/README.md`, `wayfinder` → `link`). | Cosmetic; those paths are illustrative examples in the upstream text. | Upstream `mattpocock/skills` |
| No `~/.free-pi/agent/skills` directory. | User scope works purely from `~/.agents/skills`; nothing to fix. | — |
| Skill content source provenance is not pinned for the shared collection (no lockfile equivalent to `skills-lock.json`). Upstreams observed in `/home/developer/invoiai-skills-staging`: `mattpocock`-independent set — `emilkowalski/skills` @ `a81dbca`, `obra/superpowers` @ `2ce8aa1`, `DietrichGebert/ponytail` @ `96608e0`, `nextlevelbuilder/ui-ux-pro-max-skill` @ `9a3f14f`, `multica-ai/andrej-karpathy-skills` @ `2c60614`, `nykooi1/vibe-wise` @ `eefb53d`, plus local `scroll-craft`. | Reproducibility relies on the shared directory, not on pinned commits. | FreePi 1 |
