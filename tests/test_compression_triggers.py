import time

from tests.conftest import call_tool, create_room, seed_task


async def test_event_threshold_enqueues_to_tier_queues_and_deduplicates(app, client) -> None:
    """Threshold triggers route starter=25, pro=15, team=10 to exact queues without double-queue."""
    # Override thresholds to small values? Actually test real tier thresholds directly for clarity!
    starter = await create_room(client, "Starter Room", plan_tier="starter")
    pro = await create_room(client, "Pro Room", plan_tier="pro")
    team = await create_room(client, "Team Room", plan_tier="team")

    cases = [
        (starter, 25, "queue:starter"),
        (pro, 15, "queue:pro"),
        (team, 10, "queue:team"),
    ]

    for room_data, threshold, expected_queue in cases:
        room_id = room_data["room"]["id"]
        tok = room_data["token"]
        tid = await seed_task(app, room_id, f"Task for {expected_queue}")

        # One below threshold -> queue stays empty.
        for i in range(threshold - 1):
            is_err, _ = await call_tool(
                client,
                tok,
                "record_activity",
                {"task_id": str(tid), "files_touched": [f"f{i}.py"], "note": f"step {i}"},
            )
            assert not is_err
        assert await app.state.redis.zcard(expected_queue) == 0

        # Reaching threshold -> exactly 1 job enqueued onto the room's tier queue.
        is_err, _ = await call_tool(
            client,
            tok,
            "record_activity",
            {"task_id": str(tid), "files_touched": ["final.py"], "note": "hit threshold"},
        )
        assert not is_err
        assert await app.state.redis.zcard(expected_queue) == 1

        # Subsequent event while pending -> deduplicated (still 1 job, not 2).
        is_err, _ = await call_tool(
            client,
            tok,
            "post_blocker",
            {"task_id": str(tid), "severity": "low", "symptom": "extra event"},
        )
        assert not is_err
        assert await app.state.redis.zcard(expected_queue) == 1


async def test_scheduler_enqueues_only_eligible_rooms(app, client) -> None:
    from app.worker.scheduler import run_scheduler_tick

    team = await create_room(client, "Sched Team", plan_tier="team")
    starter = await create_room(client, "Sched Starter", plan_tier="starter")
    idle = await create_room(client, "Sched Idle", plan_tier="pro")

    t_team = await seed_task(app, team["room"]["id"], "Team task")
    t_starter = await seed_task(app, starter["room"]["id"], "Starter task")
    await seed_task(app, idle["room"]["id"], "Idle task (no events)")

    is_err, _ = await call_tool(
        client,
        team["token"],
        "record_activity",
        {"task_id": str(t_team), "files_touched": ["a.py"], "note": "team work"},
    )
    assert not is_err
    is_err, _ = await call_tool(
        client,
        starter["token"],
        "record_activity",
        {"task_id": str(t_starter), "files_touched": ["b.py"], "note": "starter work"},
    )
    assert not is_err

    # Immediately (0s elapsed) -> neither room meets cadence.
    now = time.time()
    res_now = await run_scheduler_tick(
        session_factory=app.state.session_factory,
        redis=app.state.redis,
        settings=app.state.settings,
        arq_pool=app.state.arq_pool,
        now_ts=now,
    )
    assert res_now == []

    # After 6 minutes (360s) -> only `team` (5m cadence) is enqueued; `starter` (45m) is skipped.
    res_6m = await run_scheduler_tick(
        session_factory=app.state.session_factory,
        redis=app.state.redis,
        settings=app.state.settings,
        arq_pool=app.state.arq_pool,
        now_ts=now + 360,
    )
    assert len(res_6m) == 1
    assert res_6m[0]["room_id"] == team["room"]["id"]
    assert res_6m[0]["queue"] == "queue:team"
    assert res_6m[0]["enqueued"] is True
    assert await app.state.redis.zcard("queue:team") == 1
    assert await app.state.redis.zcard("queue:starter") == 0
    assert await app.state.redis.zcard("queue:pro") == 0
