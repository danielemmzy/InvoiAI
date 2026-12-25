# V3 exclusive ownership

## Current state — Batch V3-2 closure, 2026-12-25

Writer: **Freebuff** (successor to the interrupted OpenCode batch V3-2 session).
Worktree: `/home/developer/invoiai-v3-backend` · Branch: `feat/v3-supplier-reconciliation`.
Baseline: `be57016018faab8b47f8b088525e8de148a4311e` (published `release/rc-20261206`).

### Ownership transfer

| Field | Value |
|---|---|
| Previous writer | Freebuff (OpenCode batch V3-2 session), marker `ACTIVE` from 2026-12-24T19:33:53Z |
| Previous writer state | Provider allowance exhausted; no writer process found |
| New writer | Freebuff, successor session |
| Transfer time | 2026-12-25T01:20Z (approximate; see evidence) |
| Recovered source identity | `e94c8022254a964d2445acdb458ce550d00ca288` plus uncommitted Batch V3-2 work |
| Process inspection | `/proc/*/cwd` enumeration plus `ss -ltnp`: no OpenCode/Hermes/pytest writer in this worktree; only the shared preview API and unrelated MCP servers |
| Ownership status | Freebuff ACTIVE for this session, then RELEASED after the publication checkpoint |

OpenCode's uncommitted work was preserved, not reset: `backend/app/services/reconciliation/store.py`
(+12), `backend/app/services/reconciliation/workflows.py` (+540), 358 test lines, and the three
untracked documents `V3_BATCH2_PROPOSALS.md`, `V3_BATCH2_FRONTEND_INTEGRATION.md`,
`backend/tests/test_v3_batch2_closure.py`.

### Exclusive edit scope

Backend V3 additions, surgical route registration, `docs/engineering/v3`, uniquely named shared
handoff contracts and evidence. No frontend code, other campaign worktree, database, preview or
provider ownership was acquired. No subagent, paid call, live financial action, deployment or
migration was performed. `backend/migrations/` gained no file (parity stays 113).

### Coordination

The cooperative marker `/home/developer/invoiai-v3-handoff/evidence/v3-backend-owner.lock` is a
coordination file, not a kernel lock. Another agent must not edit this worktree while it reads
`ACTIVE`. Rotation requires a durable checkpoint and an explicit release, plus confirmation that
the previous writer process has stopped.

Frontend agents were coordinated only through published files and evidence. Hermes and OpenCode
remain standby; no subagents were launched.

### Release boundary

Source edits stop at the publication checkpoint recorded in
`/home/developer/invoiai-v3-handoff/evidence/freebuff-v3-final-closure-20261225.md`. A successor
must read the current diff, the source identity and all V3 documents, and confirm the current
writer is idle before claiming the marker.

Independent acceptance is retained by Kevin. No production readiness is claimed.
