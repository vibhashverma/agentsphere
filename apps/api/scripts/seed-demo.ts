// Public demo account (credentials are published in README.md on purpose). Idempotent. Synthetic data only.
import bcrypt from 'bcryptjs';
import { pool, tx } from '../src/db.js';
import { ingest } from '../src/worker.js';
import { sha256 } from '../src/crypto.js';

const EMAIL = 'demo@agentsphere.test';
const doc = Buffer.from('Refund policy: refunds are processed within 14 days of purchase. Shipping takes 2 business days.');
const ids = await tx(async (c) => {
  await c.query('INSERT INTO users (email,password_hash,display_name,is_demo) VALUES ($1,$2,$3,true) ON CONFLICT (email) DO UPDATE SET is_demo=true', [EMAIL, await bcrypt.hash('AgentSphere-Demo-2026', 10), 'Public Demo']);
  if ((await c.query(`SELECT 1 FROM tenants WHERE slug='public-demo'`)).rowCount) return null;
  const t = (await c.query(`INSERT INTO tenants (name,slug) VALUES ('Public Demo','public-demo') RETURNING id`)).rows[0].id;
  await c.query(`INSERT INTO memberships SELECT $1, id, 'operator' FROM users WHERE email=$2`, [t, EMAIL]);
  await c.query('INSERT INTO subscriptions (tenant_id,monthly_token_quota) VALUES ($1,500000)', [t]);
  const tool = async (name: string, schema: object, approval: boolean) => (await c.query(`INSERT INTO tools (tenant_id,name,description,kind,input_schema,requires_approval) VALUES ($1,$2,$3,'builtin',$4,$5) RETURNING id`, [t, name, `${name} (synthetic)`, JSON.stringify(schema), approval])).rows[0].id;
  const echo = await tool('echo', { type: 'object', properties: { text: { type: 'string', maxLength: 500 } }, required: ['text'] }, false);
  const mail = await tool('send_email', { type: 'object', properties: { to: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 2000 } }, required: ['to', 'body'] }, true);
  const src = (await c.query(`INSERT INTO knowledge_sources (tenant_id,name) VALUES ($1,'Policies') RETURNING id`, [t])).rows[0].id;
  const d = (await c.query(`INSERT INTO documents (tenant_id,source_id,filename,mime,size_bytes,content_sha256,raw) VALUES ($1,$2,'policy.txt','text/plain',$3,$4,$5) RETURNING id`, [t, src, doc.length, sha256(doc), doc])).rows[0].id;
  const a = (await c.query(`INSERT INTO agents (tenant_id,name,description,active_prompt_version) VALUES ($1,'Demo assistant','Public demo agent',1) RETURNING id`, [t])).rows[0].id;
  await c.query(`INSERT INTO prompt_versions (tenant_id,agent_id,version,system_prompt) VALUES ($1,$2,1,'You are a helpful support assistant.')`, [t, a]);
  for (const id of [echo, mail]) await c.query('INSERT INTO agent_tools VALUES ($1,$2,$3)', [t, a, id]);
  await c.query('INSERT INTO agent_knowledge VALUES ($1,$2,$3)', [t, a, src]);
  return { t, d };
});
if (ids) await ingest(ids.t, ids.d);
console.log(ids ? 'public demo created' : 'public demo already present');
await pool.end();
