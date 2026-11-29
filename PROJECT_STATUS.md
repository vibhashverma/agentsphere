# AgentSphere status (2026-11-29)
**Verified (ran and passed here):** API 29 tests (real Postgres); web 7 unit + 4 Playwright E2E with real screenshots (evidence/assessment-01-frontend); ai-gateway 8 pytest; document-service 12 pytest (+benchmark); production `next build`; full local stack (Postgres, API, worker, 2 FastAPI services, web) ran together.
**Mocked/unverified:** model provider (mock only; Anthropic adapter needs a key), embeddings (hash), job queue (Postgres, no Redis), tools (synthetic), Docker files and GitHub Actions (written, never executed), OpenAPI/Postman (hand-maintained).
**Not done:** visual workflow canvas / workflow definitions, admin UI, Redis/BullMQ, ER diagram image, deployment/HTTPS/backups, demo video (no ffmpeg), explanation PDF, final report, evidence READMEs per assessment.
**Environment:** no Docker/Redis/ffmpeg; local Postgres password unknown so dev uses embedded Postgres. Port 3000 is occupied by another app, web uses 3100.
