# AgentSphere (Project 09)

## Live demo
**https://agentsphere-pxnar.malaysiawest.cloudapp.azure.com**

| Email | Password |
|---|---|
| `demo@agentsphere.test` | `AgentSphere-Demo-2026` |

This is a deliberately public, limited account (operator role in a separate demo organization): you can run agents, approve or reject tool actions and view traces and usage. It cannot edit agents or create organizations. The AI model, embeddings and tools are **mocks**, nothing is really sent, and other visitors can see what you type, so do not enter personal data.

Try on the **Run** tab with "Demo assistant":
- `What is the refund policy?`
- `hello [[tool:echo {"text":"hi"}]]` (allowed tool)
- `mail [[tool:send_email {"to":"a@b.test","body":"hi"}]]` (waits in **Approvals**)
- `x [[tool:lookup_order {"order_id":"1"}]]` (blocked: not on the allowlist)

Multi-tenant AI agent, knowledge and workflow platform. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for what is verified vs mocked, [ARCHITECTURE.md](ARCHITECTURE.md), [DECISIONS.md](DECISIONS.md), [docs/api/openapi.yaml](docs/api/openapi.yaml).

## Services
| Service | Tech | Port | Owns |
|---|---|---|---|
| web | Next.js (App Router), TS, Tailwind, TanStack Query | 3100 | UI only |
| api | Express, TS, `pg` | 4000 | all business data, RBAC, orchestrator, worker |
| ai-gateway | FastAPI | 8001 | provider abstraction (stateless) |
| document-service | FastAPI | 8002 | PDF/DOCX/TXT/MD extraction, chunking (stateless) |
| PostgreSQL | | 54330 (dev) | system of record |

## Run locally on Windows without Docker (verified)
Prereqs: Node 22+, Python 3.11+. Docker and Redis are **not** required (the job queue is Postgres-backed).
```powershell
cd apps/api; npm install
npm run devdb          # terminal 1: real PostgreSQL via embedded binaries, port 54330 (data in apps/api/.pgdata)
npm run migrate; npm run seed
npm run dev            # terminal 2: API :4000
npm run worker         # terminal 3: ingestion worker
cd ..; python -m venv .venv; .venv\Scripts\pip install fastapi uvicorn pydantic pytest httpx pypdf python-docx python-multipart
cd ai-gateway;       ..\.venv\Scripts\python -m uvicorn main:app --port 8001      # terminal 4
cd ..\document-service; ..\.venv\Scripts\python -m uvicorn main:app --port 8002   # terminal 5
# set DOCSERVICE_URL=http://localhost:8002 before starting the API to enable PDF/DOCX
cd ..\web; npm install; npm run build; npx next start -p 3100                    # terminal 6
```
Demo logins (synthetic): `owner@ / builder@ / operator@ / auditor@acme.test`, `admin@platform.test`, password `demo-password-123`.

Note: if `GATEWAY_URL` is set the API sends model calls to the FastAPI gateway, which returns final text only (no tool calls). For tool-calling demos leave it unset (in-process mock adapter).

## Tests
```powershell
cd apps/api; npm test                 # 29 API/security/reliability tests on a throwaway real Postgres
cd apps/web; npm test                 # 7 unit tests (RTL/vitest)
cd apps/web; $env:WEB_URL="http://localhost:3100"; npx playwright test   # 4 E2E (needs stack running + seed)
cd apps/ai-gateway; ..\.venv\Scripts\python -m pytest -s
cd apps/document-service; ..\.venv\Scripts\python -m pytest -s
```
Docker: `docker compose up --build` (files provided, **not yet run** - Docker is not installed on the dev machine).

## Configuration
Copy `.env.example`; never commit real secrets. `SECRET_ENC_KEY` (64 hex) and `JWT_SECRET` MUST be overridden outside dev. `ANTHROPIC_API_KEY` (gateway) enables the real-provider adapter, which is **unverified** without a key.
