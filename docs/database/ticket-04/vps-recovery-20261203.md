# Ticket 4 — VPS backup and offline recovery handoff

**VPS destination approved. Native staging access and synchronized snapshot verified. No actual staging backup, restore or 31-file rehearsal yet.** This supersedes the R2/S3 setup proposal in `recovery-access-and-closure-20261203.md`. Do not create or use cloud storage for this recovery.

## Verified on December 3, 2026

- `backend/.env.staging.local` is a runner-owned `0600` file. It held a bare staging URI, not a dotenv assignment. The dedicated preflight now accepts a single bare URI without rewriting the file; all existing hostname, database, role, port, TLS and ledger safeguards still apply. The generic/source env was never read for this connection. The URI and password did not appear in argv, application output or evidence.
- The first native direct connection stopped at certificate verification with the system trust store. Retrieved the public Supabase Root 2021 CA from Supabase CLI v3.1.0, installed the public certificate in `/home/developer/.config/invoiai/recovery/supabase-root-2021.pem`, used it explicitly, and kept `sslmode=verify-full` throughout. Public CA DER SHA-256: `807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa`; PEM SHA-256: `700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`. No database SSL policy was changed. [1][2]
- Native direct connection: TLS with certificate and hostname validation, staging `woobcttpojvnegwnheds`, PostgreSQL `17.12`, a read-only repeatable-read transaction, and the 17-row ledger fingerprint `5bba0e2ca12ddefcf45786b99ad6ea42`. A second native TLS connection successfully imported the first session's exported snapshot and read 17 ledger rows. Both transactions rolled back. This proves native snapshot support, not dump privilege/coverage or a completed backup. The staging MCP independently matched project/version/ledger and reported 35,100,339 bytes (33.47 MiB).
- Rechecked actual storage: `/dev/sda1` ext4, mounted on `/`; `/var/backups` and the runner home resolve to that same volume. At 10:19 UTC `df -hP` reported 96 GiB total, 12 GiB used and 85 GiB available; the byte-level check reported 90,890,379,264 bytes available. Free inodes: 12,701,054. `/boot` is a separate mount, not a backup destination. `/var/backups` is root-owned; the runner cannot create the preferred path there and noninteractive sudo was unavailable. Created `/home/developer/.local/share/invoiai/backups/ticket4`, owned by `developer`, mode `0700`, outside Git. Destination check reported 90,890,334,208 bytes free with 100 MiB initial planned size and a 2 GiB floor. No actual archive was written.

## Canary and backup retention controls

`scripts/ticket4_vps_recovery.py check` validates the path, owner, mode and free space. Before an actual archive, budget from the measured snapshot plus headroom; refuse an undersized reservation and stop if available capacity could fall below the floor. No automatic pruning or overwrite. The helper uses exclusive `0600` output files, UTC times, SHA-256 of ciphertext, and file/directory synchronization. Its 35-day retention review is advisory: it returns no candidates when no backup has been restore-verified and excludes the two newest verified backups, including the sole verified backup if only one exists. Review the inventory and retention manually; do not schedule deletions. The script does not dump PostgreSQL or certify a database restore.

## Recovery recipient and canary (installed)

The custodian installed an ASCII-armored OpenPGP **public** key at `/home/developer/.config/invoiai/recovery/invoiai-backup-public.asc` (regular file, owner `developer`, `0600`, 624 bytes, one armor block, no secret-key packets). Full primary fingerprint:

`5A6A47F2C58D8251D640AE197218FDB5A3223BE3`

Ed25519 primary (capabilities `scESC`, created 2026-12-03, expires 2028-12-02), with one Cv25519 encryption subkey `84AE84CB05D1F6A071426D64669E8A75E91D6834`. Import into a clean temporary keyring reported exactly one primary key and no secret material; `--recipient 5A6A…3BE3 … --encrypt` succeeded in batch mode. Message encryption resolves to the subkey, which is the expected behaviour. The VPS holds no private key and no passphrase.

Recovery defaults live in `/home/developer/.config/invoiai/recovery/backup.env` (`0600`): `INVOIA_BACKUP_GPG_FINGERPRINT`, `INVOIA_BACKUP_RECIPIENT`, `INVOIA_BACKUP_DIR`. The helper rejects a config file that is not a runner-owned `0600` regular file.

Canary created at 11:03:50 UTC: `canary-20261203T110350Z-3ff4a33e7d.gpg`, 238 bytes, ciphertext SHA-256 `fc6d357703c0d9436d5b6b1454c442e47384e1be9d58e87f17928444c304142d`, encrypted to subkey `669E…6834`, with manifest `canary-20261203T110350Z-3ff4a33e7d.json`. The plaintext is a disposable `invoiai-canary-v1:<random>` token; only its SHA-256 and the SHA-256 of that digest are stored, never the token itself. Both stored files are `0600` and were re-read and hashed after writing. **The canary is not yet verified: external decryption has not been performed.**

**Verified 11:23:05 UTC, December 3, 2026.** The custodian decrypted the ciphertext on an iPhone with PGPony and confirmed the primary fingerprint. The returned `invoiai-canary-v1:` token matched the stored commitment, and the ciphertext SHA-256 still matched `fc6d3577…4142d`. Receipt: `canary-20261203T110350Z-3ff4a33e7d.verified.json` (`externally_decrypted: true`). The recovery channel is proven end to end: public-key encryption here, private-key decryption held only by the custodian. The staging archive, restore and rehearsal remain not started.

Remaining custodian steps (no key or passphrase is requested):

1. Copy `canary-20261203T110350Z-3ff4a33e7d.gpg` from the VPS, for example `scp <user>@<vps>:/home/developer/.local/share/invoiai/backups/ticket4/canary-20261203T110350Z-3ff4a33e7d.gpg .`, and confirm it matches the ciphertext SHA-256 above.
2. Decrypt it on the custodian's own device with the private key.
3. Return either the decrypted token line (`invoiai-canary-v1:…`, no hash tool required) or its SHA-256. Then run `.venv/bin/python scripts/ticket4_vps_recovery.py verify-canary canary-20261203T110350Z-3ff4a33e7d.json --proof-file <OWNER_ONLY_PROOF_PATH>`; it accepts the token or the 64-hex digest of the token and writes a `.verified.json` receipt. Never place the private key on the VPS.

## iPhone (PGPony) canary decryption

PGPony keeps the private key on the device, so this is the intended custodian path.[3][5]

1. Get the ciphertext onto the iPhone: AirDrop the `.gpg` file, or save it in the Files app under **On My iPhone**. Do not rename it.
2. Import the private key if it is not already present: open PGPony → **Keyring** tab → **+** → import/restore the backup, or use the **Exchange** tab import field. Confirm the fingerprint matches `5A6A47F2C58D8251D640AE197218FDB5A3223BE3` on screen before decrypting.
3. In **Files**, tap the `.gpg` file once → **Share** → choose **PGPony**. PGPony opens its **Decrypt** tab with *Choose Encrypted File* already filled. (Alternatively open PGPony → **Decrypt** → **Choose Encrypted File**.)
4. Tap **Decrypt**, then enter the private-key passphrase when prompted. The plaintext is a single line beginning `invoiai-canary-v1:`.
5. Copy that line and send it back here, or hash it: iOS has no built-in SHA-256 in Files, so use a hash utility app (or the Shortcuts **Hash** action if your iOS build has it) on the text and send the 64-character hex digest. The token line is sufficient and avoids installing anything.

Either response is verified against a stored commitment; the token is disposable and reveals nothing about the backup key.

## Recovery gate and rehearsal

Only after the real canary passes: record a fresh staging snapshot baseline and export scoped schema/data/Auth/Storage database objects and allowed roles (without role passwords). Encrypt streams before any persistent write; verify both subprocess exit statuses, checksum the files after readback and reject partial output. Capture sizes, UTC times, snapshot, exclusions and role/extension dependencies. Keep the actual archive decrypt step on the custodian side or an approved isolated machine outside the VPS where the custodian can use their key. Restore into compatible isolated Supabase PostgreSQL 17.12 with outbound services disabled; compare catalog, ACLs, data, Auth and Storage metadata, extension versions and original ledger. Logical archives do not cover Storage object bodies or hosted Auth configuration. Stock PG17.12 tooling is installed and exercised; a compatible vendor restore is not yet demonstrated. Do not import data into live staging to test rollback. After a successful restore, rehearse exactly the 31 files in the permanent inventory and only then consider authorized live staging rollout. [4]

The VPS copy is independent of the hosted database but **not** protection against loss, compromise or disk failure of this VPS. Optional: after verification the custodian can keep a second copy of the encrypted archives and checksum manifests on an offline drive outside the VPS, with the recovery key/passphrase kept separately. No Cloudflare, paid infrastructure, hosted writes or Git publication occurred.

Local verification: 19 focused preflight/VPS tests passed, including wrong recipient-proof response, modified ciphertext, storage permissions, low space and retention coverage. The full PG17.12-backed backend suite passed 1,923 with one opt-in hosted HTTP test skipped. Test fixtures cover the canary wrapper, not external decryption of a canary encrypted to the custodian's actual key. No database recovery or rehearsal can be inferred from these tests.

[1] https://supabase.com/docs/guides/platform/ssl-enforcement
[2] https://github.com/supabase/cli/blob/v3.1.0/apps/cli/src/command-internal/supabase-ca-templates/prod-ca-2021.ts
[3] https://www.gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html
[4] https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
[5] https://pgpony.app/guides/decrypt-pgp-message.php
