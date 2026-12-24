# V3 exclusive ownership

Writer: Freebuff, takeover session 2026-12-24 (took over from Hermes after provider failure).
State: RELEASED — Freebuff implemented and verified the read-only canonical MVP, published commit `35acda5a2c946e6874fd00a6d4518375654180ba` to `origin/feat/v3-supplier-reconciliation`, and recorded this docs release checkpoint. The cooperative marker `/home/developer/invoiai-v3-handoff/evidence/v3-backend-owner.lock` is switched to RELEASED. No further source edits after this checkpoint. Hermes left the cooperative lock ACTIVE at 19:53 CET without a release. `/proc/*/cwd` enumeration found no Hermes, pytest, worker or other process using the backend worktree beyond this session and its parent shell. Takeover receipt: `/home/developer/invoiai-v3-handoff/evidence/freebuff-v3-takeover-20261224.md`. The cooperative marker `/home/developer/invoiai-v3-handoff/evidence/v3-backend-owner.lock` was replaced after recording that evidence.
Worktree: /home/developer/invoiai-v3-backend
Branch: feat/v3-supplier-reconciliation
Baseline: be57016018faab8b47f8b088525e8de148a4311e.

Exclusive edit scope: backend V3 additions, surgical route registration, V3 migration preparation (not executed), docs/engineering/v3 and uniquely named shared handoff contracts/evidence. No frontend code, other campaign worktree, database, preview or provider ownership acquired. No subagents, paid calls, live financial actions or deployment.

A cooperative filesystem owner marker at /home/developer/invoiai-v3-handoff/evidence/v3-backend-owner.lock is a coordination marker, not a kernel-enforced process lock. Another agent must not edit while ACTIVE. Rotation requires a durable checkpoint and explicit release; confirm actual writer cessation rather than trusting a stale status alone.

Active frontend agents coordinated only through published files/evidence; no subagents spawned. Original /home/developer/InvoiAI dirty state is not this campaign's edit scope.

Release boundary: no further source edits after final verification/checkpoint. A successor must read current diff, source manifest and all seven documents, and confirm the current writer is idle before replacing the released cooperative marker.
