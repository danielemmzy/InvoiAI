# Custodian handoff — full-archive decryption attestation

**Archive:** `staging-20261203T194531Z-073a743009.dump.gpg`
**Expected decrypted archive SHA-256:** `40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34`
**Recovery key fingerprint:** `5A6A47F2C58D8251D640AE197218FDB5A3223BE3`

OpenPGP packet inspection of the ciphertext shows it is encrypted to the
custodian's ECDH encryption subkey `669E8A75E91D6834` (subkey fingerprint
`84AE84CB05D1F6A071426D64669E8A75E91D6834`) under that primary key, so the
already-qualified PGPony key is the correct one.

The ciphertext, manifest and a strict isolated restore already passed on the
VPS. The only outstanding item is the custodian's independent confirmation that
this specific ciphertext decrypts to that archive. No private key, passphrase or
plaintext archive may be sent to the VPS or chat.

## Custodian steps (PGPony on the approved device)

1. Obtain only `staging-20261203T194531Z-073a743009.dump.gpg` (234 606 bytes)
   from the owner-only backup directory. Before decrypting, confirm its
   SHA-256 is
   `f3e22ee9630bb76e90825df7c036c02d2f6f2796896bcdd1c43a4aa6d75c3676`.
2. In PGPony, decrypt that file with the existing InvoiAI staging recovery key
   (fingerprint above). Do not generate or import a new key for this check.
3. Save the result as a **binary** file. It is a PostgreSQL custom-format
   archive; the first bytes are `PGDMP`. Do not open it as text, convert it, or
   re-encrypt it.
4. Compute SHA-256 over the decrypted file bytes with a local hash tool.
5. Confirm the result equals
   `40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34`.
6. Return only the computed hash and the confirmation below. Do not attach the
   decrypted archive.

## Confirmation to return

> Confirmed: I decrypted `staging-20261203T194531Z-073a743009.dump.gpg`
> (ciphertext SHA-256 `f3e22ee9…c3676`) with the existing InvoiAI recovery key
> `5A6A47F2…3BE3` on <UTC date/time>. SHA-256 of the decrypted archive is
> `40473b22…dad34`. No private key, passphrase or plaintext archive was
> transferred.

If the computed hash differs, stop and report the mismatch. Do not retry,
re-encrypt or overwrite the stored ciphertext.

## What the VPS does after confirmation

Only after the custodian reports the matching hash:

```sh
.venv/bin/python scripts/ticket4_db_recovery.py record-decryption \
  staging-20261203T194531Z-073a743009.json \
  --custodian-sha256 40473b22ff45a73b9a22154327c63e203f8711cefcf4a332429ad27ba45dad34
.venv/bin/python scripts/ticket4_db_recovery.py status
```

`status` must then show `custodian_decryption_attested: true` for this manifest.
`record-decryption` binds the reported digest to the on-disk ciphertext, the
manifest and the strict restore report
`staging-20261203T194531Z-073a743009.restore-attempt-6852754d.json`
(SHA-256 `db2bae8028cad8e8693c0c735c1a84badb8fca477e51071f51b600394ebc599d`).
It cannot itself prove the private key was used, which is why the custodian's
explicit confirmation is required. Never populate the receipt from the expected
hash alone.

## Plaintext limitation and safe alternative

The strict restore needs the archive plaintext, but it does **not** need the
custodian to upload it. The VPS already produced the plaintext with `pg_dump`,
verified it against the manifest, and completed the strict restore locally with
the exact Supabase PG17.12 runtime. The custodian therefore only decrypts and
hashes on their own device; no plaintext crosses to the VPS.
