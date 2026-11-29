import asyncio
import time

import pytest
from fastapi.testclient import TestClient

import main
from gateway import Gateway, MockProvider, ProviderError

c = TestClient(main.app)
body = {"provider": "mock", "model": "m", "system": "s", "input": "hello"}


def test_complete_and_usage():
    r = c.post("/v1/complete", json=body).json()
    assert r["reply"]["kind"] == "final" and r["tokensIn"] > 0 and r["costUsd"] > 0


def test_validation():
    assert c.post("/v1/complete", json={**body, "provider": "Bad Name!"}).status_code == 422
    assert c.post("/v1/complete", json={**body, "temperature": 9}).status_code == 422
    assert c.post("/v1/complete", json={**body, "input": ""}).status_code == 422


def test_retry_then_success():
    main.mock.fail_next = 1
    assert c.post("/v1/complete", json=body).json()["provider"] == "mock"


def test_fallback_when_primary_unconfigured():
    r = c.post("/v1/complete", json={**body, "provider": "anthropic"}).json()  # no key -> falls back to mock
    assert r["provider"] == "mock-fallback"


def test_total_outage_is_safe_error():
    main.mock.fail_next = 99
    r = c.post("/v1/complete", json=body)
    main.mock.fail_next = 0
    assert r.status_code == 502 and "mock outage" not in r.text


def test_timeout_enforced():
    g = Gateway({"mock": MockProvider()}, timeout=0.2, retries=0)
    with pytest.raises(ProviderError):
        asyncio.run(g.complete("mock", "m", "s", "[[slow]]"))


def test_stream_and_health():
    assert "mock" in c.post("/v1/stream", json=body).text
    assert c.get("/health/providers").json()["mock"] is True


def test_benchmark_latency():
    t = time.perf_counter()
    for _ in range(50):
        c.post("/v1/complete", json=body)
    print(f"BENCH 50 mock completions in {(time.perf_counter()-t)*1000:.0f} ms")
