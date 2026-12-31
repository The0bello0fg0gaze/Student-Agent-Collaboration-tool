from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _normalize_asyncpg_url(value: str | None) -> str | None:
    if value is None:
        return None
    url = value.strip()
    if url.startswith("postgres://"):
        return "postgresql+asyncpg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+asyncpg://" + url[len("postgresql://") :]
    return url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = "development"
    database_url: str = "postgresql+asyncpg://board_app:board_app_dev@localhost:5432/work_board"
    database_migration_url: str | None = None
    redis_url: str = "redis://localhost:6379/0"
    token_pepper: str = Field(
        default="dev-insecure-pepper-change-in-production",
        min_length=16,
    )
    seat_ttl_seconds: int = Field(default=300, ge=1, le=86400)
    mcp_allowed_hosts: str = "localhost,localhost:*,127.0.0.1,127.0.0.1:*,testserver"
    admin_bootstrap_key: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    @field_validator("database_url", "database_migration_url", mode="before")
    @classmethod
    def _coerce_asyncpg_scheme(cls, value: str | None) -> str | None:
        if isinstance(value, str):
            return _normalize_asyncpg_url(value)
        return value

    # Phase 2: Compression thresholds (uncompressed events per room)
    compress_threshold_starter: int = Field(default=25, ge=1)
    compress_threshold_pro: int = Field(default=15, ge=1)
    compress_threshold_team: int = Field(default=10, ge=1)

    # Phase 2: Periodic scheduler cadences (seconds)
    compress_cadence_starter_seconds: int = Field(default=2700, ge=10)
    compress_cadence_pro_seconds: int = Field(default=900, ge=10)
    compress_cadence_team_seconds: int = Field(default=300, ge=10)
    scheduler_poll_seconds: int = Field(default=30, ge=1)

    # Phase 2: Worker batch, lock, retry, and rate-limit tuning
    compress_batch_size: int = Field(default=50, ge=1, le=500)
    compress_lock_ttl_seconds: int = Field(default=180, ge=10, le=3600)
    compress_pending_ttl_seconds: int = Field(default=600, ge=10, le=7200)
    compress_max_tries: int = Field(default=3, ge=1, le=10)
    compress_retry_backoff_seconds: int = Field(default=5, ge=1, le=300)
    manual_compress_cooldown_seconds: int = Field(default=60, ge=1, le=3600)

    # Phase 2: Summarizer provider defaults + per-tier overrides
    summarizer_provider: str = "openai_compatible"
    summarizer_base_url: str = "https://api.openai.com/v1"
    summarizer_api_key: str = ""
    summarizer_timeout_seconds: float = Field(default=45.0, ge=1.0, le=300.0)

    summarizer_model_starter: str = "gpt-4o-mini"
    summarizer_model_pro: str = "gpt-4o-mini"
    summarizer_model_team: str = "gpt-4o"

    summarizer_provider_starter: str | None = None
    summarizer_provider_pro: str | None = None
    summarizer_provider_team: str | None = None

    summarizer_base_url_starter: str | None = None
    summarizer_base_url_pro: str | None = None
    summarizer_base_url_team: str | None = None

    summarizer_api_key_starter: str | None = None
    summarizer_api_key_pro: str | None = None
    summarizer_api_key_team: str | None = None

    @property
    def allowed_hosts_list(self) -> list[str]:
        return [host.strip() for host in self.mcp_allowed_hosts.split(",") if host.strip()]

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def migration_url(self) -> str:
        return self.database_migration_url or self.database_url

    def threshold_for_tier(self, plan_tier: str) -> int:
        return {
            "starter": self.compress_threshold_starter,
            "pro": self.compress_threshold_pro,
            "team": self.compress_threshold_team,
        }.get(plan_tier, self.compress_threshold_starter)

    def cadence_for_tier(self, plan_tier: str) -> int:
        return {
            "starter": self.compress_cadence_starter_seconds,
            "pro": self.compress_cadence_pro_seconds,
            "team": self.compress_cadence_team_seconds,
        }.get(plan_tier, self.compress_cadence_starter_seconds)

    def summarizer_config_for_tier(self, plan_tier: str) -> tuple[str, str, str, str]:
        """Return `(provider, base_url, api_key, model)` for the requested room tier."""
        tier = plan_tier if plan_tier in {"starter", "pro", "team"} else "starter"
        provider = (
            getattr(self, f"summarizer_provider_{tier}") or self.summarizer_provider
        ).strip()
        base_url = (
            getattr(self, f"summarizer_base_url_{tier}") or self.summarizer_base_url
        ).strip()
        api_key = getattr(self, f"summarizer_api_key_{tier}")
        if api_key is None:
            api_key = self.summarizer_api_key
        model = str(getattr(self, f"summarizer_model_{tier}")).strip()
        return provider.lower(), base_url.rstrip("/"), api_key, model


@lru_cache
def get_settings() -> Settings:
    return Settings()
