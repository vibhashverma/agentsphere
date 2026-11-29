# AgentSphere: Complete Project Explanation

*Project 09: Multi-Tenant AI Agent, Knowledge & Workflow Automation Platform. Prepared for live technical review. All data is synthetic.*

## 1. Executive summary
AgentSphere lets organizations (tenants) configure AI agents with versioned prompts, a per-agent tool allowlist, knowledge sources, usage limits and human approval, and run them under hard server-side limits. A Next.js UI talks to an Express API (the system of record on PostgreSQL); two small FastAPI services handle model-provider abstraction and document processing. **Honest status:** the core platform, UI, tests and a recorded demo exist and pass locally. Docker files, GitHub Actions and the real-provider adapter were written but never executed. See section 43.

## 2. Problem statement and objectives
Companies want agents that act on their behalf, but an agent that can read another customer's documents, call an unapproved tool, leak a secret or loop until the bill explodes is unacceptable. Objectives: (1) isolate tenants completely; (2) treat model output and retrieved text as untrusted; (3) bound every execution by steps, tokens, cost and time; (4) require human approval for risky tools; (5) keep a full trace and audit trail.

## 3. Users and roles
| Role | Can do |
|---|---|
| Owner | everything in the tenant incl. plan, API keys, secrets |
| AI Builder | agents, prompts, tools, knowledge; run and read |
| Workflow Operator | run executions, decide approvals, read |
| Auditor | read-only plus audit log |
| Platform Administrator | cross-tenant overview, suspend/reactivate tenants (no tenant data editing) |

Permissions live in one matrix (`apps/api/src/rbac.ts`). The tenant in the URL is checked against `memberships` on every request; the UI hides controls only as a convenience.

## 4. Architecture
![Architecture](../../database/diagrams/architecture.png)

Express owns all business data. FastAPI services are stateless and never receive tenant ids. Orchestrator and worker live in the Express codebase to share transactions (see DECISIONS.md). Request path for an agent run: JWT, membership lookup, permission check, quota check and idempotency key, retrieval (tenant-filtered), model call with retry and fallback, tool gate (allowlist, enabled, schema, approval), persisted step, repeat until final or a limit trips.

## 5. Technology and reasoning
Next.js App Router + TypeScript + Tailwind + TanStack Query (typed, accessible UI; server state caching); Express + zod (explicit validation at the boundary); raw SQL via `pg` (composite foreign keys, `FOR UPDATE`, `SKIP LOCKED` are clearer without an ORM); PostgreSQL (constraints and transactions are the integrity layer); FastAPI + Pydantic (bounded Python services with typed contracts); vitest, supertest, Playwright, pytest for tests.

## 6. Database design
![ER diagram](../../database/diagrams/er.png)

Every tenant-owned table has `tenant_id`. Links between tenant tables use composite foreign keys `(tenant_id, id)`, so the database itself rejects a cross-tenant reference (tested by trying to link another tenant's tool). Other integrity features: CHECK constraints on limits, append-only `audit_logs` (trigger), unique idempotency keys on executions and tool calls, partial unique index allowing one pending approval per execution, indexes on `(tenant_id, started_at)` and similar hot paths. Migrations are numbered SQL files applied by a small runner.

## 7. Tenant isolation (three layers)
1. Middleware: membership (or a tenant-bound API key) required. 2. Every query filters by `tenant_id`; another tenant's id returns 404. 3. Composite FKs in the database. Test: tenant B uploads a document containing "PHOENIX-TANGO"; tenant A's agent and search never see it.

## 8. Authentication and authorization
15-minute access JWT plus single-use rotating refresh tokens stored hashed; logout bumps `token_version`, instantly revoking access tokens. Passwords use bcrypt. API keys: random `ask_` secrets stored as SHA-256 hashes, tenant-bound, limited to read/run scopes (they can never carry write or admin scopes). Secrets are AES-256-GCM encrypted at rest and write-only.

## 9. Agent builder and prompt versioning
Agents carry provider/model, temperature, max steps/tokens/cost/time, a tool allowlist and knowledge sources. Prompt versions are immutable rows; publishing sets the active version; rollback is publishing an older one. Numbering is serialised with a row lock on the agent. UI shows history and rollback.

## 10. Tool registry and security
Tools have an input JSON schema (a validated subset), a schema version column, an enabled flag and a requires-approval flag. A model-requested tool call is accepted only if the tool is on the agent's allowlist, enabled, and its arguments validate against the schema (no extra keys). Built-in tools are synthetic (`echo`, `lookup_order`, `send_email` mock). Custom tools are mock endpoints returning canned results.

## 11. Knowledge pipeline, retrieval, embeddings
Upload (multipart, 2 MB cap, type allowlist, binary sniffing, SHA-256 duplicate rejection) creates a document and a job. The worker (Postgres `SKIP LOCKED` queue, 3 attempts then `failed`) extracts text, chunks (800 chars, 100 overlap), embeds and stores chunks idempotently (delete and rebuild, which doubles as re-index). PDF and DOCX go through the Python document-service (pypdf, python-docx; magic-byte validation; corrupt files return 422). Embeddings are a **mock** 128-d hashing embedder; vectors are `real[]` with cosine computed in the app (pgvector unavailable locally). Retrieval is filtered by tenant and by the agent's linked sources.

## 12. Model gateway and provider integrations
The FastAPI gateway defines a provider interface, validates requests (Pydantic), applies a timeout and one retry, falls back to the mock adapter (result labelled `*-fallback`), measures tokens and estimated cost, exposes `/health/providers` and a streaming endpoint. The Anthropic adapter reads its key from the environment and is **unverified** without one. It currently returns final text only (no tool calling).

## 13. Orchestration, workflow execution, approvals, state
`runLoop` is resumable: all state is in `executions`, `execution_steps`, `tool_executions`. Limits are checked before every model call. Tool side effects use a unique idempotency key, so retries never repeat them. When a tool requires approval the run becomes `awaiting_approval`; a decision is one conditional UPDATE (exactly one winner; the other request gets 409), and approval resumes the run once. Workflows are immutable versions of ordered steps (agent, approval gate, condition) with persisted runs that pause at gates. There is no visual canvas; the builder is structured (add, reorder, remove steps).

## 14. Usage, quotas, billing simulation
Every model call writes a `usage_records` row. Monthly token and cost quotas come from a simulated plan (free/pro/enterprise); exhausting them returns 429. No real payments exist.

## 15. Security and prompt-injection defenses
Retrieved text is wrapped as untrusted and scanned for injection phrases (flagged in the trace, still gated). The decisive defense is structural: even a fully obedient model cannot act outside the allowlist, schemas, approvals and limits, because those are enforced in the backend. Model output is redacted for secret-shaped strings and rendered as plain text in the UI. The mock provider deliberately obeys `[[tool:...]]` directives anywhere in the prompt so tests can prove this.

## 16. Testing
| Suite | Result (2026-11-29) |
|---|---|
| API (vitest, supertest, real PostgreSQL) | 32 passed |
| Web unit (vitest + RTL) | 7 passed |
| Web E2E (Playwright, real stack) | 6 passed |
| ai-gateway (pytest) | 8 passed |
| document-service (pytest, incl. benchmark) | 12 passed |

Coverage includes success, invalid input, authorization, and failure paths: cross-tenant access, unauthorized tools, bad arguments, injection, infinite loop, token/cost limits, malformed model output, provider outage, duplicate requests, concurrent double approval, quota, secrets, audit immutability. No coverage percentage was measured.

## 17. Frontend
Screens: login/register, overview (usage, quota bar, plan simulation), agents with prompt versions, workflows, knowledge, tools, run with trace, executions, approvals, audit, admin console. Form validation (zod) with accessible errors (`aria-invalid`, `role=alert`), loading, empty and error states, keyboard-operable native controls, skip link. Not implemented: streaming display in the UI (the API supports SSE), a visual node canvas, prompt diff view, per-user management screens.

![Execution trace](../../evidence/assessment-01-frontend/execution-trace.png)
![Workflow approval](../../evidence/assessment-01-frontend/workflow-approval.png)
![Workflow builder](../../evidence/assessment-01-frontend/workflow-builder.png)

## 18. Local setup, Docker, Git, CI/CD, deployment
Local no-Docker setup is documented in README.md and verified (embedded PostgreSQL binaries, Node, Python venv). `docker-compose.yml` and Dockerfiles exist but were **never run** (Docker not installed). `.github/workflows/ci.yml` (tests, typecheck, audit, docker build, manual-approval deploy job) was **never executed** (no remote). **No deployment, HTTPS, backups or monitoring stack exist.** Git: commits are small and meaningful; branch protection and PR review rules are recommended in practice but not configured.

## 19. Observability
Structured JSON logs (pino) with request IDs echoed in `x-request-id` and error bodies; `/health`, `/ready`, `/metrics` (three counters); graceful shutdown on SIGTERM; audit log correlates actions with request IDs.

## 20. Incident simulations
Five scenarios (cost spike, runaway loop, provider outage, cross-tenant retrieval, wrong tool execution) are reproduced in tests with controls and regression tests listed in `docs/incidents/INCIDENTS.md`. They are simulations, not real incidents.

## 21. Assessment completion statuses
| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | Completed and verified (no visual canvas) |
| 02 | Backend | Completed and verified |
| 03 | Data architecture | Completed and verified; ER diagram rendered |
| 04 | Security | Completed and verified by tests |
| 05 | Python document pipeline | Completed and verified; embeddings mocked |
| 06 | FastAPI gateway | Implemented and tested; real provider unverified; no tool calls |
| 07 | Orchestration | Completed and verified; workflows are sequential steps |
| 08 | Provider integrations | Partially completed: mock provider and in-Postgres vectors; real adapter unverified |
| 09 | Docker | Implemented, not verified |
| 10 | Prompt/Git governance | Partially completed (versioning, rollback; no branch protection) |
| 11 | CI/CD and evals | Implemented, not verified; no real scanner or eval dataset |
| 12 | Safety and reliability tests | Completed and verified (inside API suite) |
| 13 | API documentation | Completed (hand-maintained OpenAPI + Postman, not auto-checked) |
| 14 | Deployment | Not completed |
| 15 | Incident simulation | Simulated; RCA doc written |

## 22. Demo video
`videos/final-demo/AgentSphere_Project_Demo.webm`, recorded from the real running app with captions (about 1.5 minutes, WebM because no ffmpeg exists for MP4 conversion; shorter than the 8 to 15 minute target).

## 23. Challenges and solutions
Vitest 5 failed to start, so Vitest 3 is pinned. The local PostgreSQL password was unknown, so tests and dev use embedded real PostgreSQL. Port 3000 was occupied, so the web app uses 3100. Next.js CSS needed the scaffold's turbopack rule; a screenshot review caught the missing styles.

## 24. Known limitations
Mock model, embeddings and tools; hash embeddings are not semantic; O(n) retrieval; tokens in localStorage (httpOnly cookies recommended); gateway lacks tool calling; no Redis/BullMQ; no pagination UI; no email invitations or user management screens (memberships are created in the database/seed); admin cannot view tenant data by design; OpenAPI may drift from routes.

## 25. Future improvements
Real provider tool-calling and verification, pgvector, Redis/BullMQ, visual workflow canvas, SSE streaming in the UI, httpOnly cookie sessions, tenant member management, deployment with HTTPS and backups, auto-generated OpenAPI from zod schemas, dataset-driven prompt evals in CI.

## 26. Interview preparation
**30-second pitch.** AgentSphere is a multi-tenant platform where companies configure AI agents and run them safely. The key idea is that safety is enforced by the backend, not the prompt: tenant isolation in the database, tool allowlists, schema validation, human approval and hard step, token and cost limits, all tested.

**2-minute explanation.** A user signs in to the Next.js UI, which proxies to an Express API. Every tenant route checks the user's membership and role. An agent has a versioned prompt, a tool allowlist, knowledge sources and limits. Running it starts an execution whose state is persisted step by step. Retrieval is filtered by tenant; model output is untrusted. If the model asks for a tool, the server checks allowlist, enabled flag and argument schema, and pauses for human approval when required; the approval is a single atomic update so it runs once. Usage is metered and a monthly quota returns 429. Documents are processed by a Python service and a worker with retries. Everything is covered by tests against a real PostgreSQL.

**5-minute architecture walk-through.** Trace "run agent": browser to Next rewrite to Express; `authUser` verifies the JWT and `token_version`; tenant middleware checks membership and tenant status; `need('execution:run')`; `startExecution` checks the quota, dedupes by idempotency key and inserts the execution; `runLoop` loads persisted steps, retrieves tenant-scoped chunks, calls the model through `completeWithFallback`, records usage, then handles a final answer, a malformed reply (fail safely) or a tool call (gate, approval, idempotent run); each step is written to `execution_steps` and shown in the trace. Failure handling: retries once then falls back; limits persisted; crash recovery by resuming from stored steps.

**Q&A**
- *How do you stop cross-tenant leaks?* Membership check, tenant filter in every query, composite foreign keys; tests include a foreign source id and a direct SQL insert.
- *Is prompt injection solved?* No. We assume the model can be fooled; damage is bounded by server-side allowlists, schemas, approvals and limits. Flagging is only a signal.
- *Why raw SQL?* Composite FKs, row locks and SKIP LOCKED are explicit; trade-off is boilerplate.
- *How do you avoid double approval?* `UPDATE ... WHERE status='pending' RETURNING`; the loser gets 409; test fires two requests concurrently.
- *Why no Redis?* Not installable locally; Postgres queue gives retries and dead-lettering; BullMQ is the scale-up path.
- *What is mocked?* Model provider, embeddings, tools and billing; the real Anthropic adapter is unverified.
- *How would you scale retrieval?* pgvector with an ANN index per tenant filter.
- *What would you change first for production?* httpOnly cookie sessions, HTTPS and a reverse proxy, backups, real provider verification, alerting.

## 27. Conclusion
The platform's core claim, that an agent cannot read other tenants' data, call unauthorized tools, leak secrets or exceed limits, is backed by automated tests against a real database. Remaining work is mostly operational (Docker verification, CI execution, deployment) and depth (real provider, richer workflows).
