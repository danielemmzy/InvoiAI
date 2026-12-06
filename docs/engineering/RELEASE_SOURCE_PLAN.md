# Release source plan — what a deployment needs, and the CI gap (INV-F39)

The VPS working tree is **not** a commit: 579 changed paths belong to several agents. This document
states exactly what a staging deployment consists of, what cannot be reconstructed from the
repository today, and the precise changes needed to close the gap. Nothing here is committed,
pushed or published.

## 1. What must ship

| Item | Path | Why it is required |
|---|---|---|
| Application | `backend/app/**` (534 Python files) | the API and the workers |
| Dependency lock | `backend/requirements.txt` | reproducible, and scanned: these pins are the vulnerability-free set (`DEPENDENCY_SCAN_STATUS.md`) |
| Runtime config contract | `backend/.env.example`, `docs/engineering/RUNTIME_CONFIGURATION.md` | names/format of every setting, no values |
| Migrations | `backend/migrations/**` (113 files; **35 pending**) | schema changes |
| Migration ledger procedure | `docs/database/ticket-03/staging-readiness-package-20261206.md` + the two runbook SQL files + `backend/scripts/migration_package.py` | the operator must run the reviewed bytes, not improvised SQL |
| Baseline schema artifact | see §2 | the migration directory alone cannot create the schema |
| Test evidence | `backend/tests/**` (290 Python files) | the evidence a reviewer is asked to trust |
| Contract package | `docs/engineering/contracts/**` (11 files) | what the frontend builds against |
| Container/deploy descriptors | `backend/Dockerfile`, `docker-compose.yml` | image build and local shape |

Must **not** ship: any `.env*` with values, `*.dump`/`*.backup` database files, `.scratch/`,
generated ticket files, `__pycache__`, test artefacts, or another agent's in-progress files that are
not part of this release candidate.

## 2. The gap: a fresh install cannot be built from the migrations alone

The migration directory starts at `20260926_industry_standard_org_approval_controls.sql`, and its
very first statement is `CREATE TABLE public.organization_roles … REFERENCES public.organizations(id)`
— it assumes a base schema that **no migration in the repository creates**. Verified by inspection
of the earliest files: they `ALTER` `public.organizations`, `public.org_members` and
`public.documents` rather than creating them.

Consequence: restoring an empty database and applying `backend/migrations/*` fails at the first
file. A fresh install needs the **base schema** as an artefact, and the current authoritative base is
the schema-only export `20261205T220147Z`, SHA-256 `f7dfda4fb6810453b6bdf621a45a7591405bf593cdacbabcd41594a9fa1a04ab`
(schema only, no rows, `--no-comments`).

### Options, in order of cost

| Option | What it means | Risk |
|---|---|---|
| **A. Ship the schema-only baseline artefact** (recommended) | publish the dump alongside the release; a fresh install = restore baseline, then apply the 31 pending files | it is a hosted-schema export; publishing needs owner approval. It contains no rows |
| B. Reconstruct the base schema from migrations | write a `00000_base_schema.sql` that creates the 93 baseline tables, then re-verify that the chain still applies on top | large, error-prone, and duplicates the authority that already exists |
| C. Accept that a fresh install needs the artefact and document it | what happens today, silently | the first environment built without the artefact fails in a way that looks like a bug in the migrations |

Recommendation: **A**, with B as a later cleanup.

## 3. The CI gap

`.github/workflows/backend-ci.yml` runs lint and the full pytest suite on a clean checkout. In CI the
authoritative suites **skip** (no rehearsal environment), so CI proves the unit/integration layer and
nothing about the schema chain. It also cannot cover this working tree at all, because the tree is
unpublished: a green CI run on `main` says nothing about the code on the VPS.

The exact missing job is a fresh-install verification. It is prepared, not applied, because it
changes CI for every agent:

```yaml
  fresh-install:
    name: Fresh install (baseline + migration chain)
    runs-on: ubuntu-24.04
    needs: [backend]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version-file: backend/.python-version }
      - name: Install PostgreSQL 17 client + server
        run: |
          sudo apt-get update
          sudo apt-get install -y --no-install-recommends postgresql-17
      - name: Restore the baseline schema artefact
        env: { BASELINE_DUMP_URL: "${{ secrets.INVOIA_BASELINE_DUMP_URL }}" }
        run: |
          test -n "$BASELINE_DUMP_URL" || { echo "::error::baseline artefact secret missing"; exit 1; }
          curl -fsSL "$BASELINE_DUMP_URL" -o /tmp/baseline.dump
          echo "f7dfda4fb6810453b6bdf621a45a7591405bf593cdacbabcd41594a9fa1a04ab  /tmp/baseline.dump" \
            | sha256sum -c -
      - name: Apply baseline then the migration package
        run: |
          python backend/scripts/migration_package.py verify \
            --out /tmp/pkg \
            --manifest docs/database/ticket-03/migration-package-20261206.json
          bash backend/tests/support/fresh_install_check.sh /tmp/baseline.dump /tmp/pkg
```

`backend/tests/support/fresh_install_check.sh` is the local equivalent of that job and can be run
now (it is what the rehearsal environment already does by hand):

```bash
bash backend/tests/support/fresh_install_check.sh "$INVOIA_REHEARSAL_DUMP" /tmp/pkg
```

It restores the dump into a scratch database, applies the payloads in order, checks the ledger has
exactly the 35 expected rows, and asserts the object counts (`97` tables, `1722` columns, `299`
functions) — the same numbers the authoritative template produces.

## 4. Publication — exact procedure and file list

### 4.1 The release paths (nothing else)

Every path below is copied as-is; none is edited during publication.

| # | Path | Content |
|---|---|---|
| 1 | `backend/app/` | 534 Python files |
| 2 | `backend/requirements.txt` | the scanned, vulnerability-free pins |
| 3 | `backend/migrations/` | 113 SQL files, of which 35 are pending |
| 4 | `backend/scripts/` | 10 files (`migration_package.py`, `generate_contract_package.py`, `bundle_frontend_contracts.py`, …) |
| 5 | `backend/tests/` | 290 Python files, 7 support files, `fixtures/` |
| 6 | `backend/.env.example`, `backend/.python-version`, `backend/Dockerfile`, `docker-compose.yml` | runtime shape, no values |
| 7 | `docs/engineering/contracts/` | 11 contract files |
| 8 | `docs/database/ticket-03/` | manifest, preflight, postflight, readiness package, baseline note |
| 9 | `docs/engineering/*.md` (explicit allow-list below) | approval package, workstream status, decisions, dependency scan, runtime configuration, this plan, checkpoint, findings |
| 10 | `frontend/package.json`, `frontend/package-lock.json` | the audited dependency set (no source change) |
| 11 | `docs/engineering/contracts/HANDOFF.md` + the sanitised bundle | the transfer to the frontend agents |

**Never included:** any `.env*` containing values, `*.dump` / `*.backup`, `.scratch/`, generated
ticket files, `__pycache__`/`.pytest_cache`, `node_modules/`, logs, or any path this release does not
own. The repository has ~600 changed paths from several agents; publication is a selective copy.

### 4.2 The procedure (the owner pushes; the agent does not)

```bash
# 0. Preconditions
git -C /home/developer/InvoiAI rev-parse --abbrev-ref HEAD      # expected: feat/backend-implementation-cloud

# 1. A clean worktree for the release, so no other agent's work is swept in
git -C /home/developer/InvoiAI worktree add /tmp/rc-20261206 -b release/rc-20261206 HEAD
cd /tmp/rc-20261206

# 2. Copy exactly §4.1
for p in backend/app backend/requirements.txt backend/migrations backend/scripts backend/tests \
         backend/.env.example backend/.python-version backend/Dockerfile docker-compose.yml \
         docs/engineering/contracts docs/database/ticket-03 \
         frontend/package.json frontend/package-lock.json; do
  mkdir -p "$(dirname "$p")"
  rsync -a --exclude '__pycache__' --exclude '.pytest_cache' \
        "/home/developer/InvoiAI/$p" "$(dirname "$p")/"
done
for f in FINAL_APPROVAL_PACKAGE.md WORKSTREAM_STATUS.md OWNER_DECISIONS_20261206.md \
         DEPENDENCY_SCAN_STATUS.md RUNTIME_CONFIGURATION.md RELEASE_SOURCE_PLAN.md \
         ACTIVE_WORK_CHECKPOINT.md FINDINGS_REGISTER_20261204.md; do
  cp "/home/developer/InvoiAI/docs/engineering/$f" docs/engineering/
done

# 3. Prove the copy is what was tested, and carries no secret or dump
python3 backend/scripts/release_fingerprint.py            # prints app / tests / migrations / scripts
git status --porcelain | grep -Ei '\.env($|\.)|\.dump|\.backup|\.scratch' \
  && { echo "REFUSING: a secret or dump path is in the release"; exit 1; } \
  || echo "no secret or dump paths"

# 4. Commit and tag — only after approval names the digests
git add -A
git -c user.name="$OWNER" commit -m "release: invoiai backend rc 2026-12-06 (35 migrations)"
git tag -a rc-20261206 -m "package digest c362bfcf…; app <app-fp>; tests <tests-fp>"

# 5. Publish
git push origin release/rc-20261206 && git push origin rc-20261206

# 6. Clean up; the original working tree is untouched
cd /home/developer/InvoiAI && git worktree remove /tmp/rc-20261206
```

The fingerprints printed in step 3 must equal the ones in `FINAL_APPROVAL_PACKAGE.md` §1. If they do
not, the copy differs from what was tested and publication stops there.

### 4.3 What approval has to say

> Publish tag `rc-20261206` from `feat/backend-implementation-cloud`, containing §4.1 only, with
> `backend/app` fingerprint `<app>`, `backend/tests` fingerprint `<tests>`, and migration package
> digest `c362bfcfa071e357490c820c7c95428f632ea6fb9713eaba3067b4e8f991feb9`.

Until that sentence exists in writing, nothing is committed, tagged or pushed.

## 4b. Previous publication text (kept for history)

1. A release branch or tag containing **only** the release-candidate paths from §1 — not the whole
   working tree, which carries other agents' unfinished work.
2. Owner approval naming the source fingerprint (`a730e2b4…` for `backend/app`, `5e3e4077…` for
   `backend/tests`) and the package digest (`32700e64…`).
3. Publication method, in order of preference: a protected tag pushed by the repository owner; a
   `git bundle` handed over out-of-band; an archive (`git archive`) of the release paths with hashes.
   Whichever is used, the recipient must be able to recompute §1's fingerprints.

**Owner approval required:** "publish release candidate `<tag>` containing paths §1, having
fingerprints `<app>`, `<tests>` and package digest `<digest>`". Nothing is pushed before that.

Do not discard, stash, reset or overwrite other agents' work: publication is a *copy* of the release
paths (a worktree/tag/archive), never a rewrite of the working tree.
