# V3 confidentiality incident — private authority extracts committed to the public repository

Status: **contained in the working candidate; historical exposure NOT resolved.**
Owner decision required before any history operation (see §5, §8).

This report deliberately contains no text from the authority documents. It names
paths, object ids and counts only.

## 1. Affected paths and commits

| Item | Value |
| --- | --- |
| Path | `.v3-authority/text/` — 315 plain-text extract files (`mp-001.txt` … `mp-315.txt`), 4.2 MB |
| Source of the extracts | text extraction of the private Product-Owner authority PDFs |
| Introducing commit | `abae516751e7971f5eaec7a032d5826053602036` — *feat(v3-integrations,reports): connection truth and reporting boundaries…*, 2026-12-24 20:49:43 +0100 |
| Commits touching the path | exactly one (`abae516`); `git log --all -- .v3-authority` returns no other commit |
| Successor that also carries them | `7d81e8a`, `98bb879b7fda238c5c40609833a9efea32090186` (both descend from `abae516`) |
| Published on the remote | yes — `origin/feat/v3-frontend-core` = `98bb879b7fda238c5c40609833a9efea32090186` |

The extracts reached the remote because `abae516` was committed without the files
being staged-inspected, then the branch was pushed at `98bb879`.

## 2. Affected branches

| Branch | Contains the blobs | Published |
| --- | --- | --- |
| `feat/v3-frontend-core` (local + `origin/`) | yes, from `abae516` onwards | yes |
| `main` (`origin/main` = `7e0c717`) | no | — |
| `feat/v3-frontend-particle1` (FreePi 3) | no | yes, unaffected |
| `feat/v3-frontend-workflows` (FreePi 2) | no | yes, unaffected |
| `feat/v3-supplier-reconciliation` (backend) | no | yes, unaffected |
| every other local or remote branch | no | — |

`git branch -a --contains abae516` returns only `feat/v3-frontend-core`.

## 3. Current repository visibility

`origin` is `https://github.com/danielemmzy/InvoiAI.git`, visibility **PUBLIC**
(`gh repo view --json visibility` → `PUBLIC`). The exposure is therefore public
as of the `98bb879` push on 2026-12-24. Branch `feat/v3-frontend-core` is a
feature branch; it has not been merged into `main`.

## 4. Other artefacts checked — no additional exposure found

| Location | Result |
| --- | --- |
| `docs/engineering/v3/V3_*.md` (registers) | no authority document text; board ids and route names only |
| tracked `visual-evidence/**` | FreePi 2 captures of the running app only; no authority board images |
| `frontend/**` sources and tests | no authority text; board ids referenced by name only |
| other worktrees (12) | none contain `.v3-authority` |
| untracked host paths `/home/developer/invoiai-v3-handoff/**` | private, outside the repository, correct storage |

`.v3-authority` is now the only known copied extract; the originals stay in
`/home/developer/invoiai-v3-handoff/authority/`.

## 5. Containment applied in this candidate

Committed in the containment commit on `feat/v3-frontend-core`:

- `.v3-authority/` removed from the index (`git rm -r --cached`) and the working
  copy moved to the private path
  `/home/developer/invoiai-v3-handoff/authority-extracts/.v3-authority/`.
- `.gitignore` gained a narrowly scoped rule for `.v3-authority/` with a comment
  naming the private storage location.
- The private authority pack itself (`/home/developer/invoiai-v3-handoff/authority/`)
  is unchanged; both PDFs still verify against `SHA256SUMS`.

**This removes the extracts from the current tree only. The blobs remain in the
history of `abae516`/`7d81e8a`/`98bb879` and on the public remote.** Removal by a
successor commit does not un-publish them.

## 6. Recommended immediate access containment (Product Owner decision)

Ranked, least destructive first:

1. **Reduce repository visibility to private** — one action, immediately ends
   anonymous access to the branch history, costs no history rewrite and does not
   disturb any worktree. Recommended as the first move.
2. Rotate or restrict the `origin` credential if its scope exceeds this repository.
3. Do not push any further commit touching `feat/v3-frontend-core` to the public
   remote until step 1 is done; hold local candidate commits until then.

## 7. Coordinated history-cleanup strategy (NOT executed — awaits authorization)

Rewriting public history is destructive and requires explicit Product Owner
authorization. Proposed, non-binding sequence once authorized:

1. Freeze FreePi 1 and FreePi 2 pushes to `feat/v3-frontend-core` and
   `feat/v3-frontend-workflows` for the duration of the window.
2. On a scratch clone, `git filter-repo --invert-paths --path .v3-authority`
   over `feat/v3-frontend-core` only. Every commit from `abae516` onward changes
   object id; `71c5781e…` and `95b30833…` are ancestors of `abae516` and keep
   their ids.
3. Re-verify: `git log --all -- .v3-authority` empty; tree at the rewritten tip is
   byte-identical to the pre-rewrite tip minus that path (`git diff --stat` shows
   the path only).
4. Force-push with `--force-with-lease` to the feature branch only, after the
   rewrite review. Never touch `main` and never run `git push --mirror`.
5. Ask GitHub to purge cached views of the old commits (support request) and
   assume any clone or fork of the old branch still holds the blobs.
6. Rebase FreePi 2's branch only if it ever carries `abae516` — it does not, so
   no coordination beyond the push freeze is needed.

Rollback: keep the pre-rewrite branch pointer in a private bundle
(`git bundle create /home/developer/invoiai-v3-handoff/pre-rewrite.bundle …`)
until the rewrite is verified; restore by resetting the branch to the recorded
original SHA.

## 8. Effects on active agent worktrees

- FreePi 1 (`/home/developer/invoiai-v3-freepi1`): its own worktree; unaffected by
  the containment commit other than the deleted extracts. Its `HEAD` moves
  forward normally.
- FreePi 2 (`/home/developer/invoiai-v3-freepi2`) and FreePi 3
  (`/home/developer/invoiai-v3-freepi3`): their branches do not contain `abae516`,
  so a rewrite of `feat/v3-frontend-core` will not move their base. No rebase is
  required for them.
- Backend (`/home/developer/invoiai-v3-backend`): independent branch, unaffected.
- A force-push of `feat/v3-frontend-core` would invalidate any local knowledge of
  that branch's old SHAs; the handoff registers must be updated with the new SHA
  in the same window.

## 9. Verification and rollback of the containment commit

Verification performed here:

```bash
git ls-files .v3-authority | wc -l        # 0
git check-ignore -v .v3-authority         # .gitignore rule matches
git log --diff-filter=A -- .v3-authority  # single historical commit abae516
test -f /home/developer/invoiai-v3-handoff/authority-extracts/.v3-authority/text/mp-001.txt
(cd /home/developer/invoiai-v3-handoff/authority && sha256sum -c SHA256SUMS)
```

Rollback of the containment commit: `git revert <containment sha>` restores the
tracked extracts only if the private copy is first copied back into the worktree;
no other change is coupled to it.
