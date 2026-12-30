from app.services.redaction import redact_text, redact_value


def test_redact_common_provider_keys() -> None:
    samples = [
        ("OpenAI sk-proj-1234567890abcdefghijklmnop", "sk-proj-1234567890"),
        ("Anthropic sk-ant-api03-1234567890abcdefghijklmnop", "sk-ant-api03-"),
        ("GitHub ghp_1234567890abcdefghijklmnopqrstuv", "ghp_1234567890"),
        ("AWS AKIAIOSFODNN7EXAMPLE", "AKIAIOSFODNN7EXAMPLE"),
        ("Slack xoxb-1234567890-1234567890-abcdefgh", "xoxb-1234567890"),
        ("Google AIzaSyA1234567890abcdefghijklmnopqrstu", "AIzaSyA1234567890"),
        ("xAI " + "xai-" + "1234567890abcdefghijklmnop", "xai-" + "1234567890"),
        ("GoogleAQ " + "AQ." + "1234567890abcdefghijklmnop", "AQ." + "1234567890"),
        ("Stripe " + "sk" + "_live_" + "51AbCdEfGhIjKlMnOpQrStUv", "sk" + "_live_" + "51AbCdEf"),
        ("Board brd_live_abcdefghijklmnopqrstuvwxyz012345", "brd_live_abcdef"),
    ]
    for text, secret_fragment in samples:
        sanitized, count = redact_text(text)
        assert count >= 1, f"Expected redaction for: {text}"
        assert secret_fragment not in sanitized
        assert "[REDACTED:" in sanitized


def test_redact_bearer_jwt_and_private_key() -> None:
    raw = (
        "Authorization: Bearer supersecret_bearer_token_12345\n"
        "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U\n"
        "-----BEGIN RSA PRIVATE KEY-----\n"
        "MIIEowIBAAKCAQEAtestkeymaterial\n"
        "-----END RSA PRIVATE KEY-----"
    )
    sanitized, count = redact_text(raw)
    assert count >= 3
    assert "supersecret_bearer_token_12345" not in sanitized
    assert "eyJhbGciOiJIUzI1NiJ9" not in sanitized
    assert "MIIEowIBAAKCAQEAtestkeymaterial" not in sanitized
    assert "[REDACTED:PRIVATE_KEY]" in sanitized


def test_redact_env_secrets_and_connection_urls() -> None:
    payload = {
        "note": (
            "Set API_KEY=my_super_secret_value and "
            "DB_PASSWORD='another-secret-value' and "
            "postgres://admin:s3cr3tpass@db.internal:5432/prod"
        ),
        "wip_ref": "DATABASE_URL=postgresql://user:pass@host/db",
        "files_touched": ["app/config.py", ".env"],
    }
    cleaned, count = redact_value(payload)
    assert count >= 3
    assert "my_super_secret_value" not in cleaned["note"]
    assert "another-secret-value" not in cleaned["note"]
    assert "s3cr3tpass" not in cleaned["note"]
    assert "user:pass@host" not in cleaned["wip_ref"]
    assert cleaned["files_touched"] == ["app/config.py", ".env"]
    assert "API_KEY=[REDACTED:ENV_SECRET]" in cleaned["note"]


def test_leaves_normal_notes_intact() -> None:
    note = "Refactored auth middleware to validate UUID room scoping and updated unit tests."
    sanitized, count = redact_text(note)
    assert count == 0
    assert sanitized == note
