import math
from dataclasses import dataclass
from typing import Protocol

import httpx

from app.config import Settings


class SummarizerError(Exception):
    """Raised when an LLM summarization request fails, times out, or returns invalid output."""


@dataclass(frozen=True)
class SummaryResult:
    text: str
    input_tokens: int
    output_tokens: int
    model: str
    provider: str


class SummarizerProvider(Protocol):
    provider_name: str
    model: str

    async def summarize(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 500,
        temperature: float = 0.1,
    ) -> SummaryResult: ...


def estimate_tokens(text: str) -> int:
    """Rough token estimate (~4 characters per token) when provider usage counts are absent."""
    if not text:
        return 0
    return max(1, math.ceil(len(text) / 4))


class OpenAICompatibleProvider:
    """Adapter for OpenAI-compatible Chat Completions APIs (hosted APIs or self-hosted vLLM)."""

    provider_name = "openai_compatible"

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str = "",
        timeout_seconds: float = 45.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds

    async def summarize(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 500,
        temperature: float = 0.1,
    ) -> SummaryResult:
        url = f"{self.base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "max_tokens": max_tokens,
            "temperature": temperature,
        }

        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise SummarizerError(f"openai_compatible request failed: {exc}") from exc

        if resp.status_code >= 400:
            snippet = resp.text[:300]
            raise SummarizerError(
                f"openai_compatible HTTP {resp.status_code}: {snippet}"
            )

        try:
            data = resp.json()
            text = str(data["choices"][0]["message"]["content"]).strip()
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise SummarizerError(f"Invalid openai_compatible response payload: {exc}") from exc

        if not text:
            raise SummarizerError("openai_compatible returned empty summary content")

        usage = data.get("usage") or {}
        in_tok = int(usage.get("prompt_tokens") or estimate_tokens(system_prompt + user_prompt))
        out_tok = int(usage.get("completion_tokens") or estimate_tokens(text))
        return SummaryResult(
            text=text,
            input_tokens=in_tok,
            output_tokens=out_tok,
            model=self.model,
            provider=self.provider_name,
        )


class OllamaProvider:
    """Adapter for local or self-hosted Ollama `/api/chat` endpoints."""

    provider_name = "ollama"

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        timeout_seconds: float = 45.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout_seconds = timeout_seconds

    async def summarize(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        max_tokens: int = 500,
        temperature: float = 0.1,
    ) -> SummaryResult:
        url = f"{self.base_url}/api/chat"
        payload = {
            "model": self.model,
            "stream": False,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens,
            },
        }

        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(url, json=payload)
        except httpx.HTTPError as exc:
            raise SummarizerError(f"ollama request failed: {exc}") from exc

        if resp.status_code >= 400:
            snippet = resp.text[:300]
            raise SummarizerError(f"ollama HTTP {resp.status_code}: {snippet}")

        try:
            data = resp.json()
            text = str(data["message"]["content"]).strip()
        except (ValueError, KeyError, TypeError) as exc:
            raise SummarizerError(f"Invalid ollama response payload: {exc}") from exc

        if not text:
            raise SummarizerError("ollama returned empty summary content")

        in_tok = int(data.get("prompt_eval_count") or estimate_tokens(system_prompt + user_prompt))
        out_tok = int(data.get("eval_count") or estimate_tokens(text))
        return SummaryResult(
            text=text,
            input_tokens=in_tok,
            output_tokens=out_tok,
            model=self.model,
            provider=self.provider_name,
        )


def build_provider_for_tier(settings: Settings, plan_tier: str) -> SummarizerProvider:
    provider_name, base_url, api_key, model = settings.summarizer_config_for_tier(plan_tier)
    if provider_name == "ollama":
        return OllamaProvider(
            base_url=base_url,
            model=model,
            timeout_seconds=settings.summarizer_timeout_seconds,
        )
    if provider_name == "openai_compatible":
        return OpenAICompatibleProvider(
            base_url=base_url,
            model=model,
            api_key=api_key,
            timeout_seconds=settings.summarizer_timeout_seconds,
        )
    raise ValueError(f"Unsupported SUMMARIZER_PROVIDER: {provider_name!r}")
