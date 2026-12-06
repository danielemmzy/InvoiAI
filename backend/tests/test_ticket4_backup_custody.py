"""The offline inventory never mistakes the canary for a restorable backup."""

import argparse
import json

import pytest
from tests.test_ticket4_db_recovery_vault import load_recovery

STEM = "staging-20261203T171244Z-0123456789"
CANARY = "canary-20261203T110350Z-0123456789"


@pytest.fixture
def recovery(tmp_path):
    module = load_recovery()
    root = tmp_path / "backups"
    root.mkdir(mode=0o700)
    cipher = b"synthetic full backup ciphertext"
    archive_sha = module.sha256(b"synthetic plaintext")
    module._store(root / f"{STEM}.dump.gpg", cipher)
    module._write_json(root / f"{STEM}.json", {
        "kind": "staging-logical-backup", "target": "staging", "project": module.STAGING_REF,
        "created_at_utc": "2026-12-03T17:12:59+00:00", "ciphertext": f"{STEM}.dump.gpg",
        "ciphertext_sha256": module.sha256(cipher), "bytes": len(cipher), "plaintext_sha256": archive_sha,
        "ledger_rows": 17, "ledger_md5": "c" * 32, "archive_checked": True, "verified": True,
    })
    proof = root / f"{STEM}.restore-attempt-01234567.json"
    module._write_json(proof, {
        "project": module.STAGING_REF, "ciphertext": f"{STEM}.dump.gpg", "archive_sha256": archive_sha,
        "ledger_rows": 17, "catalog_verified": True, "restore_exit": 0, "catalog_delta": [],
        "extra_delta": [], "owners_and_acl_omitted": False,
        "local_server_stopped": True, "private_cluster_cleaned": True,
    })
    return module, root, proof, archive_sha


def test_status_hashes_files_and_keeps_canary_and_restore_checks_separate(recovery):
    module, root, proof, _ = recovery
    cipher = b"synthetic canary ciphertext"
    module._store(root / f"{CANARY}.gpg", cipher)
    module._write_json(root / f"{CANARY}.json", {
        "kind": "synthetic-canary", "ciphertext": f"{CANARY}.gpg", "bytes": len(cipher),
        "recipient": "test-recipient", "ciphertext_sha256": module.sha256(cipher),
    })
    module._write_json(root / f"{CANARY}.verified.json", {
        "manifest": f"{CANARY}.json", "externally_decrypted": True,
        "recipient": "test-recipient", "ciphertext_sha256": module.sha256(cipher),
    })
    (root / "unexpected-link.json").symlink_to(proof)
    report = module.cmd_status(argparse.Namespace(directory=root))
    files = {item["file"]: item for item in report["artifacts"]}
    assert set(files) == {path.name for path in root.iterdir()}
    assert files[proof.name]["sha256"] == module.sha256(proof.read_bytes())
    assert files[proof.name]["size_bytes"] == proof.stat().st_size
    assert files["unexpected-link.json"]["sha256"] is None
    assert report["canaries"][0]["externally_decrypted"] is True
    backup, = report["backups"]
    assert backup["ciphertext_intact"] and backup["strict_restore_verified"]
    assert backup["custodian_decryption_attested"] is False


@pytest.mark.parametrize("drift", [None, "hash", "ciphertext", "restore"])
def test_only_matching_custodian_attestation_can_be_recorded(recovery, drift):
    module, root, proof, archive_sha = recovery
    if drift == "hash":
        archive_sha = "0" * 64
    elif drift == "ciphertext":
        (root / f"{STEM}.dump.gpg").write_bytes(b"corrupt")
    elif drift == "restore":
        data = json.loads(proof.read_bytes())
        data["archive_sha256"] = "0" * 64
        proof.write_text(json.dumps(data))
    args = argparse.Namespace(directory=root, manifest=f"{STEM}.json", custodian_sha256=archive_sha)
    receipt_path = root / f"{STEM}.full-decryption.json"
    if drift:
        with pytest.raises(module.Blocked):
            module.cmd_record_decryption(args)
        assert not receipt_path.exists()
        return
    receipt = module.cmd_record_decryption(args)
    before = receipt_path.read_bytes()
    assert receipt["kind"] == "custodian-full-decryption-attestation"
    assert receipt["restore_evidence"] == proof.name
    assert module.cmd_record_decryption(args) == receipt
    assert receipt_path.read_bytes() == before
    report = module.cmd_status(argparse.Namespace(directory=root))
    assert report["backups"][0]["custodian_decryption_attested"] is True
    proof.write_text("{}")
    report = module.cmd_status(argparse.Namespace(directory=root))
    assert report["backups"][0]["custodian_decryption_attested"] is False
