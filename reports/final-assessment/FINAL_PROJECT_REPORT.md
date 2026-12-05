# AgentSphere: Final Project Report (2026-11-29)

> **Update 2026-12-06:** deployed to Azure at https://agentsphere-pxnar.malaysiawest.cloudapp.azure.com with HTTPS; smoke test and backup/restore check passed (evidence/assessment-14-deployment/). GitHub Actions has run successfully. This supersedes statements below that deployment, Docker or CI were never run. See docs/deployment.md for limitations.


## Overview
Multi-tenant AI agent, knowledge and workflow platform (Project 09). Architecture: see ARCHITECTURE.md and `database/diagrams/`. Stack: Next.js + TypeScript + Tailwind + TanStack Query; Express + zod + pg; FastAPI (gateway, document service); PostgreSQL; Playwright, vitest, supertest, pytest.

## Status labels
Completed and verified | Implemented but not verified | Mocked | Partial | Not completed

| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | Completed and verified (structured builder, no canvas) |
| 02 | Backend | Completed and verified |
| 03 | Data architecture | Completed and verified |
| 04 | Security | Completed and verified (tests) |
| 05 | Document pipeline | Completed and verified; embeddings mocked |
| 06 | Model gateway | Implemented and tested; real provider unverified; no tool calls |
| 07 | Orchestration | Completed and verified |
| 08 | Provider integrations | Partial (mock only verified) |
| 09 | Docker | Verified on the Azure VM (production compose; no Redis or separate vector service) |
| 10 | Governance | Partial |
| 11 | CI/CD and evals | Partial: CI passes on GitHub; deploy job is a placeholder; no eval dataset |
| 12 | Safety/reliability tests | Completed and verified |
| 13 | API docs | Completed (hand-maintained) |
| 14 | Deployment | Completed and verified (single VM; backups on-VM only; basic monitoring) |
| 15 | Incidents | Simulated (tests + RCA doc) |

## Test results (run 2026-11-29 on the dev machine)
API 32/32, web unit 7/7, Playwright E2E 6/6, ai-gateway 8/8, document-service 12/12 (includes a chunking benchmark: 600 KB in about 1.5 ms). Captured in `evidence/`. No coverage percentage measured. The API suite is 33/33 as of 2026-12-06; GitHub Actions has since passed.

## Security verification
Verified by tests: tenant isolation (three layers), RBAC matrix, scoped hashed API keys, AES-GCM secrets (tamper test), refresh rotation and logout revocation, tool allowlist, argument schema validation, injection in retrieved text, approval gate and double-approval race, step/token/cost/quota limits, malformed output, provider outage fallback, secret redaction, append-only audit. HTTPS verified on the Azure deployment; CI runs npm audit on production dependencies. Not verified: penetration testing.

## Run it
Live URL and how to read the generated live password: docs/deployment.md. Local run: see README.md. Local demo logins (synthetic): owner@acme.test, builder@acme.test, operator@acme.test, auditor@acme.test, admin@platform.test; password `demo-password-123`. URLs when running: UI http://localhost:3100, API http://localhost:4000, gateway :8001, document service :8002.

## Deliverables
- Video: `videos/final-demo/AgentSphere_Project_Demo.webm` (real recording, about 1.5 minutes, WebM not MP4; shorter than the suggested 8 to 15 minutes).
- PDF: `reports/project-explanation/AgentSphere_Complete_Project_Explanation.pdf` (10 pages; condensed relative to the 56-topic outline) plus the Markdown source.
- Evidence: `evidence/<assessment>/README.md` for all 15 assessments and the capstone.
- OpenAPI and Postman: `docs/api/`.
- GitHub URL: https://github.com/vibhashverma/agentsphere

## Mocks
Model provider, embeddings, built-in tools, billing, vector search (Postgres arrays, not a vector DB), job queue (Postgres, not Redis).

## Limitations and remaining blockers
Backups stay on the same VM; monitoring is basic (health checks, no alerting); CI does not deploy; real provider unverified (needs an API key); no visual workflow canvas; UI lacks streaming display and member management; Redis/BullMQ absent; branch protection not configured; evaluator-introduced failure drill not yet performed.
