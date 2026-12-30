from app.config import Settings
from app.main import create_app
from app.services.seats import seat_key
from tests.conftest import call_tool, create_room, mcp_rpc, mint_token


async def test_revoked_token_rejected_and_seat_freed(app, client) -> None:
    room = await create_room(client, "Revocation Room", owner_name="owner")
    room_id = room["room"]["id"]
    owner_tok = room["token"]
    member = await mint_token(client, room_id, owner_tok, "alice", role="member")
    alice_tok = member["token"]
    alice_tid = member["token_id"]

    # Member works before revocation and occupies a Redis seat key.
    is_err, _ = await call_tool(client, alice_tok, "board_snapshot", {})
    assert not is_err
    assert await app.state.redis.exists(seat_key(room_id, alice_tid)) == 1

    # Member cannot revoke tokens.
    resp = await client.delete(
        f"/api/v1/rooms/{room_id}/tokens/{alice_tid}",
        headers={"Authorization": f"Bearer {alice_tok}"},
    )
    assert resp.status_code == 403

    # Owner revokes member token -> Redis seat is released immediately.
    resp = await client.delete(
        f"/api/v1/rooms/{room_id}/tokens/{alice_tid}",
        headers={"Authorization": f"Bearer {owner_tok}"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["seat_released"] is True
    assert await app.state.redis.exists(seat_key(room_id, alice_tid)) == 0

    # Revoked token is rejected on both REST and /mcp.
    rest_resp = await client.get(
        f"/api/v1/rooms/{room_id}/status",
        headers={"Authorization": f"Bearer {alice_tok}"},
    )
    assert rest_resp.status_code == 401

    mcp_resp = await mcp_rpc(client, alice_tok, "tools/list")
    assert mcp_resp.status_code == 401


async def test_bootstrap_key_env_guard(migrated_test_db: str, clean_state: None) -> None:
    import httpx

    from tests.conftest import TEST_MIGRATION_URL, TEST_PEPPER, TEST_REDIS_URL

    guarded_settings = Settings(
        app_env="test",
        database_url=migrated_test_db,
        database_migration_url=TEST_MIGRATION_URL,
        redis_url=TEST_REDIS_URL,
        token_pepper=TEST_PEPPER,
        admin_bootstrap_key="super-secret-bootstrap-key",
    )
    guarded_app = create_app(guarded_settings)
    async with guarded_app.router.lifespan_context(guarded_app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guarded_app),
            base_url="http://testserver",
        ) as ac:
            r_missing = await ac.post(
                "/api/v1/rooms",
                json={"name": "Blocked", "plan_tier": "starter"},
            )
            assert r_missing.status_code == 401

            r_wrong = await ac.post(
                "/api/v1/rooms",
                json={"name": "Blocked", "plan_tier": "starter"},
                headers={"X-Admin-Key": "wrong"},
            )
            assert r_wrong.status_code == 401

            r_ok = await ac.post(
                "/api/v1/rooms",
                json={"name": "Allowed", "plan_tier": "pro"},
                headers={"X-Admin-Key": "super-secret-bootstrap-key"},
            )
            assert r_ok.status_code == 201
            assert r_ok.json()["room"]["max_seats"] == 6
