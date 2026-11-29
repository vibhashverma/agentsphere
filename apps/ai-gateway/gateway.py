"""Provider abstraction with timeout, retry, fallback and usage accounting."""
import asyncio
import os
import time
from typing import AsyncIterator, Protocol

PRICE_PER_1K = {"mock": 0.002, "anthropic": 0.003}  # estimates for cost simulation, not billing data


def est_tokens(s: str) -> int:
    return max(1, len(s) // 4)


class ProviderError(Exception):
    pass


class Provider(Protocol):
    name: str

    async def complete(self, system: str, prompt: str, model: str, timeout: float) -> str: ...
    async def health(self) -> bool: ...


class MockProvider:
    """MOCK adapter (no network)."""
    name = "mock"
    fail_next = 0  # test hook

    async def complete(self, system, prompt, model, timeout):
        if self.fail_next > 0:
            self.fail_next -= 1
            raise ProviderError("mock outage")
        if "[[slow]]" in prompt:
            await asyncio.sleep(timeout + 1)
        return f"mock reply to: {prompt[:200]}"

    async def health(self):
        return True


class AnthropicProvider:
    """Real adapter over HTTPS. UNVERIFIED unless ANTHROPIC_API_KEY is configured and exercised; key comes from env only."""
    name = "anthropic"

    def __init__(self):
        self.key = os.environ.get("ANTHROPIC_API_KEY")

    async def complete(self, system, prompt, model, timeout):
        if not self.key:
            raise ProviderError("anthropic not configured")
        import httpx
        async with httpx.AsyncClient(timeout=timeout) as c:
            r = await c.post("https://api.anthropic.com/v1/messages",
                             headers={"x-api-key": self.key, "anthropic-version": "2023-06-01"},
                             json={"model": model, "max_tokens": 1024, "system": system, "messages": [{"role": "user", "content": prompt}]})
        if r.status_code >= 400:
            raise ProviderError(f"upstream {r.status_code}")  # never echo upstream body
        return "".join(b.get("text", "") for b in r.json().get("content", []))

    async def health(self):
        return bool(self.key)


class Gateway:
    def __init__(self, providers: dict, fallback="mock", retries=1, timeout=20.0):
        self.providers, self.fallback, self.retries, self.timeout = providers, fallback, retries, timeout

    async def complete(self, provider: str, model: str, system: str, prompt: str) -> dict:
        order = [provider] + ([self.fallback] if provider != self.fallback else [])
        last = None
        for name in order:
            p = self.providers.get(name)
            if not p:
                last = "unknown provider"
                continue
            for _ in range(self.retries + 1):  # completions are idempotent reads, so retry is safe
                try:
                    t = time.perf_counter()
                    text = await asyncio.wait_for(p.complete(system, prompt, model, self.timeout), self.timeout)
                    tin, tout = est_tokens(system + prompt), est_tokens(text)
                    return {"text": text, "provider": p.name if name == provider else f"{p.name}-fallback",
                            "tokensIn": tin, "tokensOut": tout,
                            "costUsd": (tin + tout) / 1000 * PRICE_PER_1K.get(p.name, 0.002),
                            "latencyMs": int((time.perf_counter() - t) * 1000)}
                except (ProviderError, asyncio.TimeoutError) as e:
                    last = str(e) or "timeout"
        raise ProviderError(f"all providers failed: {last}")

    async def stream(self, provider, model, system, prompt) -> AsyncIterator[str]:
        r = await self.complete(provider, model, system, prompt)
        for w in r["text"].split(" "):
            yield w + " "
