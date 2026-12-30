from app.services.seats import seat_key
from tests.conftest import call_tool, create_room, mcp_rpc, mint_token


async def test_starter_seat_limit_enforced_uniformly(app, client) -> None:
    room = await create_room(client, "Starter Squad", plan_tier="starter", owner_name="owner")
    room_id = room["room"]["id"]
    assert room["room"]["max_seats"] == 4
    owner_tok = room["token"]

    # Mint 4 member tokens (5 total unique tokens including owner).
    members = []
    for name in ("m1", "m2", "m3", "m4"):
        members.append(await mint_token(client, room_id, owner_tok, name))

    # Occupy all 4 seats via /mcp (m1..m3 + owner = 4 active seats).
    active_tokens = [
        ("owner", room["token_id"], owner_tok),
        ("m1", members[0]["token_id"], members[0]["token"]),
        ("m2", members[1]["token_id"], members[1]["token"]),
        ("m3", members[2]["token_id"], members[2]["token"]),
    ]
    for _name, tid, tok in active_tokens:
        is_err, _ = await call_tool(client, tok, "board_snapshot", {})
        assert not is_err
        ttl = await app.state.redis.ttl(seat_key(room_id, tid))
        assert 0 < ttl <= 300

    # 5th unique token is rejected on /mcp with 429 SEAT_LIMIT_REACHED and lists occupants.
    fifth_tok = members[3]["token"]
    resp_mcp = await mcp_rpc(client, fifth_tok, "tools/list")
    assert resp_mcp.status_code == 429
    err = resp_mcp.json()["error"]
    assert err["code"] == "SEAT_LIMIT_REACHED"
    assert err["max_seats"] == 4
    occupants = {s["member_name"] for s in err["active_seats"]}
    assert occupants == {"owner", "m1", "m2", "m3"}

    # Uniform enforcement: 5th unique token is also rejected on REST /status.
    resp_rest = await client.get(
        f"/api/v1/rooms/{room_id}/status",
        headers={"Authorization": f"Bearer {fifth_tok}"},
    )
    assert resp_rest.status_code == 429
    assert resp_rest.json()["detail"]["error"]["code"] == "SEAT_LIMIT_REACHED"

    # Existing active token continues to work and refreshes its Redis TTL.
    await app.state.redis.expire(seat_key(room_id, members[0]["token_id"]), 10)
    is_err, _ = await call_tool(client, members[0]["token"], "board_snapshot", {})
    assert not is_err
    refreshed_ttl = await app.state.redis.ttl(seat_key(room_id, members[0]["token_id"]))
    assert refreshed_ttl > 200

    # Once an active token is revoked, the 5th token can connect.
    rev = await client.delete(
        f"/api/v1/rooms/{room_id}/tokens/{members[2]['token_id']}",
        headers={"Authorization": f"Bearer {owner_tok}"},
    )
    assert rev.status_code == 200
    is_err, _ = await call_tool(client, fifth_tok, "board_snapshot", {})
    assert not is_err
