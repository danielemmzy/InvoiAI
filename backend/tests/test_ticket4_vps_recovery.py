from datetime import datetime, timedelta, timezone
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

import pytest


def load_helper():
    path = Path(__file__).resolve().parents[2] / "scripts/ticket4_vps_recovery.py"
    assert path.is_file(), "The VPS recovery helper must exist"
    spec = spec_from_file_location("ticket4_vps_recovery", path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_destination_rejects_shared_permissions_and_low_space(tmp_path, monkeypatch):
    module = load_helper()
    root = tmp_path / "private"
    root.mkdir(mode=0o755)
    with pytest.raises(ValueError, match="0700"):
        module.check_storage(root)
    root.chmod(0o700)
    monkeypatch.setattr(module.shutil, "disk_usage", lambda _path: SimpleNamespace(free=2**20))
    with pytest.raises(ValueError, match="reserve"):
        module.check_storage(root)


def test_round_trip_manifest_rejects_corruption_and_requires_external_proof(tmp_path, monkeypatch):
    module = load_helper()
    root = tmp_path / "private"
    root.mkdir(mode=0o700)
    key = tmp_path / "recipient.asc"
    key.write_text("synthetic public key")
    captured = {}

    def fake_encrypt(payload, *_):
        captured["token"] = payload.decode().strip()
        return b"encrypted:" + payload

    monkeypatch.setattr(module, "encrypt", fake_encrypt)
    report = module.create_canary(root, key, "AA"*20)
    cipher = root / report["ciphertext"]
    assert cipher.stat().st_mode & 0o777 == 0o600
    assert (root / report["manifest"]).stat().st_mode & 0o777 == 0o600
    assert captured["token"].startswith("invoiai-canary-v1:")
    assert captured["token"] not in (root / report["manifest"]).read_text()
    with pytest.raises(ValueError, match="external decryption proof"):
        module.verify_canary(root, report["manifest"], "0" * 64)
    assert module.verify_canary(root, report["manifest"], captured["token"])["externally_decrypted"]
    assert module.verify_canary(root, report["manifest"], module.sha256(captured["token"].encode()))["externally_decrypted"]
    cipher.write_bytes(b"corrupt")
    with pytest.raises(ValueError, match="ciphertext mismatch"):
        module.verify_canary(root, report["manifest"], captured["token"])


def test_retention_reports_old_backups_without_deleting_or_listing_newest_verified(tmp_path):
    module = load_helper()
    now = datetime.now(timezone.utc)
    rows = [
        {"id": "only-verified", "created_at_utc": (now - timedelta(days=70)).isoformat(), "restore_verified": True},
        {"id": "old-unverified", "created_at_utc": (now - timedelta(days=60)).isoformat(), "restore_verified": False},
        {"id": "recent", "created_at_utc": now.isoformat(), "restore_verified": False},
    ]
    assert module.retention_review(rows, now) == ["old-unverified"]


def test_recovery_config_file_must_be_owner_only(tmp_path, monkeypatch):
    module = load_helper()
    config = tmp_path / "backup.env"
    config.write_text("INVOIA_BACKUP_GPG_FINGERPRINT=" + "AB" * 20 + "\n")
    config.chmod(0o644)
    monkeypatch.setattr("sys.argv", ["recovery", "--config", str(config), "check"])
    assert module.main() == 2
