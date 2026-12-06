# Frontend contract handoff

The nine files in this directory are the backend's contract with the frontend. They are **generated**
from the served application (`backend/scripts/generate_contract_package.py`) and verified against it
(`backend/tests/test_contract_documentation.py`): a served route, error code or ERP state that is not
documented fails the suite.

| File | What it is |
|---|---|
| `README.md` | how the package is produced and what each file answers |
| `openapi.json` | the OpenAPI schema, with `servers` stripped |
| `backend-contract-inventory.json` | machine-readable route/operation/schema inventory |
| `contract-manifest.json` | counts, source fingerprint, migration digest, file hashes |
| `upload-contract.md` | upload, replay, batch, duplicate and refusal behaviour |
| `erp-sync-contract.md` | ERP sync states, retry eligibility matrix, refusal codes |
| `error-codes.md` | every error code the API can return |
| `financial-amounts.md` | how money is represented at the HTTP boundary (normative) |
| `frontend-handoff.md` | the workflow-state contract and the client-visible surfaces |

## Current package

| Item | Value |
|---|---|
| Source fingerprint | `34ed176a307351761f7afd8258a27561408328dd2efbf5b821732d0ddb8b6726` |
| Paths / operations / schemas | 173 / 205 / 123 |
| Migration digest referenced | `31:32700e64acb313f4b0593ffe638527068f6d0b67156ea1137a856f36f0e3bcc6` |

## How to hand it over

**Current bundle — session 21, 2026-12-06**

| Field | Value |
|---|---|
| Path (build machine) | `/tmp/invoiai-contracts-20261206.tar.gz` |
| Bytes | `57,108` |
| Files | `10` |
| SHA-256 | `a168d5f1f0e79368970faa9c37362079d6c0d2b2fa37af9c288830cd6661bf49` |
| Surface | 174 paths / 206 operations / 123 schemas |
| Source fingerprint | `f64c90016a5c970f57c20489b059698aba289d3232689fd6fdecb954fdc0c060` |

Build it, and rebuild it after any contract change, on the machine that holds the release candidate:

```bash
cd backend
python scripts/bundle_frontend_contracts.py --out /tmp/invoiai-contracts.tar.gz
```

It writes a gzipped tar containing exactly the nine files above plus `HANDOFF.json` (hashes, source
fingerprint, counts) and prints the archive's own SHA-256. It **refuses to build** if any file
contains something that looks like a credential, a connection string or an email address, and it
regenerates the package first so a stale manifest cannot leave the repository.

Transfer options, in order of preference:

1. **Owner-approved file transfer** of the single archive (it is ~50 KB and contains no credentials,
   no environment values, no customer data, no database dump).
2. **A published release path**: add `docs/engineering/contracts/` to the release-candidate copy in
   `RELEASE_SOURCE_PLAN.md` §1, so the frontend agent clones/tags it. This is the same owner approval
   that publishes the backend source.
3. **A read-only page**: publish the human-readable `.md` files as a static site if the design agent
   needs to browse them; the JSON files should travel as files.

The recipient can verify what they received:

```bash
tar xzf invoiai-contracts.tar.gz
python - <<'PY'
import hashlib, json, pathlib
root = pathlib.Path("invoiai-contracts")
manifest = json.loads((root / "HANDOFF.json").read_text())
for name, expected in manifest["files"].items():
    actual = hashlib.sha256((root / name).read_bytes()).hexdigest()
    print(("ok   " if actual == expected else "DIFF ") + name)
PY
```

## What is deliberately not in the bundle

Environment files, credentials, tokens, database dumps, test artifacts, backend source other than the
invoice of routes/schemas, and any other agent's in-progress work. If the frontend needs something
that is not here, it is a contract change and should be requested as one — not copied out of the
backend.


## Downloading it from Windows (CMD)

The bundle is on the release machine `vmi3802125` at
`/tmp/invoiai-contracts-20261206.tar.gz` (`developer@77.216.156.170`). Pick the first command your
machine supports; all three are Windows `cmd.exe` syntax, no PowerShell needed.

**1. `scp` — OpenSSH client, included with Windows 10/11**

```bat
mkdir "%USERPROFILE%\Downloads\invoiai-contracts"
scp developer@77.216.156.170:/tmp/invoiai-contracts-20261206.tar.gz "%USERPROFILE%\Downloads\invoiai-contracts\"
```

**2. `pscp` — PuTTY (if `ssh` is not installed)**

```bat
pscp developer@77.216.156.170:/tmp/invoiai-contracts-20261206.tar.gz "%USERPROFILE%\Downloads\invoiai-contracts\invoiai-contracts-20261206.tar.gz"
```

**3. `curl` — only if the release owner has published the file over HTTPS**

```bat
curl.exe -fL -o "%USERPROFILE%\Downloads\invoiai-contracts\invoiai-contracts-20261206.tar.gz" https://<published-url>/invoiai-contracts-20261206.tar.gz
```

### Verify it arrived intact

```bat
certutil -hashfile "%USERPROFILE%\Downloads\invoiai-contracts\invoiai-contracts-20261206.tar.gz" SHA256
```

The output must be exactly:

```
a168d5f1f0e79368970faa9c37362079d6c0d2b2fa37af9c288830cd6661bf49
```

Expected size: `57,108` bytes. If the hash differs, the file is truncated or was modified in transit —
delete it and download again; do not open it.

### Unpack

```bat
cd /d "%USERPROFILE%\Downloads\invoiai-contracts"
tar -xf invoiai-contracts-20261206.tar.gz
dir
```

`tar` ships with Windows 10 (1803+) and 11. The archive is **not** encrypted and contains **no**
credentials: `HANDOFF.json`, `contract-manifest.json`, `openapi.json`, the error-code and financial
contracts, the upload/ERP contracts and the README. If your extractor asks for a password, the file is
not this bundle.
