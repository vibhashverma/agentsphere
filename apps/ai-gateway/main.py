from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from gateway import AnthropicProvider, Gateway, MockProvider, ProviderError

mock = MockProvider()
gw = Gateway({"mock": mock, "anthropic": AnthropicProvider()})
app = FastAPI(title="AgentSphere ai-gateway", version="0.1.0")


class CompleteIn(BaseModel):
    provider: str = Field(pattern=r"^[a-z0-9_-]{1,40}$")
    model: str = Field(min_length=1, max_length=80)
    system: str = Field(max_length=20000)
    context: str = Field(default="", max_length=60000)
    input: str = Field(min_length=1, max_length=8000)
    transcript: list[dict] = Field(default_factory=list, max_length=50)
    temperature: float = Field(default=0.2, ge=0, le=2)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/health/providers")
async def providers():
    return {n: await p.health() for n, p in gw.providers.items()}


def _prompt(b: CompleteIn) -> str:
    return "\n".join(filter(None, [b.context, b.input] + [f"[tool {t.get('tool')}] {t.get('result')}" for t in b.transcript]))


@app.post("/v1/complete")
async def complete(b: CompleteIn):
    """Returns the Express orchestrator's ModelResult shape (final text only; tool-calling via real providers is a documented limitation)."""
    try:
        r = await gw.complete(b.provider, b.model, b.system, _prompt(b))
    except ProviderError:
        raise HTTPException(502, "provider unavailable")
    return {"reply": {"kind": "final", "text": r["text"]}, "tokensIn": r["tokensIn"], "tokensOut": r["tokensOut"],
            "costUsd": r["costUsd"], "provider": r["provider"]}


@app.post("/v1/stream")
async def stream(b: CompleteIn):
    return StreamingResponse(gw.stream(b.provider, b.model, b.system, _prompt(b)), media_type="text/plain")
