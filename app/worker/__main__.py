import argparse
import asyncio
import logging

from arq.worker import create_worker

from app.worker.tasks import ProWorkerSettings, StarterWorkerSettings, TeamWorkerSettings

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

_TIER_SETTINGS = {
    "team": [TeamWorkerSettings],
    "pro": [ProWorkerSettings],
    "starter": [StarterWorkerSettings],
    "all": [TeamWorkerSettings, ProWorkerSettings, StarterWorkerSettings],
}


async def _run_workers(tier: str, with_scheduler: bool = False) -> None:
    settings_list = _TIER_SETTINGS[tier]
    handle_signals = tier != "all" and not with_scheduler
    workers = [create_worker(cls, handle_signals=handle_signals) for cls in settings_list]
    tasks = [w.async_run() for w in workers]
    if with_scheduler:
        from app.worker.scheduler import run_scheduler_loop

        tasks.append(run_scheduler_loop())
    try:
        await asyncio.gather(*tasks)
    except asyncio.CancelledError:
        pass
    finally:
        await asyncio.gather(*(w.close() for w in workers), return_exceptions=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Agentic Work Board ARQ compression workers")
    parser.add_argument(
        "--tier",
        choices=("all", "team", "pro", "starter"),
        default="all",
        help="Run worker for a single tier queue or all three tiers concurrently.",
    )
    parser.add_argument(
        "--with-scheduler",
        action="store_true",
        help="Run the periodic compression cadence scheduler loop inside the same process.",
    )
    args = parser.parse_args()
    asyncio.run(_run_workers(args.tier, with_scheduler=args.with_scheduler))


if __name__ == "__main__":
    main()
