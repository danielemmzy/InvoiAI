# Dependency vulnerability scan — executed 2026-12-06 (session 22)

**Status: executed, and clean at the pinned versions below.** This document previously read "not
executed"; that is no longer true and no claim in it is inferred — every number here is the output of
a command run on the release machine.

## What was authorised and run

The owner authorised `pip-audit` (including installing it in an isolated temporary environment) and
`npm audit`, for this project's dependencies only.

```bash
# isolated scanner environment; the system Python and the project venv were not given a new tool
python3 -m venv /tmp/audit-venv
/tmp/audit-venv/bin/pip install --disable-pip-version-check "pip-audit"

# python (backend) — declares the runtime set
/tmp/audit-venv/bin/pip-audit -r backend/requirements.txt

# node (frontend)
cd frontend && npm audit
```

## Before the fix

| Ecosystem | Result |
|---|---|
| Python | **124 advisories across 17 packages** |
| Node | **20 vulnerabilities** — 2 critical, 10 high, 8 moderate |

The advisories that reached a money- or identity-bearing path in this application, and therefore
blocked the release:

| Package | Installed | Reachable in this application | Fixed in |
|---|---|---|---|
| `pyjwt` | 2.13.0 | verifies every Supabase JWT (`app/core/auth.py`) — key-confusion and `options`-mutation advisories | 2.15.0 |
| `starlette` | 1.2.1 | ASGI layer; `request.url` is rebuilt from the request path in the auth path | 1.3.1 |
| `pillow` | 12.2.0 | decodes **untrusted uploaded files** in `app/services/storage/file_inspection.py` | 13.0.0 |
| `cryptography` | 48.0.0 | `AESGCM` sealing of provider tokens (`app/services/token_service.py`) | 50.0.0 |
| `urllib3` | 2.7.0 | outbound provider and webhook HTTP | 2.8.0 |
| `next` (frontend) | 16.2.7 | routing/middleware for every authenticated page | 16.5.0 |

The remainder (`anyio`, `certifi`, `dnspython`, `fsspec`, `h2`, `hpack`, `httplib2`, `multidict`,
`oauthlib`, `pyasn1`, `pydantic-settings`, `setuptools`, `postcss`, `sharp`, `axios`, `cross-spawn`,
`brace-expansion`, `browserslist`, `follow-redirects`, `js-yaml`, `nanoid`, `source-map-js`, `zod`,
`minimatch`, `typescript-eslint`) were patched in the same pass because each had a fixed version
available and none required a source change.

## What changed

`backend/requirements.txt` — 17 pins raised:

```
anyio 4.13.0 → 4.14.2            hpack 4.1.0 → 4.2.0              pyasn1 0.6.3 → 0.6.5
certifi 2026.5.20 → 2026.10.18   httplib2 0.31.2 → 0.32.0         pydantic-settings 2.14.1 → 2.14.2
cryptography 48.0.0 → 50.0.0     multidict 6.7.1 → 6.9.1          PyJWT 2.13.0 → 2.15.0
dnspython 2.8.0 → 2.9.2          oauthlib 3.3.1 → 4.0.1           setuptools 83.0.0 → 84.1.0
fsspec 2026.4.0 → 2026.6.0       pillow 12.2.0 → 13.0.0           starlette 1.2.1 → 1.3.1
h2 4.3.0 → 4.4.1                                                  urllib3 2.7.0 → 2.8.0
```

`frontend/package.json` — `next` 16.2.7 → 16.5.0; `package-lock.json` regenerated. `npm audit fix`
resolved the remaining 17 advisories without a source change.

## After the fix

| Ecosystem | Command | Result |
|---|---|---|
| Python | `pip-audit -r backend/requirements.txt` | **No known vulnerabilities found** |
| Node | `npm audit` | `{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}` |

The Python scan was run **twice**: the first pass moved each package to the "fix version" the advisory
itself named, and the rescan showed that six of those numbers had already been superseded (for example
`pillow` 12.3.0 still carried 42 advisories, fixed in 13.0.0). The pins above are the versions that
made the scanner report zero, not the versions an advisory listed.

## Regression evidence

* `backend/tests/test_dependency_floor.py` (19) — the installed distributions and the pins in
  `requirements.txt` must both be at or above the scanned floors, so a stale virtualenv, a constraint
  file or a downgrade fails the suite instead of silently reverting the release to a vulnerable set.
* Full suite re-run after the upgrade: see `ACTIVE_WORK_CHECKPOINT.md` (session 22).
* Frontend: `next --version` → `16.5.0`. **No frontend build or test run was performed in this
  session** — the frontend is not part of the backend release candidate and its typecheck/build
  belongs to the frontend agent. The lockfile change is limited to dependency resolution.

## What this does not cover

* Container base-image packages (`backend/Dockerfile`): not scanned. A release that ships the image
  needs an image scan (`trivy`/`grype`) in CI — it is not available here and was not authorised.
* Transitive Python dependencies beyond `requirements.txt`: `pip-audit -r` resolves the full graph,
  so those are included in the result above.
* Future advisories published against these versions. The floor test bounds the *downgrade* case; an
  advisory published tomorrow is a new finding for the next scan, not a regression of this one.
