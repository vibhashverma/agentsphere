# AgentSphere status (2026-11-29)
**Verified:** Express API (auth/refresh rotation, RBAC, tenants, agents, prompt versions+rollback, tools+allowlists, knowledge upload+ingest worker, retrieval, bounded orchestrator, approvals, quotas, API keys, AES-GCM secrets, audit log, health/metrics). 29 API tests pass against real PostgreSQL (embedded binaries) - evidence/assessment-04-security/.
**Mocked:** model provider (mock adapter only, no real provider verified), embeddings (hash embedder), job queue (Postgres SKIP LOCKED, not Redis/BullMQ), tools are synthetic.
**Not started:** Next.js frontend, FastAPI gateway, Python document-service (PDF/DOCX), Docker (not installed here), GitHub Actions, OpenAPI/Postman, incident RCAs, deployment, demo video (no ffmpeg), explanation PDF.
**Blockers/notes:** local Postgres password unknown -> using embedded PG for dev/tests (`npm run devdb`). No Docker/Redis/ffmpeg on this machine.
