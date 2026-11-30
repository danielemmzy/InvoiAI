from app.core.config import get_settings


def test_runtime_can_select_an_isolated_env_file(monkeypatch, tmp_path):
    (tmp_path / ".env").write_text(
        "SUPABASE_URL=https://source-project.invalid\n",
        encoding="utf-8",
    )
    staging_file = tmp_path / ".env.staging.local"
    staging_file.write_text(
        "\n".join(
            [
                "SECRET_KEY=test-only-secret",
                "SUPABASE_URL=https://staging-project.invalid",
                "SUPABASE_ANON_KEY=staging-publishable-test-key",
                "SUPABASE_SERVICE_KEY=staging-server-only-test-key",
                "STRIPE_SECRET_KEY=sk_test_placeholder",
                "STRIPE_WEBHOOK_SECRET=whsec_placeholder",
            ]
        ),
        encoding="utf-8",
    )
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("INVOIA_ENV_FILE", str(staging_file))
    for key in (
        "SECRET_KEY",
        "SUPABASE_URL",
        "SUPABASE_ANON_KEY",
        "SUPABASE_SERVICE_KEY",
        "STRIPE_SECRET_KEY",
        "STRIPE_WEBHOOK_SECRET",
    ):
        monkeypatch.delenv(key, raising=False)

    get_settings.cache_clear()
    try:
        settings = get_settings()
        assert settings.supabase_url == "https://staging-project.invalid"
        assert settings.supabase_service_key == "staging-server-only-test-key"
    finally:
        get_settings.cache_clear()
