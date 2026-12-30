import hashlib
import hmac
import secrets

TOKEN_PREFIX = "brd_live_"

TIER_MAX_SEATS: dict[str, int] = {
    "starter": 4,
    "pro": 6,
    "team": 12,
}


def generate_raw_token() -> str:
    """Generate a new cryptographically random bearer token (`brd_live_...`)."""
    return f"{TOKEN_PREFIX}{secrets.token_urlsafe(32)}"


def hash_token(raw_token: str, pepper: str) -> str:
    """Compute hex HMAC-SHA256 digest of a raw bearer token using the server pepper."""
    return hmac.new(
        pepper.encode("utf-8"),
        raw_token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def is_valid_token_format(raw_token: str) -> bool:
    return raw_token.startswith(TOKEN_PREFIX) and len(raw_token) >= len(TOKEN_PREFIX) + 16


def constant_time_equal(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode("utf-8"), right.encode("utf-8"))


def parse_bearer_token(authorization_header: str | None) -> str | None:
    if not authorization_header:
        return None
    parts = authorization_header.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    candidate = parts[1].strip()
    if not is_valid_token_format(candidate):
        return None
    return candidate
