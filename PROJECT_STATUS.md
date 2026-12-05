# AgentSphere status (2026-11-29)

> **Update 2026-12-06:** deployed to Azure at https://agentsphere-pxnar.malaysiawest.cloudapp.azure.com with HTTPS; smoke test and backup/restore check passed (evidence/assessment-14-deployment/). GitHub Actions has run successfully. This supersedes statements below that deployment, Docker or CI were never run. See docs/deployment.md for limitations.

**Verified here:** API 32 tests (real Postgres), web 7 unit + 6 Playwright E2E, ai-gateway 8, document-service 12 (+benchmark), production `next build`, full local stack, real recorded demo video (webm), rendered ER/architecture diagrams, 10-page explanation PDF, per-assessment evidence READMEs.
**Mocked/unverified:** model provider (mock; Anthropic adapter needs a key), embeddings, Postgres job queue (no Redis), synthetic tools, Docker files and GitHub Actions (never run), OpenAPI/Postman hand-maintained.
**Not done:** deployment/HTTPS/backups/monitoring, visual workflow canvas, UI streaming + member management, branch protection, evaluator failure drill, GitHub remote.
See reports/final-assessment/FINAL_PROJECT_REPORT.md and TODO.md.
