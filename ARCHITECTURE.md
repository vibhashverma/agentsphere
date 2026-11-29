# Architecture

```
Browser -> Next.js (rewrites /api/v1/*) -> Express API --+-- PostgreSQL (system of record)
                                              |          +-- jobs table (SKIP LOCKED) <- worker (same codebase)
                                              +-- ai-gateway (FastAPI) -> provider adapters (mock | anthropic)
                                              +-- document-service (FastAPI) : extract/chunk/embed (stateless)
```
**Ownership:** every entity lives in PostgreSQL and is written only by the Express API. Python services are stateless and receive no tenant data beyond the bytes/prompt they process; tenant_id is never sent to or trusted from them.

**Request path (agent run):** JWT -> membership lookup (tenant from URL is checked against `memberships`, never trusted) -> permission check (RBAC matrix in `src/rbac.ts`) -> `startExecution` (quota check, idempotency key) -> `runLoop`: retrieval (tenant+agent-source filtered) -> model call (retry, fallback) -> tool call gate (allowlist, enabled, schema, approval) -> persisted step -> repeat until final or a limit trips.

**Tenant isolation, 3 layers:** (1) middleware membership check, (2) every query filters `tenant_id`, foreign tenant ids return 404, (3) composite FKs `(tenant_id,id)` make cross-tenant links impossible at the DB.

**Execution state** is entirely in `executions`/`execution_steps`/`tool_executions`; a run paused for approval (or interrupted) resumes from persisted steps. Tool side effects are keyed (`execution:seq` / `approval:<id>`) in a unique index, so retries never repeat them.

**Concurrency:** prompt-version numbering serialised with `SELECT ... FOR UPDATE` on the agent; approval decisions are a single conditional `UPDATE ... WHERE status='pending'` (exactly one winner); one pending approval per execution (partial unique index).

**ER overview:** tenants 1-* memberships *-1 users; tenants 1-* agents; agents 1-* prompt_versions; agents *-* tools (agent_tools = allowlist); agents *-* knowledge_sources; sources 1-* documents 1-* chunks; agents 1-* executions 1-* steps/tool_executions/approval_requests; tenants 1-* usage_records, api_keys, secrets, audit_logs; tenants 1-1 subscriptions. (A rendered ER diagram is still to do.)
