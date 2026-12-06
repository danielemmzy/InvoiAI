"""Ticket 4 VPS storage checks, public-key canary and advisory retention.

No database access, private-key import, restore, or backup deletion.
"""

import argparse
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import dotenv_values

REPO = Path(__file__).resolve().parents[1]
DEFAULT_DIR = Path.home() / ".local/share/invoiai/backups/ticket4"
DEFAULT_CONFIG = Path.home() / ".config/invoiai/recovery/backup.env"
MIN_FREE = 2 * 1024**3
ESTIMATED_BYTES = 100 * 1024**2


def check_storage(root, planned_bytes=ESTIMATED_BYTES):
    if not root.is_absolute() or root.resolve() != root or root.is_relative_to(REPO):
        raise ValueError("Destination must be a non-symlink absolute path outside Git.")
    info = root.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Destination must be owned by the runner with mode 0700.")
    free = shutil.disk_usage(root).free
    if planned_bytes < 0 or free - planned_bytes < MIN_FREE:
        raise ValueError("Insufficient space to keep the 2 GiB free-space reserve.")
    return {"directory": str(root), "free_bytes": free, "planned_bytes": planned_bytes, "reserve_bytes": MIN_FREE}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def _store(path, data):
    # O_EXCL prevents overwriting prior evidence or following symlinks.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    dirfd = os.open(path.parent, os.O_DIRECTORY | os.O_RDONLY)
    try:
        os.fsync(dirfd)
    finally:
        os.close(dirfd)


def _read_private(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise ValueError("Recovery file must be a runner-owned regular 0600 file.")
    return path.read_bytes()


def _write_json(path, value):
    _store(path, (json.dumps(value, indent=2) + "\n").encode())


def encrypt(payload, public_key, fingerprint):
    key = public_key.read_bytes().strip()
    armor = re.fullmatch(rb"-----BEGIN PGP PUBLIC KEY BLOCK-----\s+[A-Za-z0-9+/=\s:.-]+-----END PGP PUBLIC KEY BLOCK-----", key)
    if not armor or len(key) > 65536:
        raise ValueError("Install a single ASCII-armored public key export, never a secret key.")
    with tempfile.TemporaryDirectory(prefix="ticket4-gpg-") as home:
        cmd = ["gpg", "--homedir", home, "--no-options", "--batch", "--no-tty"]

        def run(args, data):
            outcome = subprocess.run(cmd + args, input=data, capture_output=True, timeout=20)
            if outcome.returncode:
                raise ValueError("GPG could not validate the recipient or encrypt the canary.")
            return outcome.stdout

        packets = run(["--list-packets"], key)
        if b":secret key packet:" in packets or b":secret sub key packet:" in packets:
            raise ValueError("Secret key material is not allowed on the VPS.")
        records = run(["--with-colons", "--import-options", "show-only", "--dry-run", "--import"], key).splitlines()
        public = [record for record in records if record.startswith(b"pub:")]
        keys = [record.split(b":")[9].decode() for record in records if record.startswith(b"fpr:")]
        if len(public) != 1 or not keys or keys[0] != fingerprint:
            raise ValueError("Public key does not match the independently verified primary fingerprint.")
        run(["--import"], key)
        return run(["--trust-model", "always", "--cipher-algo", "AES256", "--recipient", fingerprint, "--encrypt"], payload)


def create_canary(root, public_key, fingerprint):
    check_storage(root)
    fingerprint = fingerprint.upper()
    if not re.fullmatch(r"(?:[A-F0-9]{40}|[A-F0-9]{64})", fingerprint):
        raise ValueError("Enter the independently verified public-key fingerprint.")
    # The plaintext is a disposable token, so the custodian can return it without a hash tool.
    token = "invoiai-canary-v1:" + secrets.token_hex(32)
    ciphertext = encrypt((token + "\n").encode(), public_key, fingerprint)
    if not ciphertext:
        raise ValueError("GPG returned an empty canary.")
    now = datetime.now(timezone.utc)
    id_ = now.strftime("canary-%Y%m%dT%H%M%SZ-") + secrets.token_hex(5)
    encrypted_path = root / (id_ + ".gpg")
    manifest_path = root / (id_ + ".json")
    _store(encrypted_path, ciphertext)
    # Store only commitments to the token and to its SHA-256, never the plaintext token.
    digest = sha256(token.encode())
    evidence = {"kind": "synthetic-canary", "created_at_utc": now.isoformat(), "ciphertext": encrypted_path.name,
                "ciphertext_sha256": sha256(ciphertext), "bytes": len(ciphertext), "recipient": fingerprint,
                "proof_commitment_token": digest, "proof_commitment_sha256": sha256(digest.encode())}
    retrieved = _read_private(encrypted_path)
    if sha256(retrieved) != evidence["ciphertext_sha256"]:
        raise ValueError("Canary ciphertext readback mismatch.")
    _write_json(manifest_path, evidence)
    public = {k: v for k, v in evidence.items() if not k.startswith("proof_commitment")}
    return {**public, "manifest": manifest_path.name}


def verify_canary(root, manifest, proof):
    check_storage(root, 0)
    if not re.fullmatch(r"canary-\d{8}T\d{6}Z-[a-f0-9]{10}\.json", manifest):
        raise ValueError("Expected a canary manifest filename, not a path.")
    manifest_path = root / manifest
    data = json.loads(_read_private(manifest_path))
    name = manifest_path.with_suffix(".gpg").name
    cipher = _read_private(root / name)
    if data["ciphertext"] != name or len(cipher) != data["bytes"] or sha256(cipher) != data["ciphertext_sha256"]:
        raise ValueError("Canary ciphertext mismatch.")
    proof = proof.strip()
    token_ok = hmac.compare_digest(sha256(proof.encode()), data["proof_commitment_token"])
    digest_ok = hmac.compare_digest(sha256(proof.lower().encode()), data["proof_commitment_sha256"])
    if not (token_ok or digest_ok):
        raise ValueError("Canary external decryption proof did not match.")
    receipt = {"manifest": manifest, "externally_decrypted": True, "verified_at_utc": datetime.now(timezone.utc).isoformat(),
               "ciphertext_sha256": data["ciphertext_sha256"], "recipient": data["recipient"]}
    receipt_path = manifest_path.with_suffix(".verified.json")
    if receipt_path.exists():
        prior = json.loads(_read_private(receipt_path))
        if any(prior.get(k) != receipt[k] for k in ("manifest", "ciphertext_sha256", "recipient", "externally_decrypted")):
            raise ValueError("Existing verification receipt does not match this canary.")
        return prior
    _write_json(receipt_path, receipt)
    return receipt


def retention_review(records, now):
    """Report old candidates only. Preserve the two newest verified copies and never delete."""
    dated = sorted(((datetime.fromisoformat(r["created_at_utc"]), r["id"], r["restore_verified"] is True) for r in records),
                   reverse=True)
    protected = {name for _, name, _ in [row for row in dated if row[2]][:2]}
    if not protected:
        return []
    return [name for created, name, _ in dated if name not in protected and now - created >= timedelta(days=35)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path)
    parser.add_argument("--config", default=DEFAULT_CONFIG, type=Path, help="Owner-only recovery defaults file")
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("check")
    make = sub.add_parser("create-canary")
    make.add_argument("--recipient", type=Path)
    make.add_argument("--fingerprint")
    verify = sub.add_parser("verify-canary")
    verify.add_argument("manifest")
    verify.add_argument("--proof-file", type=Path, required=True)
    review = sub.add_parser("retention-review")
    review.add_argument("inventory", type=Path)
    args = parser.parse_args()
    try:
        config = {}
        if args.config.is_file():
            info = args.config.stat()
            if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600 or args.config.is_symlink():
                raise ValueError("Recovery configuration must be a runner-owned 0600 regular file.")
            config = {k: v for k, v in dotenv_values(args.config, interpolate=False).items() if v}
        args.directory = args.directory or Path(config.get("INVOIA_BACKUP_DIR") or DEFAULT_DIR)
        if args.action == "check":
            result = check_storage(args.directory)
        elif args.action == "create-canary":
            recipient = args.recipient or Path(config.get("INVOIA_BACKUP_RECIPIENT", ""))
            fingerprint = args.fingerprint or config.get("INVOIA_BACKUP_GPG_FINGERPRINT")
            if not recipient or not fingerprint:
                raise ValueError("Set INVOIA_BACKUP_RECIPIENT and INVOIA_BACKUP_GPG_FINGERPRINT in the recovery config.")
            result = create_canary(args.directory, recipient, fingerprint)
        elif args.action == "verify-canary":
            result = verify_canary(args.directory, args.manifest, _read_private(args.proof_file).decode().strip())
        else:
            check_storage(args.directory, 0)
            result = {"manual_review_only": retention_review(json.loads(_read_private(args.inventory)), datetime.now(timezone.utc))}
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as err:
        print(f"BLOCKED: {err}" if type(err) is ValueError else "BLOCKED: storage, encryption or metadata check failed.")
        return 2
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
