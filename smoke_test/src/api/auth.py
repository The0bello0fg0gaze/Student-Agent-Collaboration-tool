def verify_token(token: str) -> bool:
    return token.startswith("brd_live_")
