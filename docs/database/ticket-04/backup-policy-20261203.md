# Ticket 4 staging backup policy — December 3, 2026

Later update: [staging cutover](staging-cutover-20261203.md#recovery-gate-closed) records successful full-file decryption, independent hash readback and authorized plaintext cleanup. Pending verification labels below describe the original inventory observation, not the current gate.

Scope: staging project `woobcttpojvnegwnheds` only. The VPS directory is `/home/developer/.local/share/invoiai/backups/ticket4` (`0700`; artifacts `0600`). No off-site/cloud destination, scheduled job, or pruning has been enabled by this checkpoint. The local ciphertext protects against loss of the hosted database, not loss or compromise of this VPS.

## When to create, reuse, and review

- Inventory first: `.venv/bin/python scripts/ticket4_db_recovery.py status` is offline and read-only. Count the two archive types separately: canaries qualify the recipient path, not database recovery. A successful encryption/readback is not a successful decryption or restore.
- Before significant schema or data changes (migration batches, destructive changes, or bulk updates/backfills), require an adequate recovery point. Reuse an existing full backup when ciphertext hash/size, exact staging identity, the pre-change ledger/catalog and relevant preservation baseline still match and there have been no intervening material data changes. Aggregate counts alone cannot detect row edits; quiesce staging writers for cutover and stop if relevant freshness cannot be established. If the recovery point is suitable but decryption attestation is missing, verify that file, not a new dump. Stop and record the reason if a new pre-change backup is actually necessary.
- Routine reads, tests, dry runs, checksum passes, retries and catalog checks do not trigger backups. Once scheduled operations are enabled, check daily at 03:00 UTC and take at most one scheduled snapshot when no qualifying encrypted full snapshot was taken in the preceding 24 hours; a qualifying pre-change backup can satisfy the schedule. A scheduled snapshot is not automatically cutover-ready.
- Review retention every Monday at 03:30 UTC. Keep at least 35 days of encrypted snapshots and protect the two newest fully recovery-verified copies (or the sole verified copy). Retain backups and evidence tied to an open migration or incident. Treat 35-day candidates as advisory only. No automatic deletion; existing backups, canaries and restore evidence remain preserved. Review the existing 2 GiB free-space floor and planned archive size before writing anything. Do not silently evict files when capacity is low.

## Existing inventory and selected recovery point

All 12 files below were re-read on December 3, 2026. Times are UTC file modification times; both full ciphertext sizes and SHA-256 values match their respective manifests. The live read-only preflight confirmed the 17-row version/name/SQL fingerprint `5bba0e2ca12ddefcf45786b99ad6ea42`; the manifests' separate version-only digest `3391fd558278e502e676f0b98adb4946` matched as well. All 15 catalog sections and 11 finance preservation counts matched the earlier native snapshot. No backup or mutation was needed for that check.

| Artifact | UTC | Bytes | SHA-256 | Purpose / observed verification |
| --- | --- | ---: | --- | --- |
| `canary-20261203T110350Z-3ff4a33e7d.gpg` | 11:03:50 | 238 | `fc6d357703c0d9436d5b6b1454c442e47384e1be9d58e87f17928444c304142d` | Synthetic token; custodian decrypted it at 11:23:05. Not a database backup. |
| `canary-20261203T110350Z-3ff4a33e7d.json` | 11:03:50 | 506 | `67a278a24eafa13c32a4fa82442820303aca5b70734c141017bc040eebb137d0` | Canary manifest; ciphertext matched. |
| `canary-20261203T110350Z-3ff4a33e7d.verified.json` | 11:23:05 | 299 | `fae6198ddb40606a7778d57dceb0c1ca39bcad79f32352b0c147a854248241da` | Canary-only external decryption receipt; hashes and recipient binding match. |
| `staging-20261203T120212Z-b915e40d4b.dump.gpg` | 12:02:27 | 211264 | `04e91c6792014e59c03fcafabf7fade285102c5b8cffad454a18fd96143dae6f` | Earlier full ciphertext; intact. Strict restore and recipient decryption not evidenced in this directory. |
| `staging-20261203T120212Z-b915e40d4b.json` | 12:02:27 | 1587 | `afa6f2f310fbd62018d1e8afc1f53fe02f662e0ad3127a6c9f696e9d49441978` | Earlier full-backup manifest; predecessor versions match. |
| `staging-20261203T171244Z-b513467cb8.dump.gpg` | 17:12:59 | 211264 | `225f07e241f1959067fbf88de76bb58b3ad92fd23ff1a13ed2dc05b5ee09ee75` | Selected full ciphertext; intact. Full recipient decryption pending. |
| `staging-20261203T171244Z-b513467cb8.json` | 17:12:59 | 1677 | `af3dc27d93c02b654918c26bda36f22930a13e1b87d6977748e10b2111417817` | Selected manifest; full archive listing/read passed and baseline matches. |
| `staging-20261203T171244Z-b513467cb8.restore-attempt.json` | 17:17:57 | 624 | `49fda9af6eb6b20d867d18c6d85cff029d6242e8d325a8aba7a57a593d540bb0` | Initial extension-related restore failure. |
| `staging-20261203T171244Z-b513467cb8.restore-attempt-a23d5b71.json` | 17:19:12 | 1533 | `747d4f217a9b5a8c0c366f5a790c05b8a7ed3aae3c8ea4b0f40d998e470befbe` | Restore exit zero; public-function and Auth/Storage/Vault metadata differences. |
| `staging-20261203T171244Z-b513467cb8.restore-attempt-10c3ca99.json` | 17:20:55 | 13894 | `45486712f7a5887a5134719b802fa27f8721975c41117dd7ab8f9912f0a86c50` | Restore exit zero; extension owner and managed-relation differences remained. |
| `staging-20261203T171244Z-b513467cb8.restore-attempt-ebbec569.json` | 17:24:43 | 2083 | `e51508263de90311687d5cba6f9c7f15ebad575615c1b9b529e0c7c5f3a5e5a7` | Restore exit zero; comparison still differed on ordering of public-function entries. |
| `staging-20261203T171244Z-b513467cb8.restore-attempt-b8964c22.json` | 17:25:17 | 2092 | `4d34e51a24eccbd786c59ce5598c48f8816ba97014bd7995e12dbf7583da1116` | Strict isolated Supabase PG17.12 restore of the original archive passed with zero catalog differences; not a decryption receipt. |

## Complete the selected file's recovery verification

1. Copy only `staging-20261203T171244Z-b513467cb8.dump.gpg` to the custodian's approved device and verify its ciphertext SHA-256 above. Use the already-installed PGPony key. Do not generate or re-import a key for this check.
2. Decrypt the full file as binary and compute the SHA-256 of the resulting archive, not the ciphertext or text rendered from it. If the existing device can only display text, stop and use an approved custodian-held binary-capable decryption path; do not transfer the private key/passphrase or plaintext archive to the VPS or chat. Expected archive digest: `faf30e5850661bddd424bdcf9a127a7a132b7c6cd52411c232a1f0213f755e2d`.
3. Have the custodian explicitly confirm that they decrypted this specific ciphertext and provide the digest they computed. After that confirmation only, use `scripts/ticket4_db_recovery.py record-decryption staging-20261203T171244Z-b513467cb8.json --custodian-sha256 <CUSTODIAN_COMPUTED_SHA256>` with the repo's Python. This binds the custodian's report to the on-disk ciphertext, manifest and successful isolated restore report, without overwriting existing evidence. The command records attestation; the command itself cannot prove that the private key was used. Never populate it from the expected hash alone.
4. Confirm `custodian_decryption_attested: true` for the selected full backup with `status`. A digest match ties the decrypted file to the exact archive already restored locally; do not take or restore a different archive merely to repeat that proof. Reconfirm current staging identity and absence of baseline drift right before applying the already-approved package. Never apply while the recovery gate is open. See [authorized rollout checkpoint](authorized-rollout-checkpoint-20261203.md) for the staging and migration constraints.

## Independent Ticket 4 progress

The hosted matrix now tests revocation through the caller API rather than invoking provider logout as a substitute. Its 24-case offline plan separately prepares the old refresh-token and old access-token observations for logout and password reset. The runner was not executed against staging: fixture approval, runtime credentials and post-apply checks remain prerequisites. Local full PG17 suite: 2,021 passed, one opt-in hosted skip; focused recovery/hosted-plan/Auth sweep: 49 passed.
