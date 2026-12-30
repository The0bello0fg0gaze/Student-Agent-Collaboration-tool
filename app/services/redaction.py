import re
from typing import Any

# Ordered from most specific / multi-line to most generic so blocks are masked cleanly.
_SECRET_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # PEM private key blocks (RSA, EC, OPENSSH, PGP, generic)
    (
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
            re.DOTALL,
        ),
        "[REDACTED:PRIVATE_KEY]",
    ),
    # Connection strings with embedded credentials
    (
        re.compile(
            r"\b((?:postgres(?:ql)?|mysql|redis|rediss|mongodb(?:\+srv)?|amqp)://)"
            r"([^:\s/@]*):([^\s/@]+)@",
            re.IGNORECASE,
        ),
        r"\1\2:[REDACTED:CREDENTIALS]@",
    ),
    # Authorization / Bearer tokens
    (
        re.compile(r"\b(Bearer)\s+[A-Za-z0-9._\-+/=]{8,}", re.IGNORECASE),
        r"\1 [REDACTED:BEARER]",
    ),
    # Agentic Work Board tokens
    (
        re.compile(r"\bbrd_live_[A-Za-z0-9_\-]{12,}"),
        "[REDACTED:BOARD_TOKEN]",
    ),
    # xAI / Grok API keys
    (
        re.compile(r"\bxai-[A-Za-z0-9_\-]{20,}"),
        "[REDACTED:XAI_KEY]",
    ),
    # Google AI Studio / Cloud AQ. authorization keys
    (
        re.compile(r"\bAQ\.[A-Za-z0-9._\-]{20,}"),
        "[REDACTED:GOOGLE_AUTH_KEY]",
    ),
    # JWTs
    (
        re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b"),
        "[REDACTED:JWT]",
    ),
    # GitHub tokens
    (
        re.compile(r"\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b"),
        "[REDACTED:GITHUB_TOKEN]",
    ),
    # AWS access keys
    (
        re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
        "[REDACTED:AWS_KEY]",
    ),
    # Slack tokens
    (
        re.compile(r"\bxox[baprs]-[A-Za-z0-9\-]{10,}\b"),
        "[REDACTED:SLACK_TOKEN]",
    ),
    # Google API keys
    (
        re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}\b"),
        "[REDACTED:GOOGLE_KEY]",
    ),
    # Stripe keys
    (
        re.compile(r"\b[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}\b"),
        "[REDACTED:STRIPE_KEY]",
    ),
    # OpenAI / Anthropic / generic sk- keys
    (
        re.compile(r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}\b"),
        "[REDACTED:API_KEY]",
    ),
    # .env-style key=value or key: value assignments
    (
        re.compile(
            r"(?i)\b("
            r"(?:[A-Z0-9_]*_)?(?:API_KEY|SECRET_KEY|SECRET|ACCESS_KEY|AUTH_TOKEN|ACCESS_TOKEN|"
            r"REFRESH_TOKEN|TOKEN_PEPPER|PRIVATE_KEY|CLIENT_SECRET|PASSWORD|PASSWD|"
            r"DATABASE_URL|REDIS_URL|TOKEN)"
            r")\s*([:=])\s*(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)"
        ),
        r"\1\2[REDACTED:ENV_SECRET]",
    ),
]


def redact_text(value: str) -> tuple[str, int]:
    """Mask secrets in a single string. Returns `(sanitized_text, replacement_count)`."""
    if not value:
        return value, 0
    total = 0
    sanitized = value
    for pattern, replacement in _SECRET_PATTERNS:
        sanitized, count = pattern.subn(replacement, sanitized)
        total += count
    return sanitized, total


def redact_value(value: Any) -> tuple[Any, int]:
    """Recursively sanitize strings inside dicts/lists/tuples."""
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        total = 0
        out = []
        for item in value:
            cleaned, count = redact_value(item)
            out.append(cleaned)
            total += count
        return out, total
    if isinstance(value, tuple):
        total = 0
        out = []
        for item in value:
            cleaned, count = redact_value(item)
            out.append(cleaned)
            total += count
        return tuple(out), total
    if isinstance(value, dict):
        total = 0
        out_dict: dict[str, Any] = {}
        for k, v in value.items():
            cleaned, count = redact_value(v)
            out_dict[k] = cleaned
            total += count
        return out_dict, total
    return value, 0
