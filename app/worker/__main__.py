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


async def _run_workers(tier: str) -> None:
    settings_list = _TIER_SETTINGS[tier]
    workers = [create_worker(cls, handle_signals=(tier != "all")) for cls in settings_list]
    try:
        await asyncio.gather(*(w.async_run() for w in workers))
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
    args = parser.parse_args()
    asyncio.run(_run_workers(args.tier))


if __name__ == "__main__":
    main()
