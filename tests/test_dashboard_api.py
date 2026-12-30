import httpx
import pytest

from tests.conftest import call_tool, create_room, mint_token


@pytest.mark.asyncio
async def test_me_endpoint_and_invalid_token(client: httpx.AsyncClient) -> None:
    room = await create_room(client, "Dashboard Room", plan_tier="pro", owner_name="alice")
    room_id = room["room"]["id"]
    owner_token = room["token"]

    me_resp = await client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert me_resp.status_code == 200
    me = me_resp.json()
    assert me["room_id"] == room_id
    assert me["member_name"] == "alice"
    assert me["role"] == "owner"
    assert me["plan_tier"] == "pro"
    assert me["max_seats"] == 6

    bad_resp = await client.get(
        "/api/v1/me",
        headers={"Authorization": "Bearer brd_live_invalidtoken000000000000"},
    )
    assert bad_resp.status_code == 401


@pytest.mark.asyncio
async def test_tasks_crud_redaction_and_rls_isolation(client: httpx.AsyncClient) -> None:
    room_a = await create_room(client, "Room A", plan_tier="starter", owner_name="alice")
    room_b = await create_room(client, "Room B", plan_tier="starter", owner_name="carol")
    rid_a = room_a["room"]["id"]
    tok_a = room_a["token"]
    tok_b = room_b["token"]
    bob = await mint_token(client, rid_a, tok_a, "bob", role="member")
    tok_bob = bob["token"]

    secret_val = "xai-" + "9999999999abcdefghijklmnop"
    create_resp = await client.post(
        f"/api/v1/rooms/{rid_a}/tasks",
        headers={"Authorization": f"Bearer {tok_bob}"},
        json={
            "title": "Refactor auth middleware",
            "repo": "acme/api",
            "branch": "feat/auth",
            "contracts": ["AuthAPI:v2"],
            "summary": f"Investigating key {secret_val}",
        },
    )
    assert create_resp.status_code == 201
    task = create_resp.json()
    task_id = task["id"]
    assert secret_val not in task["summary"]
    assert "[REDACTED:XAI_KEY]" in task["summary"]

    # List with filter
    list_resp = await client.get(
        f"/api/v1/rooms/{rid_a}/tasks?repo=acme/api&status=todo",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) == 1
    assert items[0]["id"] == task_id

    # Cross-tenant isolation
    cross_resp = await client.get(
        f"/api/v1/rooms/{rid_a}/tasks",
        headers={"Authorization": f"Bearer {tok_b}"},
    )
    assert cross_resp.status_code == 403

    # Patch status
    patch_resp = await client.patch(
        f"/api/v1/rooms/{rid_a}/tasks/{task_id}",
        headers={"Authorization": f"Bearer {tok_bob}"},
        json={"status": "in_review", "assignee": "bob"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["status"] == "in_review"
    assert patch_resp.json()["assignee"] == "bob"

    # Member cannot delete; owner can
    del_member = await client.delete(
        f"/api/v1/rooms/{rid_a}/tasks/{task_id}",
        headers={"Authorization": f"Bearer {tok_bob}"},
    )
    assert del_member.status_code == 403

    del_owner = await client.delete(
        f"/api/v1/rooms/{rid_a}/tasks/{task_id}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert del_owner.status_code == 204


@pytest.mark.asyncio
async def test_tokens_events_conflicts_and_cors(client: httpx.AsyncClient) -> None:
    room = await create_room(client, "Atlas Room", plan_tier="team", owner_name="alice")
    rid = room["room"]["id"]
    owner_tok = room["token"]
    bob = await mint_token(client, rid, owner_tok, "bob", role="member")
    bob_tok = bob["token"]

    # Member forbidden from listing room tokens
    mem_tok_resp = await client.get(
        f"/api/v1/rooms/{rid}/tokens",
        headers={"Authorization": f"Bearer {bob_tok}"},
    )
    assert mem_tok_resp.status_code == 403

    # Owner gets token metadata WITHOUT token_hash
    own_tok_resp = await client.get(
        f"/api/v1/rooms/{rid}/tokens",
        headers={"Authorization": f"Bearer {owner_tok}"},
    )
    assert own_tok_resp.status_code == 200
    toks = own_tok_resp.json()
    assert len(toks) == 2
    for row in toks:
        assert "token_hash" not in row
        assert "token" not in row

    # Create two tasks and overlapping leases via MCP
    t1 = (
        await client.post(
            f"/api/v1/rooms/{rid}/tasks",
            headers={"Authorization": f"Bearer {owner_tok}"},
            json={"title": "Auth middleware", "repo": "acme/api", "contracts": ["AuthAPI:v2"]},
        )
    ).json()["id"]
    t2 = (
        await client.post(
            f"/api/v1/rooms/{rid}/tasks",
            headers={"Authorization": f"Bearer {bob_tok}"},
            json={"title": "Auth retry", "repo": "acme/api", "contracts": ["authapi:v2"]},
        )
    ).json()["id"]

    await call_tool(
        client,
        owner_tok,
        "claim_lease",
        {"task_id": t1, "paths": ["app/api/**"], "contracts": ["AuthAPI:v2"]},
    )
    await call_tool(
        client,
        bob_tok,
        "claim_lease",
        {"task_id": t2, "paths": ["app/api/admin.py"], "contracts": ["authapi:v2"]},
    )

    conflicts_resp = await client.get(
        f"/api/v1/rooms/{rid}/conflicts",
        headers={"Authorization": f"Bearer {owner_tok}"},
    )
    assert conflicts_resp.status_code == 200
    edges = conflicts_resp.json()
    assert len(edges) == 1
    assert edges[0]["overlapping_paths"]
    assert edges[0]["overlapping_contracts"]

    # Events filter + pagination
    ev_resp = await client.get(
        f"/api/v1/rooms/{rid}/events?event_type=claim&limit=1&offset=0",
        headers={"Authorization": f"Bearer {owner_tok}"},
    )
    assert ev_resp.status_code == 200
    ev_data = ev_resp.json()
    assert ev_data["total"] == 2
    assert len(ev_data["items"]) == 1

    # CORS preflight for local Vite origin
    preflight = await client.options(
        "/api/v1/me",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"
