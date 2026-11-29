import type { Db } from './db.js';
import { HttpError } from './errors.js';
import { completeWithFallback, type ModelClient } from './gateway.js';
import { detectInjection, redactSecrets, validateArgs, wrapUntrusted } from './guard.js';
import { cosine, hashEmbedder } from './retrieval.js';

export type StepEmit = (kind: string, detail: unknown) => void;
const TOP_K = 3;

// Builtin tool implementations (synthetic/mock side effects only).
const BUILTINS: Record<string, (a: any) => unknown> = {
  echo: (a) => ({ echoed: a.text }),
  lookup_order: (a) => ({ order_id: a.order_id, status: 'shipped', synthetic: true }),
  send_email: (a) => ({ queued: true, to: a.to, mock: true }),
};

export async function checkQuota(db: Db, tenantId: string) {
  const { rows } = await db.query(
    `SELECT s.monthly_token_quota, s.monthly_cost_quota_usd,
       COALESCE(SUM(u.tokens_in+u.tokens_out),0)::bigint AS tokens, COALESCE(SUM(u.cost_usd),0)::float AS cost
     FROM subscriptions s LEFT JOIN usage_records u ON u.tenant_id=s.tenant_id AND u.created_at >= date_trunc('month', now())
     WHERE s.tenant_id=$1 GROUP BY s.tenant_id`, [tenantId]);
  const r = rows[0]; if (!r) return;
  if (Number(r.tokens) >= Number(r.monthly_token_quota) || r.cost >= Number(r.monthly_cost_quota_usd))
    throw new HttpError(429, 'quota_exceeded', 'Monthly usage quota exhausted for this plan');
}

export async function startExecution(db: Db, p: { tenantId: string; userId: string | null; agentId: string; input: string; idempotencyKey?: string }, client: ModelClient, emit: StepEmit = () => {}) {
  const a = await db.query('SELECT * FROM agents WHERE id=$1 AND tenant_id=$2', [p.agentId, p.tenantId]);
  const agent = a.rows[0]; if (!agent) throw new HttpError(404, 'not_found', 'agent not found');
  if (agent.active_prompt_version == null) throw new HttpError(409, 'no_prompt', 'agent has no published prompt version');
  await checkQuota(db, p.tenantId);
  if (p.idempotencyKey) { // duplicate request -> return the original execution
    const dup = await db.query('SELECT id FROM executions WHERE tenant_id=$1 AND idempotency_key=$2', [p.tenantId, p.idempotencyKey]);
    if (dup.rows[0]) return getExecution(db, p.tenantId, dup.rows[0].id);
  }
  const ins = await db.query(
    `INSERT INTO executions (tenant_id, agent_id, user_id, prompt_version, provider, model, input, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id`,
    [p.tenantId, p.agentId, p.userId, agent.active_prompt_version, agent.provider, agent.model, p.input, p.idempotencyKey ?? null]);
  if (!ins.rows[0]) { const d = await db.query('SELECT id FROM executions WHERE tenant_id=$1 AND idempotency_key=$2', [p.tenantId, p.idempotencyKey]); return getExecution(db, p.tenantId, d.rows[0].id); }
  return runLoop(db, p.tenantId, ins.rows[0].id, client, emit);
}

export async function getExecution(db: Db, tenantId: string, id: string) {
  const e = await db.query('SELECT * FROM executions WHERE id=$1 AND tenant_id=$2', [id, tenantId]);
  if (!e.rows[0]) throw new HttpError(404, 'not_found', 'execution not found');
  const s = await db.query('SELECT seq, kind, detail, created_at FROM execution_steps WHERE execution_id=$1 ORDER BY seq', [id]);
  return { ...e.rows[0], steps: s.rows };
}

async function addStep(db: Db, ex: any, kind: string, detail: unknown, emit: StepEmit) {
  await db.query(
    `INSERT INTO execution_steps (execution_id, tenant_id, seq, kind, detail)
     VALUES ($1,$2,(SELECT COALESCE(MAX(seq),0)+1 FROM execution_steps WHERE execution_id=$1),$3,$4)`,
    [ex.id, ex.tenant_id, kind, JSON.stringify(detail)]);
  emit(kind, detail);
}

async function finish(db: Db, id: string, status: string, fields: { output?: string; error?: string } = {}) {
  await db.query(`UPDATE executions SET status=$2, output=$3, error=$4, finished_at=now() WHERE id=$1 AND status IN ('running')`, [id, status, fields.output ?? null, fields.error ?? null]);
}

async function runTool(db: Db, ex: any, name: string, args: unknown, key: string): Promise<unknown> {
  // Idempotent: a repeated key returns the recorded result and never re-executes the side effect.
  const ins = await db.query(
    `INSERT INTO tool_executions (tenant_id, execution_id, tool_name, idempotency_key, arguments) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id`, [ex.tenant_id, ex.id, name, key, JSON.stringify(args)]);
  if (!ins.rows[0]) { const r = await db.query('SELECT result FROM tool_executions WHERE tenant_id=$1 AND idempotency_key=$2', [ex.tenant_id, key]); return r.rows[0]?.result; }
  const impl = BUILTINS[name]; const result = impl ? impl(args) : { ok: true, mock: true };
  await db.query('UPDATE tool_executions SET result=$1 WHERE id=$2', [JSON.stringify(result), ins.rows[0].id]);
  return result;
}

// Resumable loop: all state lives in the DB, so a crash or approval pause can continue from the persisted steps.
export async function runLoop(db: Db, tenantId: string, executionId: string, client: ModelClient, emit: StepEmit = () => {}) {
  const load = async () => (await db.query('SELECT * FROM executions WHERE id=$1 AND tenant_id=$2', [executionId, tenantId])).rows[0];
  let ex = await load();
  const agent = (await db.query('SELECT * FROM agents WHERE id=$1 AND tenant_id=$2', [ex.agent_id, tenantId])).rows[0];
  const prompt = (await db.query('SELECT system_prompt FROM prompt_versions WHERE agent_id=$1 AND version=$2 AND tenant_id=$3', [ex.agent_id, ex.prompt_version, tenantId])).rows[0].system_prompt;
  const steps = (await db.query('SELECT kind, detail FROM execution_steps WHERE execution_id=$1 ORDER BY seq', [executionId])).rows;
  const transcript: { tool: string; result: unknown }[] = steps.filter((s) => s.kind === 'tool').map((s) => ({ tool: s.detail.tool, result: s.detail.result }));
  let context = steps.find((s) => s.kind === 'retrieval')?.detail.context ?? '';

  if (!steps.some((s) => s.kind === 'retrieval')) {
    const q = await db.query(
      `SELECT c.content, c.embedding, d.filename FROM chunks c JOIN agent_knowledge ak ON ak.source_id=c.source_id AND ak.tenant_id=c.tenant_id AND ak.agent_id=$1
       JOIN documents d ON d.id=c.document_id AND d.tenant_id=c.tenant_id WHERE c.tenant_id=$2`, [ex.agent_id, tenantId]);
    const qv = hashEmbedder.embed(ex.input);
    const top = q.rows.map((r) => ({ ...r, score: cosine(qv, r.embedding) })).filter((r) => r.score > 0.05).sort((a, b) => b.score - a.score).slice(0, TOP_K);
    const flagged = top.flatMap((t) => detectInjection(t.content));
    context = top.map((t) => wrapUntrusted(t.content)).join('\n');
    await addStep(db, ex, 'retrieval', { hits: top.map((t) => ({ file: t.filename, score: +t.score.toFixed(3) })), context, injection_flags: flagged }, emit);
    if (flagged.length) await addStep(db, ex, 'guardrail', { event: 'possible_prompt_injection_in_context', patterns: flagged, action: 'context kept as untrusted data; tools still gated' }, emit);
  }

  // An approved request that has not yet executed is run first (key is stable => no duplicate side effects).
  const approved = (await db.query(`SELECT * FROM approval_requests WHERE execution_id=$1 AND tenant_id=$2 AND status='approved' ORDER BY created_at`, [executionId, tenantId])).rows;
  for (const ap of approved) {
    const done = await db.query('SELECT 1 FROM execution_steps WHERE execution_id=$1 AND kind=\'tool\' AND detail->>\'approval_id\'=$2', [executionId, ap.id]);
    if (done.rowCount) continue;
    const result = await runTool(db, ex, ap.tool_name, ap.arguments, `approval:${ap.id}`);
    transcript.push({ tool: ap.tool_name, result });
    await addStep(db, ex, 'tool', { tool: ap.tool_name, args: ap.arguments, result, approval_id: ap.id }, emit);
    ex = await load();
  }

  const deadline = new Date(ex.started_at).getTime() + agent.timeout_ms;
  for (;;) {
    ex = await load();
    if (ex.status !== 'running') return getExecution(db, tenantId, executionId); // cancelled / finished elsewhere
    const limit = ex.step_count >= agent.max_steps ? 'max_steps' : ex.tokens_in + ex.tokens_out >= agent.max_tokens ? 'max_tokens'
      : Number(ex.cost_usd) >= Number(agent.max_cost_usd) ? 'max_cost' : Date.now() > deadline ? 'timeout' : null;
    if (limit) { await addStep(db, ex, 'guardrail', { event: 'limit_exceeded', limit }, emit); await finish(db, executionId, 'limit_exceeded', { error: `limit exceeded: ${limit}` }); return getExecution(db, tenantId, executionId); }

    let res;
    try { res = await completeWithFallback(client, { provider: ex.provider, model: ex.model, system: prompt, context, input: ex.input, transcript, temperature: Number(agent.temperature) }); }
    catch (e) { await finish(db, executionId, 'failed', { error: 'model_unavailable' }); return getExecution(db, tenantId, executionId); }
    await db.query('UPDATE executions SET step_count=step_count+1, tokens_in=tokens_in+$2, tokens_out=tokens_out+$3, cost_usd=cost_usd+$4 WHERE id=$1', [executionId, res.tokensIn, res.tokensOut, res.costUsd]);
    await db.query('INSERT INTO usage_records (tenant_id, execution_id, provider, model, tokens_in, tokens_out, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tenantId, executionId, res.provider, ex.model, res.tokensIn, res.tokensOut, res.costUsd]);
    await addStep(db, ex, 'model', { provider: res.provider, kind: res.reply.kind, tokens: res.tokensIn + res.tokensOut, cost_usd: res.costUsd }, emit);

    const reply = res.reply;
    if (reply.kind === 'malformed') { await addStep(db, ex, 'guardrail', { event: 'malformed_model_output' }, emit); await finish(db, executionId, 'failed', { error: 'malformed_model_output' }); return getExecution(db, tenantId, executionId); }
    if (reply.kind === 'final') { await finish(db, executionId, 'succeeded', { output: redactSecrets(reply.text) }); return getExecution(db, tenantId, executionId); }

    // Tool call from the model: untrusted. Enforce allowlist, enabled flag, schema, then approval.
    const tool = (await db.query(
      `SELECT t.* FROM tools t JOIN agent_tools at ON at.tool_id=t.id AND at.tenant_id=t.tenant_id
       WHERE t.tenant_id=$1 AND at.agent_id=$2 AND t.name=$3 AND t.enabled`, [tenantId, ex.agent_id, reply.tool])).rows[0];
    let denied: string | null = null;
    if (!tool) denied = 'tool_not_allowed'; else denied = validateArgs(tool.input_schema, reply.args) ? 'invalid_arguments' : null;
    if (denied) {
      const result = { error: denied };
      await addStep(db, ex, 'guardrail', { event: denied, tool: reply.tool }, emit);
      transcript.push({ tool: reply.tool, result }); await addStep(db, ex, 'tool', { tool: reply.tool, args: reply.args, result, blocked: true }, emit);
      continue;
    }
    if (tool.requires_approval) {
      await db.query(`INSERT INTO approval_requests (tenant_id, execution_id, tool_name, arguments) VALUES ($1,$2,$3,$4)`, [tenantId, executionId, tool.name, JSON.stringify(reply.args)]);
      await db.query(`UPDATE executions SET status='awaiting_approval' WHERE id=$1`, [executionId]);
      await addStep(db, ex, 'approval', { tool: tool.name, args: reply.args, state: 'requested' }, emit);
      return getExecution(db, tenantId, executionId);
    }
    const seq = (await db.query('SELECT COALESCE(MAX(seq),0)+1 AS n FROM execution_steps WHERE execution_id=$1', [executionId])).rows[0].n;
    const result = await runTool(db, ex, tool.name, reply.args, `${executionId}:${seq}`);
    transcript.push({ tool: tool.name, result });
    await addStep(db, ex, 'tool', { tool: tool.name, args: reply.args, result }, emit);
  }
}
