# Backend contracts — start here

`frontend-handoff.md` is the index for the PC frontend agent: what is in this folder, the source
fingerprint, the version-conflict rules, the permission names, the pagination rules, the retry
verdict and the acceptance evidence that backs each claim.

The rest of this file describes the generated inventory specifically.

# Backend contract inventory

`backend-contract-inventory.json` is generated from the application itself
(`app.openapi()`), so it describes what the backend actually serves rather than what a
document claims. It is the machine-readable half of the frontend contract matrix: the
frontend branch (`feat/stitch-frontend-integration`) is not present in this clone, so this
file is produced for an independent comparison rather than edited against it.

Regenerate after any route or schema change:

```bash
cd backend
INVOIA_ENV_FILE=.env.test PYTHONPATH=. ../.venv/bin/python - <<'PY'
import json
from app.main import app
json.dump(app.openapi(), open("/tmp/openapi.json", "w"), indent=1, sort_keys=True)
PY
```

Then rebuild the inventory with the same script recorded in the session checkpoint
(`docs/engineering/ACTIVE_WORK_CHECKPOINT.md`, session 16). The commit-worthy artifact is the
inventory, not the raw OpenAPI dump (the dump is ~1 MB and changes on every docstring edit).

Contents per operation:

| Field | Meaning |
|---|---|
| `method`, `path` | the served route |
| `operation_id` | the FastAPI name, stable across renames of the path parameter |
| `tags` | the router group, which is how the UI groups screens |
| `parameters` | query/header/path parameters with their required flag |
| `request_body` | the request schema reference, or the primitive type |
| `responses` | status code → response schema reference |
| `security` | the declared security requirement (bearer token where present) |

## Comparison procedure

1. For every screen the frontend calls, find its operation by `method` + `path`.
2. Compare the request fields the client sends against `request_body` and the parameters.
3. Compare the fields the client reads against the response schema in
   `backend/app/schemas/`.
4. Record a mismatch as a contract finding in the ticket that owns the screen; do not edit
   either side from here.

## Known client-visible change in this release candidate

`GET /api/v2/documents/{document_id}/intelligence` and the document routes publish
`file_url: string | null`. The column is nullable in the deployed schema (INV-F67), so a
client must tolerate `null`; it previously could not, because the response model required a
string and a row with a NULL `file_url` was unreadable.

Counts at generation time: 173 paths, 205 operations, 123 schemas.
