# Decisions and trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Raw SQL via `pg` + zod, no ORM | Composite tenant FKs, `FOR UPDATE`, `SKIP LOCKED`, partial indexes are explicit and reviewable | More boilerplate; no generated types |
| Orchestrator + worker inside the Express codebase | Same transactions and tenant checks; avoids a distributed-state microservice | Scale together; split later behind the same functions |
| Postgres job queue instead of Redis/BullMQ | Redis is not installable on the dev box; one fewer moving part; retry/dead-letter implemented (3 attempts, then `failed`) | Lower throughput; Redis/BullMQ is the production upgrade path |
| Embeddings stored as `real[]`, cosine in app | pgvector not available in the embedded Postgres | O(n) per tenant; fine for demo scale, not for large corpora |
| Hash embedder | No embedding provider key | Poor semantic quality; **mock**. Interface allows a real model |
| Embedded PostgreSQL for dev/tests | Local Postgres password unknown; Docker absent | Dev-only; production uses a managed/Docker Postgres |
| Mock provider obeys `[[tool:...]]` anywhere in the prompt | Lets tests prove guards hold against a gullible/injected model | Test-only behaviour, labelled mock |
| Tools are synthetic (`echo`, `lookup_order`, `send_email` mock) | No real side effects with synthetic data | `http_mock` tools return canned results |
| Access JWT 15 min + single-use rotating refresh + `token_version` | Logout revokes access tokens immediately | One extra DB read per request |
| Next.js proxies `/api/v1` | No CORS, API origin hidden | Extra hop |
| Tokens in localStorage | Simple for the assessment | XSS-exposed; httpOnly cookies recommended for production |
| Python gateway returns final text only | Real providers' tool-calling not implemented | Real-provider path cannot drive tools yet |

| CI audit covers production deps only | Pinned vitest 3 (vitest 5 failed to start here) has tinypool/mocker advisories; test-runner only, never shipped | Dev machines/CI run a vulnerable test runner; revisit when vitest 5 works |
