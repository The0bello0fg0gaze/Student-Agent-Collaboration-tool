from uuid import UUID

from sqlalchemy import select

from app.db import tenant_session
from app.models import Event
from tests.conftest import call_tool, create_room, mcp_rpc, mint_token, seed_task


async def test_mcp_lists_exact_six_tools(client) -> None:
    room = await create_room(client, "Tools Room")
    resp = await mcp_rpc(client, room["token"], "tools/list")
    assert resp.status_code == 200
    tools = resp.json()["result"]["tools"]
    names = {t["name"] for t in tools}
    assert names == {
        "board_snapshot",
        "claim_lease",
        "heartbeat",
        "record_activity",
        "post_blocker",
        "handoff_and_release",
    }


async def test_advisory_lease_conflict_heartbeat_blocker_and_handoff(app, client) -> None:
    room = await create_room(client, "Collab Room", owner_name="owner")
    room_id = room["room"]["id"]
    alice = await mint_token(client, room_id, room["token"], "alice")
    bob = await mint_token(client, room_id, room["token"], "bob")

    t1 = await seed_task(app, room_id, "Refactor auth", repo="acme/api")
    t2 = await seed_task(app, room_id, "Update middleware", repo="acme/api")
    t3 = await seed_task(app, room_id, "Docs update", repo="acme/docs")

    # Alice claims src/api/*.py and AuthAPI:v2.
    is_err, c1 = await call_tool(
        client,
        alice["token"],
        "claim_lease",
        {
            "task_id": str(t1),
            "paths": ["src/api/*.py"],
            "contracts": ["AuthAPI:v2"],
            "ttl_minutes": 15,
        },
    )
    assert not is_err
    assert c1["renewed"] is False
    assert c1["conflicts"] == []
    lease1_id = c1["lease"]["id"]

    # Re-claiming same task by Alice is idempotent (renewed=True, same lease ID).
    is_err, c1_renew = await call_tool(
        client,
        alice["token"],
        "claim_lease",
        {
            "task_id": str(t1),
            "paths": ["src/api/*.py"],
            "contracts": ["AuthAPI:v2"],
            "ttl_minutes": 25,
        },
    )
    assert not is_err
    assert c1_renew["renewed"] is True
    assert c1_renew["lease"]["id"] == lease1_id

    # Bob claims overlapping path + case-insensitive contract -> advisory conflict returned.
    is_err, c2 = await call_tool(
        client,
        bob["token"],
        "claim_lease",
        {
            "task_id": str(t2),
            "paths": ["src/api/auth.py", "src/utils/helpers.py"],
            "contracts": ["authapi:v2", "Logging:v1"],
            "override_reason": "Urgent hotfix coordinate with alice",
        },
    )
    assert not is_err
    assert len(c2["conflicts"]) == 1
    conflict = c2["conflicts"][0]
    assert conflict["owner"] == "alice"
    assert conflict["lease_id"] == lease1_id
    assert conflict["overlapping_contracts"] == ["authapi:v2"]
    assert conflict["overlapping_paths"] == [
        {"requested": "src/api/auth.py", "existing": "src/api/*.py"}
    ]
    assert conflict["expires_at"]
    lease2_id = c2["lease"]["id"]

    # Non-overlapping docs lease returns no conflicts.
    is_err, c3 = await call_tool(
        client,
        bob["token"],
        "claim_lease",
        {"task_id": str(t3), "paths": ["docs/*.md"], "contracts": []},
    )
    assert not is_err
    assert c3["conflicts"] == []

    # Heartbeat extends TTL and refreshes seat.
    is_err, hb = await call_tool(
        client,
        alice["token"],
        "heartbeat",
        {"lease_id": lease1_id, "ttl_minutes": 45},
    )
    assert not is_err
    assert hb["seat_ttl_seconds"] > 0

    # Post blocker marks task blocked and appears in board_snapshot filtered by repo.
    is_err, blk = await call_tool(
        client,
        bob["token"],
        "post_blocker",
        {
            "task_id": str(t2),
            "severity": "HIGH",
            "symptom": "Redis timeout with token=secret123",
            "needs_from": "alice",
        },
    )
    assert not is_err
    assert blk["status"] == "blocked"
    assert blk["redacted_count"] >= 1

    is_err, snap = await call_tool(
        client,
        alice["token"],
        "board_snapshot",
        {"repo": "acme/api", "include_raw_events": True},
    )
    assert not is_err
    assert len(snap["open_blockers"]) == 1
    assert snap["open_blockers"][0]["task_id"] == str(t2)
    assert "secret123" not in str(snap["open_blockers"])
    # Docs lease excluded by repo filter.
    assert all(lease["task_id"] != str(t3) for lease in snap["active_leases"])

    # Handoff & release removes lease and is idempotent on repeat call.
    is_err, ho1 = await call_tool(
        client,
        bob["token"],
        "handoff_and_release",
        {
            "lease_id": lease2_id,
            "status": "in_review",
            "summary": "Patched auth retry logic",
            "untested": "multi-region failover",
            "next_step": "Run load test",
        },
    )
    assert not is_err
    assert ho1["released"] is True
    assert ho1["already_released"] is False

    is_err, ho2 = await call_tool(
        client,
        bob["token"],
        "handoff_and_release",
        {
            "lease_id": lease2_id,
            "status": "in_review",
            "summary": "Patched auth retry logic",
        },
    )
    assert not is_err
    assert ho2["already_released"] is True
    assert ho2["event_id"] == ho1["event_id"]

    # Confirm REST /status reflects only remaining active leases.
    status_resp = await client.get(
        f"/api/v1/rooms/{room_id}/status",
        headers={"Authorization": f"Bearer {room['token']}"},
    )
    assert status_resp.status_code == 200
    active_ids = {lease["id"] for lease in status_resp.json()["active_leases"]}
    assert lease2_id not in active_ids
    assert lease1_id in active_ids


async def test_record_activity_redacts_secrets_in_db(app, client) -> None:
    room = await create_room(client, "Hygiene Room", owner_name="owner")
    room_id = room["room"]["id"]
    task_id = await seed_task(app, room_id, "Integrate billing")

    fake_stripe = "sk" + "_live_" + "51AbCdEfGhIjKlMnOpQrStUv"
    fake_openai = "sk" + "-proj-" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"
    raw_note = (
        f"Tested Stripe {fake_stripe} and "
        f"OpenAI {fake_openai} with "
        "Authorization: Bearer tok_super_secret_987654321 and "
        "STRIPE_SECRET=whsec_topsecret12345 and "
        "-----BEGIN PRIVATE KEY-----\nABC123PRIVATEKEYBYTES\n-----END PRIVATE KEY-----"
    )
    is_err, res = await call_tool(
        client,
        room["token"],
        "record_activity",
        {
            "task_id": str(task_id),
            "files_touched": ["app/billing.py"],
            "note": raw_note,
            "wip_ref": "commit:abc123 API_KEY=myrawapikeyvalue",
        },
    )
    assert not is_err
    assert res["compressed"] is False
    assert res["redacted_count"] >= 5

    # Inspect the persisted PostgreSQL row directly to ensure zero raw secrets were stored.
    async with tenant_session(app.state.session_factory, UUID(room_id)) as session:
        ev = (
            await session.execute(select(Event).where(Event.id == UUID(res["event_id"])))
        ).scalar_one()
        assert ev.event_type == "activity"
        assert ev.compressed is False
        stored = str(ev.payload)
        for leak in (
            fake_stripe,
            fake_openai,
            "tok_super_secret_987654321",
            "whsec_topsecret12345",
            "ABC123PRIVATEKEYBYTES",
            "myrawapikeyvalue",
        ):
            assert leak not in stored
