# Incident simulations (Assessment 15)

**Honesty note:** these are *simulated* in the automated test suite (`apps/api/test/platform.test.ts`); none happened in production, and no evaluator-injected failure has been handled yet. Each section states the reproduction, the control that stops it, and the regression test.

| # | Incident | Reproduce | Root cause class | Control | Regression test |
|---|---|---|---|---|---|
| 1 | Token-cost spike | Run with `[[expensive]]`/`[[loop]]` and tiny budgets | Unbounded spend per run and per tenant | per-agent `max_tokens`/`max_cost_usd` checked before every model call (a $0 budget makes zero calls); monthly tenant quota returns 429 | "stops on token and cost limits", "enforces monthly quota" |
| 2 | Runaway agent loop | `[[loop]]` makes the mock call a tool forever | No step bound | `max_steps` (DB check 1..25), timeout deadline persisted at start | "stops infinite loops at max_steps" |
| 3 | Provider outage | `[[fail]]` throws from the provider | Single provider dependency | 1 retry then labelled `mock-fallback`; if the gateway is unreachable the run fails with `model_unavailable` (no stack to client) | "falls back to the mock adapter during a provider outage"; gateway pytest `test_total_outage_is_safe_error` |
| 4 | Cross-tenant retrieval | Foreign source id in search / agent link; poisoned query text | Missing tenant filter would leak chunks | tenant filter in every query, composite FKs, 404 for foreign ids | "retrieval never returns another tenant's knowledge", FK test |
| 5 | Incorrect/unauthorized tool execution | Prompt-injected `[[tool:send_email ...]]` in a retrieved document | Model output/retrieved text treated as instructions | retrieved text wrapped as untrusted; allowlist + schema validation + approval gate enforced server-side; nothing executes | "prompt injection ... cannot trigger a non-allowlisted tool", approval tests |

Prevention/recovery: limits are DB-persisted so restarts do not reset them; failed ingestion jobs are parked as `failed` for manual re-run; audit log (append-only) plus `request_id` correlate user action to execution. Not done: alerting thresholds, dashboards, a live-fire drill against a deployed system.
