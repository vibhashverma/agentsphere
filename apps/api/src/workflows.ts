import { z } from 'zod';
import type { Db } from './db.js';
import { HttpError } from './errors.js';
import type { ModelClient } from './gateway.js';
import { startExecution } from './orchestrator.js';

// Step types: agent (run an agent; {{input}} / {{prev}} templating), approval (human gate), condition (stop unless prev contains text).
export const stepSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agent'), agentId: z.string().uuid(), prompt: z.string().min(1).max(4000) }),
  z.object({ type: z.literal('approval'), message: z.string().max(500).default('Approval required') }),
  z.object({ type: z.literal('condition'), contains: z.string().min(1).max(200) }),
]);
export const stepsSchema = z.array(stepSchema).min(1).max(20);
export type Step = z.infer<typeof stepSchema>;

const render = (tpl: string, input: string, prev: string) => tpl.replaceAll('{{input}}', input).replaceAll('{{prev}}', prev);

// Resumable: progress lives in workflow_runs, so approval pauses and restarts continue from current_step.
export async function advance(db: Db, tenantId: string, runId: string, client: ModelClient, userId: string | null) {
  for (;;) {
    const run = (await db.query('SELECT * FROM workflow_runs WHERE id=$1 AND tenant_id=$2', [runId, tenantId])).rows[0];
    if (run.status !== 'running') return run;
    const steps: Step[] = (await db.query('SELECT steps FROM workflow_versions WHERE workflow_id=$1 AND version=$2', [run.workflow_id, run.version])).rows[0].steps;
    if (run.current_step >= steps.length) { await db.query(`UPDATE workflow_runs SET status='succeeded' WHERE id=$1 AND status='running'`, [runId]); continue; }
    const step = steps[run.current_step]; const outputs: string[] = run.state.outputs; const prev = outputs.at(-1) ?? '';
    const save = (extra: string, patch: object = {}) => db.query(
      `UPDATE workflow_runs SET current_step=current_step+1, state=jsonb_set(state,'{outputs}', state->'outputs' || to_jsonb($2::text)) WHERE id=$1 AND status='running'`, [runId, extra]).then(() => patch);
    if (step.type === 'condition') {
      if (!prev.includes(step.contains)) { await db.query(`UPDATE workflow_runs SET status='succeeded', error=$2 WHERE id=$1`, [runId, `stopped: condition "${step.contains}" not met`]); continue; }
      await save(prev); continue;
    }
    if (step.type === 'approval') {
      // gate is an approval_request tied to a placeholder execution so it appears in the normal approvals queue
      const ex = (await db.query(`INSERT INTO executions (tenant_id, agent_id, user_id, prompt_version, provider, model, input, status)
        SELECT $1, a.id, $2, 1, 'workflow', 'gate', $3, 'awaiting_approval' FROM agents a WHERE a.tenant_id=$1 LIMIT 1 RETURNING id`, [tenantId, userId, `workflow ${runId}: ${step.message}`])).rows[0];
      if (!ex) throw new HttpError(409, 'no_agent', 'create at least one agent before using approval steps');
      await db.query(`INSERT INTO approval_requests (tenant_id, execution_id, tool_name, arguments) VALUES ($1,$2,'workflow_gate',$3)`, [tenantId, ex.id, JSON.stringify({ message: step.message, workflow_run: runId })]);
      await db.query(`UPDATE workflow_runs SET status='awaiting_approval', pending_execution_id=$2 WHERE id=$1`, [runId, ex.id]);
      return (await db.query('SELECT * FROM workflow_runs WHERE id=$1', [runId])).rows[0];
    }
    const ex = await startExecution(db, { tenantId, userId, agentId: step.agentId, input: render(step.prompt, run.input, prev), idempotencyKey: `wf:${runId}:${run.current_step}` }, client);
    if (ex.status !== 'succeeded') { await db.query(`UPDATE workflow_runs SET status='failed', error=$2 WHERE id=$1`, [runId, `step ${run.current_step} ${ex.status}: ${ex.error ?? ''}`]); continue; }
    await save(ex.output ?? '');
  }
}

// Called after a decision on a workflow gate.
export async function resumeAfterGate(db: Db, tenantId: string, executionId: string, approved: boolean, client: ModelClient, userId: string | null) {
  const run = (await db.query(`SELECT id FROM workflow_runs WHERE tenant_id=$1 AND pending_execution_id=$2 AND status='awaiting_approval'`, [tenantId, executionId])).rows[0];
  if (!run) return null;
  if (!approved) { await db.query(`UPDATE workflow_runs SET status='cancelled', error='approval_rejected' WHERE id=$1`, [run.id]); return run.id; }
  await db.query(`UPDATE workflow_runs SET status='running', current_step=current_step+1, pending_execution_id=NULL, state=jsonb_set(state,'{outputs}', state->'outputs' || jsonb_build_array(COALESCE(state->'outputs'->-1, '""'::jsonb))) WHERE id=$1`, [run.id]);
  await advance(db, tenantId, run.id, client, userId); return run.id;
}
