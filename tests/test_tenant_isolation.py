from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.db import set_current_room_id
from app.models import Task
from tests.conftest import call_tool, create_room, mint_token, seed_digest, seed_task


async def test_cross_tenant_rest_and_mcp_isolation(app, client) -> None:
    room_a = await create_room(client, "Room Alpha", owner_name="alice")
    room_b = await create_room(client, "Room Beta", owner_name="bob")
    room_a_id = room_a["room"]["id"]
    room_b_id = room_b["room"]["id"]
    tok_a = room_a["token"]
    tok_b = room_b["token"]

    task_a = await seed_task(app, room_a_id, "Alpha task", repo="alpha/repo")
    task_b = await seed_task(app, room_b_id, "Beta secret task", repo="beta/repo")
    await seed_digest(app, room_a_id, "Alpha digest")
    await seed_digest(app, room_b_id, "Beta private digest")

    # REST isolation: Room A token cannot read status, mint tokens, or revoke in Room B.
    r = await client.get(
        f"/api/v1/rooms/{room_b_id}/status",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert r.status_code == 403

    r = await client.post(
        f"/api/v1/rooms/{room_b_id}/tokens",
        json={"member_name": "eve"},
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert r.status_code == 403

    r = await client.delete(
        f"/api/v1/rooms/{room_b_id}/tokens/{room_b['token_id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert r.status_code == 403

    # Bob claims a lease in Room B.
    is_err, bob_claim = await call_tool(
        client,
        tok_b,
        "claim_lease",
        {"task_id": str(task_b), "paths": ["src/secret.py"], "contracts": ["SecretAPI:v1"]},
    )
    assert not is_err
    lease_b_id = bob_claim["lease"]["id"]

    # Room A cannot claim, record_activity, or post_blocker on Room B's task.
    is_err, _ = await call_tool(
        client,
        tok_a,
        "claim_lease",
        {"task_id": str(task_b), "paths": ["src/secret.py"]},
    )
    assert is_err

    is_err, _ = await call_tool(
        client,
        tok_a,
        "record_activity",
        {"task_id": str(task_b), "files_touched": ["src/secret.py"], "note": "snooping"},
    )
    assert is_err

    is_err, _ = await call_tool(
        client,
        tok_a,
        "post_blocker",
        {"task_id": str(task_b), "severity": "high", "symptom": "cross-tenant attempt"},
    )
    assert is_err

    # Room A cannot heartbeat or release Room B's lease.
    is_err, _ = await call_tool(client, tok_a, "heartbeat", {"lease_id": lease_b_id})
    assert is_err

    is_err, _ = await call_tool(
        client,
        tok_a,
        "handoff_and_release",
        {"lease_id": lease_b_id, "status": "done", "summary": "hijack"},
    )
    assert is_err

    # Claiming in Room A must NOT surface Room B's overlapping lease/contract in conflicts.
    is_err, alice_claim = await call_tool(
        client,
        tok_a,
        "claim_lease",
        {"task_id": str(task_a), "paths": ["src/secret.py"], "contracts": ["SecretAPI:v1"]},
    )
    assert not is_err
    assert alice_claim["conflicts"] == []

    # Room A snapshot never contains Room B digest, leases, or tasks.
    is_err, snap = await call_tool(client, tok_a, "board_snapshot", {"include_raw_events": True})
    assert not is_err
    assert snap["latest_digest"]["content"] == "Alpha digest"
    assert all(lease["id"] != lease_b_id for lease in snap["active_leases"])


async def test_postgres_rls_enforced_for_app_role(app, client) -> None:
    room_a = await create_room(client, "RLS Room A")
    room_b = await create_room(client, "RLS Room B")
    await seed_task(app, room_a["room"]["id"], "Task A")
    task_b_id = await seed_task(app, room_b["room"]["id"], "Task B")

    # Querying as Room A via `board_app` must never see Room B rows, even without WHERE room_id.
    async with app.state.session_factory() as session:
        async with session.begin():
            await set_current_room_id(session, room_a["room"]["id"])
            rows = (await session.execute(text("SELECT id, title FROM tasks"))).all()
            ids = {str(r[0]) for r in rows}
            assert str(task_b_id) not in ids
            assert len(ids) == 1

    # Inserting a Room B row while `app.current_room_id` is Room A must fail RLS WITH CHECK.
    with pytest.raises(DBAPIError):
        async with app.state.session_factory() as session:
            async with session.begin():
                await set_current_room_id(session, room_a["room"]["id"])
                session.add(
                    Task(
                        id=uuid4(),
                        room_id=room_b["room"]["id"],
                        title="Spoofed cross-tenant row",
                        status="todo",
                    )
                )
                await session.flush()

    # Non-owner member cannot mint or revoke tokens inside their own room either.
    member = await mint_token(client, room_a["room"]["id"], room_a["token"], "carol", role="member")
    resp = await client.post(
        f"/api/v1/rooms/{room_a['room']['id']}/tokens",
        json={"member_name": "dave"},
        headers={"Authorization": f"Bearer {member['token']}"},
    )
    assert resp.status_code == 403
