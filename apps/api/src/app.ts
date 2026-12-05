import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import { config } from './config.js';
import { encrypt, randomToken, sha256 } from './crypto.js';
import { pool, tx, type Db } from './db.js';
import { HttpError, bad, forbidden, notFound } from './errors.js';
import { defaultClient, type ModelClient } from './gateway.js';
import { getExecution, runLoop, startExecution } from './orchestrator.js';
import { can, type Perm, type Role } from './rbac.js';
import { chunkText, hashEmbedder } from './retrieval.js';
import { logger } from './logger.js';
import { advance, resumeAfterGate, stepsSchema } from './workflows.js';

interface Ctx { userId: string | null; tenantId: string; role: Role | 'apikey'; perms: Perm[]; isAdmin: boolean }
declare module 'express-serve-static-core' { interface Request { reqId: string; userId?: string; isAdmin?: boolean; ctx?: Ctx; apiKey?: { tenantId: string; scopes: string[] } } }

const metrics = { requests: 0, errors: 0, executions: 0 };
const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res, next).catch(next);
const uuid = z.string().uuid();
const page = (req: Request) => ({ limit: Math.min(Number(req.query.limit) || 25, 100), offset: Math.max(Number(req.query.offset) || 0, 0) });
const BUILTIN_TOOLS = [
  { name: 'echo', description: 'Echo text back', schema: { type: 'object', properties: { text: { type: 'string', maxLength: 500 } }, required: ['text'] }, approval: false },
  { name: 'lookup_order', description: 'Look up a (synthetic) order', schema: { type: 'object', properties: { order_id: { type: 'string', maxLength: 40 } }, required: ['order_id'] }, approval: false },
  { name: 'send_email', description: 'Send an email (MOCK, no real delivery)', schema: { type: 'object', properties: { to: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 2000 } }, required: ['to', 'body'] }, approval: true },
];

export async function audit(db: Db, req: Request, tenantId: string | null, action: string, resource: string, resourceId?: string, detail: object = {}) {
  await db.query('INSERT INTO audit_logs (tenant_id, actor_user_id, action, resource, resource_id, detail, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tenantId, req.userId ?? null, action, resource, resourceId ?? null, JSON.stringify(detail), req.reqId]);
}

export function createApp(opts: { client?: ModelClient } = {}) {
  const client = opts.client ?? defaultClient;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use((req, res, next) => { req.reqId = String(req.headers['x-request-id'] ?? randomUUID()); res.setHeader('x-request-id', req.reqId); metrics.requests++; res.on('finish', () => logger.info({ reqId: req.reqId, method: req.method, path: req.path, status: res.statusCode })); next(); });

  // ---- health / metrics (unauthenticated, no sensitive data)
  app.get('/health', (_q, r) => r.json({ status: 'ok' }));
  app.get('/ready', wrap(async (_q, r) => { await pool.query('SELECT 1'); r.json({ status: 'ready' }); }));
  app.get('/metrics', (_q, r) => r.type('text/plain').send(`agentsphere_requests_total ${metrics.requests}\nagentsphere_errors_total ${metrics.errors}\nagentsphere_executions_total ${metrics.executions}\n`));

  const v1 = express.Router(); app.use('/api/v1', v1);

  // ---- auth
  const sign = (u: { id: string; token_version: number }) => jwt.sign({ sub: u.id, tv: u.token_version }, config.jwtSecret, { expiresIn: '15m' });
  const issueRefresh = async (userId: string) => { const t = randomToken(); await pool.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval \'7 days\')', [userId, sha256(t)]); return t; };
  const failures = new Map<string, { n: number; until: number }>(); // per-account login throttle (single API instance)
  v1.post('/auth/register', wrap(async (req, res) => {
    if (!config.allowRegistration) throw forbidden('registration is disabled');
    const b = z.object({ email: z.string().email().max(200), password: z.string().min(10).max(200), displayName: z.string().min(1).max(100) }).parse(req.body);
    try {
      const u = (await pool.query('INSERT INTO users (email, password_hash, display_name) VALUES (lower($1),$2,$3) RETURNING id', [b.email, await bcrypt.hash(b.password, 10), b.displayName])).rows[0];
      res.status(201).json({ id: u.id });
    } catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'conflict', 'email already registered'); throw e; }
  }));
  v1.post('/auth/login', wrap(async (req, res) => {
    const b = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const who = b.email.toLowerCase(); const f = failures.get(who);
    if (f && f.until > Date.now() && f.n >= 10) throw new HttpError(429, 'too_many_attempts', 'too many failed sign-ins; try again later');
    const u = (await pool.query('SELECT * FROM users WHERE email=lower($1)', [b.email])).rows[0];
    if (!u || !(await bcrypt.compare(b.password, u.password_hash))) {
      if (failures.size > 10000) failures.clear();
      failures.set(who, { n: f && f.until > Date.now() ? f.n + 1 : 1, until: Date.now() + 15 * 60_000 });
      throw new HttpError(401, 'unauthorized', 'invalid credentials');
    }
    failures.delete(who);
    res.json({ accessToken: sign(u), refreshToken: await issueRefresh(u.id) });
  }));
  v1.post('/auth/refresh', wrap(async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    const row = (await pool.query(`UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING user_id`, [sha256(refreshToken)])).rows[0];
    if (!row) throw new HttpError(401, 'unauthorized', 'invalid refresh token'); // rotation: each token is single-use
    const u = (await pool.query('SELECT id, token_version FROM users WHERE id=$1', [row.user_id])).rows[0];
    res.json({ accessToken: sign(u), refreshToken: await issueRefresh(u.id) });
  }));
  v1.post('/auth/logout', wrap(async (req, res) => { // revokes all sessions: bumps token_version and refresh tokens
    const uid = await authUser(req);
    await pool.query('UPDATE users SET token_version=token_version+1 WHERE id=$1', [uid]);
    await pool.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [uid]);
    res.status(204).end();
  }));

  async function authUser(req: Request): Promise<string> {
    const h = req.headers.authorization ?? ''; const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!tok) throw new HttpError(401, 'unauthorized', 'missing credentials');
    try {
      const p = jwt.verify(tok, config.jwtSecret) as { sub: string; tv: number };
      const u = (await pool.query('SELECT id, token_version, is_platform_admin FROM users WHERE id=$1', [p.sub])).rows[0];
      if (!u || u.token_version !== p.tv) throw new Error('revoked');
      req.userId = u.id; req.isAdmin = u.is_platform_admin; return u.id;
    } catch { throw new HttpError(401, 'unauthorized', 'invalid or expired token'); }
  }
  v1.get('/me', wrap(async (req, res) => {
    const uid = await authUser(req);
    const u = (await pool.query('SELECT id,email,display_name,is_platform_admin FROM users WHERE id=$1', [uid])).rows[0];
    const m = (await pool.query('SELECT t.id, t.name, m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=$1 ORDER BY t.name', [uid])).rows;
    res.json({ user: u, tenants: m });
  }));

  v1.post('/tenants', wrap(async (req, res) => {
    const uid = await authUser(req);
    if ((await pool.query('SELECT is_demo FROM users WHERE id=$1', [uid])).rows[0].is_demo) throw forbidden('the public demo account cannot create organizations');
    const b = z.object({ name: z.string().min(2).max(120), slug: z.string().regex(/^[a-z0-9-]{2,60}$/) }).parse(req.body);
    const t = await tx(async (c) => {
      let t; try { t = (await c.query('INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *', [b.name, b.slug])).rows[0]; }
      catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'conflict', 'slug taken'); throw e; }
      await c.query(`INSERT INTO memberships VALUES ($1,$2,'owner')`, [t.id, uid]);
      await c.query('INSERT INTO subscriptions (tenant_id) VALUES ($1)', [t.id]);
      for (const bt of BUILTIN_TOOLS) await c.query(`INSERT INTO tools (tenant_id,name,description,kind,input_schema,requires_approval) VALUES ($1,$2,$3,'builtin',$4,$5)`, [t.id, bt.name, bt.description, JSON.stringify(bt.schema), bt.approval]);
      await audit(c, req, t.id, 'create', 'tenant', t.id);
      return t;
    });
    res.status(201).json(t);
  }));

  // ---- tenant-scoped router: membership (or scoped API key) resolved server-side; tenantId in URL is never trusted alone.
  const T = express.Router({ mergeParams: true }); v1.use('/tenants/:tenantId', T);
  T.use(wrap(async (req: Request, _res: Response, next: NextFunction) => {
    const tenantId = uuid.safeParse(String(req.params.tenantId)); if (!tenantId.success) throw notFound('tenant');
    const tn = (await pool.query('SELECT status FROM tenants WHERE id=$1', [tenantId.data])).rows[0]; if (!tn) throw notFound('tenant');
    if (tn.status === 'suspended') throw forbidden('organization suspended');
    const h = req.headers.authorization ?? '';
    if (h.startsWith('Bearer ask_')) {
      const k = (await pool.query('SELECT tenant_id, scopes, name FROM api_keys WHERE key_hash=$1 AND revoked_at IS NULL', [sha256(h.slice(7))])).rows[0];
      if (!k || k.tenant_id !== tenantId.data) throw new HttpError(401, 'unauthorized', 'invalid api key');
      req.ctx = { userId: null, tenantId: k.tenant_id, role: 'apikey', perms: k.scopes, isAdmin: false };
    } else {
      const uid = await authUser(req);
      const m = (await pool.query('SELECT role FROM memberships WHERE tenant_id=$1 AND user_id=$2', [tenantId.data, uid])).rows[0];
      if (!m && !req.isAdmin) throw forbidden('not a member of this tenant');
      const role: Role = m?.role ?? 'auditor';
      req.ctx = { userId: uid, tenantId: tenantId.data, role, perms: (['tenant:manage', 'agent:read', 'agent:write', 'tool:write', 'knowledge:write', 'execution:run', 'execution:read', 'approval:decide', 'usage:read', 'audit:read', 'apikey:manage', 'billing:manage'] as Perm[]).filter((p) => can(role, p)), isAdmin: !!req.isAdmin };
    }
    next();
  }));
  const need = (p: Perm) => (req: Request, _res: Response, next: NextFunction) => { if (!req.ctx!.perms.includes(p)) return next(forbidden(`requires ${p}`)); next(); };
  const tid = (req: Request) => req.ctx!.tenantId;

  // agents
  const agentBody = z.object({
    name: z.string().min(1).max(120), description: z.string().max(1000).default(''), provider: z.string().max(40).default('mock'), model: z.string().max(80).default('mock-1'),
    temperature: z.number().min(0).max(2).default(0.2), maxSteps: z.number().int().min(1).max(25).default(6), maxTokens: z.number().int().min(1).max(200000).default(4000),
    maxCostUsd: z.number().min(0).max(1000).default(0.5), timeoutMs: z.number().int().min(1000).max(300000).default(30000),
    toolIds: z.array(uuid).max(50).default([]), sourceIds: z.array(uuid).max(50).default([]),
  });
  async function setLinks(c: Db, tenantId: string, agentId: string, toolIds: string[], sourceIds: string[]) {
    // composite FKs reject other tenants' ids; pre-check gives a clean 400.
    const t = await c.query('SELECT count(*)::int n FROM tools WHERE tenant_id=$1 AND id=ANY($2)', [tenantId, toolIds]);
    const s = await c.query('SELECT count(*)::int n FROM knowledge_sources WHERE tenant_id=$1 AND id=ANY($2)', [tenantId, sourceIds]);
    if (t.rows[0].n !== toolIds.length || s.rows[0].n !== sourceIds.length) throw bad('unknown tool or knowledge source');
    await c.query('DELETE FROM agent_tools WHERE agent_id=$1', [agentId]); await c.query('DELETE FROM agent_knowledge WHERE agent_id=$1', [agentId]);
    for (const id of toolIds) await c.query('INSERT INTO agent_tools VALUES ($1,$2,$3)', [tenantId, agentId, id]);
    for (const id of sourceIds) await c.query('INSERT INTO agent_knowledge VALUES ($1,$2,$3)', [tenantId, agentId, id]);
  }
  T.post('/agents', need('agent:write'), wrap(async (req, res) => {
    const b = agentBody.parse(req.body);
    const a = await tx(async (c) => {
      const a = (await c.query('INSERT INTO agents (tenant_id,name,description,provider,model,temperature,max_steps,max_tokens,max_cost_usd,timeout_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [tid(req), b.name, b.description, b.provider, b.model, b.temperature, b.maxSteps, b.maxTokens, b.maxCostUsd, b.timeoutMs])).rows[0];
      await setLinks(c, tid(req), a.id, b.toolIds, b.sourceIds); await audit(c, req, tid(req), 'create', 'agent', a.id); return a;
    });
    res.status(201).json(a);
  }));
  T.get('/agents', need('agent:read'), wrap(async (req, res) => {
    const { limit, offset } = page(req);
    const r = await pool.query('SELECT *, count(*) OVER()::int AS total FROM agents WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3', [tid(req), limit, offset]);
    res.json({ data: r.rows.map(({ total, ...a }) => a), total: r.rows[0]?.total ?? 0, limit, offset });
  }));
  T.get('/agents/:id', need('agent:read'), wrap(async (req, res) => {
    if (!uuid.safeParse(String(req.params.id)).success) throw notFound('agent');
    const a = (await pool.query('SELECT * FROM agents WHERE id=$1 AND tenant_id=$2', [String(req.params.id), tid(req)])).rows[0]; if (!a) throw notFound('agent');
    const tools = (await pool.query('SELECT tool_id FROM agent_tools WHERE agent_id=$1', [a.id])).rows.map((r) => r.tool_id);
    const sources = (await pool.query('SELECT source_id FROM agent_knowledge WHERE agent_id=$1', [a.id])).rows.map((r) => r.source_id);
    res.json({ ...a, toolIds: tools, sourceIds: sources });
  }));
  T.put('/agents/:id', need('agent:write'), wrap(async (req, res) => {
    if (!uuid.safeParse(String(req.params.id)).success) throw notFound('agent');
    const b = agentBody.parse(req.body);
    const a = await tx(async (c) => {
      const a = (await c.query('UPDATE agents SET name=$3,description=$4,provider=$5,model=$6,temperature=$7,max_steps=$8,max_tokens=$9,max_cost_usd=$10,timeout_ms=$11 WHERE id=$1 AND tenant_id=$2 RETURNING *', [String(req.params.id), tid(req), b.name, b.description, b.provider, b.model, b.temperature, b.maxSteps, b.maxTokens, b.maxCostUsd, b.timeoutMs])).rows[0];
      if (!a) throw notFound('agent'); await setLinks(c, tid(req), a.id, b.toolIds, b.sourceIds); await audit(c, req, tid(req), 'update', 'agent', a.id); return a;
    });
    res.json(a);
  }));

  // prompt versions (immutable; publishing sets the active version; rollback = publish an older version)
  T.post('/agents/:id/prompts', need('agent:write'), wrap(async (req, res) => {
    const b = z.object({ systemPrompt: z.string().min(1).max(20000), changeNote: z.string().max(500).default(''), publish: z.boolean().default(true) }).parse(req.body);
    const v = await tx(async (c) => {
      const a = (await c.query('SELECT id FROM agents WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [String(req.params.id), tid(req)])).rows[0]; if (!a) throw notFound('agent'); // row lock serialises version numbering
      const n = (await c.query('SELECT COALESCE(MAX(version),0)+1 n FROM prompt_versions WHERE agent_id=$1', [a.id])).rows[0].n;
      await c.query('INSERT INTO prompt_versions (tenant_id,agent_id,version,system_prompt,change_note,created_by) VALUES ($1,$2,$3,$4,$5,$6)', [tid(req), a.id, n, b.systemPrompt, b.changeNote, req.ctx!.userId]);
      if (b.publish) await c.query('UPDATE agents SET active_prompt_version=$2 WHERE id=$1', [a.id, n]);
      await audit(c, req, tid(req), 'create', 'prompt_version', a.id, { version: n, published: b.publish }); return n;
    });
    res.status(201).json({ version: v });
  }));
  T.get('/agents/:id/prompts', need('agent:read'), wrap(async (req, res) => {
    if (!uuid.safeParse(String(req.params.id)).success) throw notFound('agent');
    res.json({ data: (await pool.query('SELECT version, system_prompt, change_note, created_at FROM prompt_versions WHERE agent_id=$1 AND tenant_id=$2 ORDER BY version DESC', [String(req.params.id), tid(req)])).rows });
  }));
  T.post('/agents/:id/prompts/:version/publish', need('agent:write'), wrap(async (req, res) => {
    const r = await pool.query('UPDATE agents SET active_prompt_version=$3 WHERE id=$1 AND tenant_id=$2 AND EXISTS (SELECT 1 FROM prompt_versions p WHERE p.agent_id=$1 AND p.version=$3) RETURNING id', [String(req.params.id), tid(req), Number(String(req.params.version))]);
    if (!r.rows[0]) throw notFound('prompt version'); await audit(pool, req, tid(req), 'rollback_or_publish', 'prompt_version', String(req.params.id), { version: Number(String(req.params.version)) });
    res.json({ active: Number(String(req.params.version)) });
  }));

  // tools
  T.get('/tools', need('agent:read'), wrap(async (req, res) => res.json({ data: (await pool.query('SELECT id,name,description,kind,input_schema,schema_version,requires_approval,enabled FROM tools WHERE tenant_id=$1 ORDER BY name', [tid(req)])).rows })));
  T.post('/tools', need('tool:write'), wrap(async (req, res) => {
    const b = z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/), description: z.string().max(500).default(''), inputSchema: z.object({ type: z.literal('object'), properties: z.record(z.string(), z.object({ type: z.enum(['string', 'number', 'integer', 'boolean']), maxLength: z.number().int().max(10000).optional() })), required: z.array(z.string()).optional() }), requiresApproval: z.boolean().default(true) }).parse(req.body);
    try { const t = (await pool.query(`INSERT INTO tools (tenant_id,name,description,kind,input_schema,requires_approval) VALUES ($1,$2,$3,'http_mock',$4,$5) RETURNING id,name`, [tid(req), b.name, b.description, JSON.stringify(b.inputSchema), b.requiresApproval])).rows[0]; await audit(pool, req, tid(req), 'create', 'tool', t.id); res.status(201).json(t); }
    catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'conflict', 'tool name exists'); throw e; }
  }));
  T.patch('/tools/:id', need('tool:write'), wrap(async (req, res) => {
    const b = z.object({ enabled: z.boolean().optional(), requiresApproval: z.boolean().optional() }).parse(req.body);
    const r = await pool.query('UPDATE tools SET enabled=COALESCE($3,enabled), requires_approval=COALESCE($4,requires_approval) WHERE id=$1 AND tenant_id=$2 RETURNING id', [String(req.params.id), tid(req), b.enabled ?? null, b.requiresApproval ?? null]);
    if (!r.rows[0]) throw notFound('tool'); await audit(pool, req, tid(req), 'update', 'tool', String(req.params.id), b); res.json({ ok: true });
  }));

  // knowledge
  T.post('/knowledge-sources', need('knowledge:write'), wrap(async (req, res) => {
    const b = z.object({ name: z.string().min(1).max(120) }).parse(req.body);
    const s = (await pool.query('INSERT INTO knowledge_sources (tenant_id,name) VALUES ($1,$2) RETURNING *', [tid(req), b.name])).rows[0]; await audit(pool, req, tid(req), 'create', 'knowledge_source', s.id); res.status(201).json(s);
  }));
  T.get('/knowledge-sources', need('agent:read'), wrap(async (req, res) => res.json({ data: (await pool.query('SELECT ks.*, (SELECT count(*)::int FROM documents d WHERE d.source_id=ks.id) AS documents FROM knowledge_sources ks WHERE tenant_id=$1 ORDER BY created_at DESC', [tid(req)])).rows })));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
  const ALLOWED: Record<string, string> = { '.txt': 'text/plain', '.md': 'text/markdown', ...(config.docServiceUrl ? { '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } : {}) }; // PDF/DOCX only when the Python document-service is configured
  T.post('/knowledge-sources/:sid/documents', need('knowledge:write'), upload.single('file'), wrap(async (req, res) => {
    const src = (await pool.query('SELECT id FROM knowledge_sources WHERE id=$1 AND tenant_id=$2', [String(req.params.sid), tid(req)])).rows[0]; if (!src) throw notFound('knowledge source');
    if (!req.file) throw bad('file required');
    const name = req.file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120); const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED[ext]) throw new HttpError(415, 'unsupported_type', `unsupported file type; allowed: ${Object.keys(ALLOWED).join(', ')}`);
    if (ext.match(/^\.(txt|md)$/) && req.file.buffer.includes(0)) throw bad('binary content not allowed in text documents');
    const hash = sha256(req.file.buffer);
    try {
      const d = (await pool.query(`INSERT INTO documents (tenant_id,source_id,filename,mime,size_bytes,content_sha256,raw) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,filename,status`, [tid(req), src.id, name, ALLOWED[ext], req.file.size, hash, req.file.buffer])).rows[0];
      await pool.query(`INSERT INTO jobs (tenant_id,kind,payload) VALUES ($1,'ingest',$2)`, [tid(req), JSON.stringify({ documentId: d.id })]);
      await audit(pool, req, tid(req), 'upload', 'document', d.id); res.status(202).json(d);
    } catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'duplicate', 'document already uploaded to this source'); throw e; }
  }));
  T.get('/knowledge-sources/:sid/documents', need('agent:read'), wrap(async (req, res) => res.json({ data: (await pool.query('SELECT id,filename,mime,size_bytes,status,error,created_at,(SELECT count(*)::int FROM chunks c WHERE c.document_id=d.id) AS chunks FROM documents d WHERE tenant_id=$1 AND source_id=$2 ORDER BY created_at DESC', [tid(req), String(req.params.sid)])).rows })));
  T.post('/knowledge-sources/:sid/search', need('agent:read'), wrap(async (req, res) => {
    const b = z.object({ query: z.string().min(1).max(500) }).parse(req.body);
    const rows = (await pool.query('SELECT c.content, c.embedding, d.filename FROM chunks c JOIN documents d ON d.id=c.document_id AND d.tenant_id=c.tenant_id WHERE c.tenant_id=$1 AND c.source_id=$2', [tid(req), String(req.params.sid)])).rows;
    const q = hashEmbedder.embed(b.query);
    res.json({ data: rows.map((r) => ({ file: r.filename, content: r.content, score: r.embedding.reduce((s: number, x: number, i: number) => s + x * q[i], 0) })).sort((a, b) => b.score - a.score).slice(0, 5) });
  }));
  T.delete('/knowledge-sources/:sid', need('knowledge:write'), wrap(async (req, res) => { const r = await pool.query('DELETE FROM knowledge_sources WHERE id=$1 AND tenant_id=$2 RETURNING id', [String(req.params.sid), tid(req)]); if (!r.rows[0]) throw notFound('knowledge source'); await audit(pool, req, tid(req), 'delete', 'knowledge_source', String(req.params.sid)); res.status(204).end(); }));

  // executions
  T.post('/executions', need('execution:run'), wrap(async (req, res) => {
    const b = z.object({ agentId: uuid, input: z.string().min(1).max(8000) }).parse(req.body);
    const key = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']).slice(0, 100) : undefined;
    metrics.executions++;
    if (req.headers.accept === 'text/event-stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const ex = await startExecution(pool, { tenantId: tid(req), userId: req.ctx!.userId, agentId: b.agentId, input: b.input, idempotencyKey: key }, client, (kind, detail) => { const d: any = detail; res.write(`event: step\ndata: ${JSON.stringify({ kind, ...(kind === 'retrieval' ? { hits: d.hits } : d) })}\n\n`); }).catch((e) => { res.write(`event: error\ndata: ${JSON.stringify({ code: e.code ?? 'error', message: e instanceof HttpError ? e.message : 'internal error' })}\n\n`); return null; });
      if (ex) res.write(`event: done\ndata: ${JSON.stringify({ id: ex.id, status: ex.status, output: ex.output })}\n\n`); return res.end();
    }
    const ex = await startExecution(pool, { tenantId: tid(req), userId: req.ctx!.userId, agentId: b.agentId, input: b.input, idempotencyKey: key }, client);
    await audit(pool, req, tid(req), 'run', 'execution', ex.id); res.status(201).json(ex);
  }));
  T.get('/executions', need('execution:read'), wrap(async (req, res) => {
    const { limit, offset } = page(req); const status = typeof req.query.status === 'string' ? req.query.status : null;
    const r = await pool.query('SELECT id,agent_id,status,input,output,tokens_in,tokens_out,cost_usd,started_at,finished_at, count(*) OVER()::int total FROM executions WHERE tenant_id=$1 AND ($4::text IS NULL OR status=$4) ORDER BY started_at DESC LIMIT $2 OFFSET $3', [tid(req), limit, offset, status]);
    res.json({ data: r.rows.map(({ total, ...e }) => e), total: r.rows[0]?.total ?? 0, limit, offset });
  }));
  T.get('/executions/:id', need('execution:read'), wrap(async (req, res) => { if (!uuid.safeParse(String(req.params.id)).success) throw notFound('execution'); res.json(await getExecution(pool, tid(req), String(req.params.id))); }));
  T.post('/executions/:id/cancel', need('execution:run'), wrap(async (req, res) => {
    const r = await pool.query(`UPDATE executions SET status='cancelled', finished_at=now() WHERE id=$1 AND tenant_id=$2 AND status IN ('running','awaiting_approval') RETURNING id`, [String(req.params.id), tid(req)]);
    if (!r.rows[0]) throw new HttpError(409, 'not_cancellable', 'execution not found or already finished'); await audit(pool, req, tid(req), 'cancel', 'execution', String(req.params.id)); res.json({ status: 'cancelled' });
  }));

  // approvals
  T.get('/approvals', need('execution:read'), wrap(async (req, res) => res.json({ data: (await pool.query(`SELECT a.*, e.input FROM approval_requests a JOIN executions e ON e.id=a.execution_id WHERE a.tenant_id=$1 ORDER BY a.created_at DESC LIMIT 100`, [tid(req)])).rows })));
  T.post('/approvals/:id/decision', need('approval:decide'), wrap(async (req, res) => {
    const b = z.object({ approve: z.boolean() }).parse(req.body);
    const ap = await tx(async (c) => {
      const a = (await c.query(`UPDATE approval_requests SET status=$3, decided_by=$4, decided_at=now() WHERE id=$1 AND tenant_id=$2 AND status='pending' RETURNING *`, [String(req.params.id), tid(req), b.approve ? 'approved' : 'rejected', req.ctx!.userId])).rows[0];
      if (!a) throw new HttpError(409, 'not_pending', 'approval not found or already decided'); // atomic: double-decide impossible
      const gate = a.tool_name === 'workflow_gate';
      await c.query(gate ? `UPDATE executions SET status=$2, finished_at=now() WHERE id=$1` : b.approve ? `UPDATE executions SET status='running' WHERE id=$1 AND status='awaiting_approval' AND $2::text IS NOT NULL` : `UPDATE executions SET status='cancelled', error='approval_rejected', finished_at=now() WHERE id=$1 AND $2::text IS NOT NULL`, gate ? [a.execution_id, b.approve ? 'succeeded' : 'cancelled'] : [a.execution_id, 'x']);
      await audit(c, req, tid(req), b.approve ? 'approve' : 'reject', 'approval', a.id, { tool: a.tool_name }); return a;
    });
    if (ap.tool_name === 'workflow_gate') { await resumeAfterGate(pool, tid(req), ap.execution_id, b.approve, client, req.ctx!.userId); return res.json(await getExecution(pool, tid(req), ap.execution_id)); }
    res.json(b.approve ? await runLoop(pool, tid(req), ap.execution_id, client) : await getExecution(pool, tid(req), ap.execution_id));
  }));

  // workflows
  T.post('/workflows', need('agent:write'), wrap(async (req, res) => {
    const b = z.object({ name: z.string().min(1).max(120), steps: stepsSchema }).parse(req.body);
    const ids = b.steps.flatMap((s) => (s.type === 'agent' ? [s.agentId] : []));
    if (ids.length && (await pool.query('SELECT count(*)::int n FROM agents WHERE tenant_id=$1 AND id=ANY($2)', [tid(req), ids])).rows[0].n !== new Set(ids).size) throw bad('step references an unknown agent');
    const w = await tx(async (c) => {
      const w = (await c.query('INSERT INTO workflows (tenant_id,name,active_version) VALUES ($1,$2,1) RETURNING *', [tid(req), b.name])).rows[0];
      await c.query('INSERT INTO workflow_versions (tenant_id,workflow_id,version,steps) VALUES ($1,$2,1,$3)', [tid(req), w.id, JSON.stringify(b.steps)]); await audit(c, req, tid(req), 'create', 'workflow', w.id); return w;
    });
    res.status(201).json(w);
  }));
  T.get('/workflows', need('agent:read'), wrap(async (req, res) => res.json({ data: (await pool.query('SELECT w.id,w.name,w.active_version,v.steps FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.active_version WHERE w.tenant_id=$1 ORDER BY w.created_at DESC', [tid(req)])).rows })));
  T.post('/workflows/:id/runs', need('execution:run'), wrap(async (req, res) => {
    const b = z.object({ input: z.string().min(1).max(8000) }).parse(req.body);
    const w = (await pool.query('SELECT id, active_version FROM workflows WHERE id=$1 AND tenant_id=$2', [String(req.params.id), tid(req)])).rows[0]; if (!w) throw notFound('workflow');
    const run = (await pool.query('INSERT INTO workflow_runs (tenant_id,workflow_id,version,input) VALUES ($1,$2,$3,$4) RETURNING id', [tid(req), w.id, w.active_version, b.input])).rows[0];
    await audit(pool, req, tid(req), 'run', 'workflow', w.id); res.status(201).json(await advance(pool, tid(req), run.id, client, req.ctx!.userId));
  }));
  T.get('/workflow-runs', need('execution:read'), wrap(async (req, res) => res.json({ data: (await pool.query('SELECT id,workflow_id,status,current_step,state,error,created_at FROM workflow_runs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50', [tid(req)])).rows })));
  T.get('/workflow-runs/:id', need('execution:read'), wrap(async (req, res) => { if (!uuid.safeParse(req.params.id).success) throw notFound('run'); const r = (await pool.query('SELECT * FROM workflow_runs WHERE id=$1 AND tenant_id=$2', [String(req.params.id), tid(req)])).rows[0]; if (!r) throw notFound('run'); res.json(r); }));

  // usage, billing simulation, audit, api keys
  T.get('/usage', need('usage:read'), wrap(async (req, res) => {
    const tot = (await pool.query(`SELECT COALESCE(SUM(tokens_in+tokens_out),0)::bigint tokens, COALESCE(SUM(cost_usd),0)::float cost, count(*)::int calls FROM usage_records WHERE tenant_id=$1 AND created_at>=date_trunc('month', now())`, [tid(req)])).rows[0];
    const daily = (await pool.query(`SELECT date_trunc('day',created_at)::date d, SUM(tokens_in+tokens_out)::bigint tokens, SUM(cost_usd)::float cost FROM usage_records WHERE tenant_id=$1 GROUP BY 1 ORDER BY 1 DESC LIMIT 30`, [tid(req)])).rows;
    const sub = (await pool.query('SELECT plan, monthly_token_quota, monthly_cost_quota_usd FROM subscriptions WHERE tenant_id=$1', [tid(req)])).rows[0];
    res.json({ month: tot, daily, subscription: sub });
  }));
  T.put('/subscription', need('billing:manage'), wrap(async (req, res) => {
    const b = z.object({ plan: z.enum(['free', 'pro', 'enterprise']) }).parse(req.body); const q = { free: [100000, 5], pro: [5000000, 200], enterprise: [100000000, 5000] }[b.plan];
    await pool.query('UPDATE subscriptions SET plan=$2, monthly_token_quota=$3, monthly_cost_quota_usd=$4, updated_at=now() WHERE tenant_id=$1', [tid(req), b.plan, q[0], q[1]]);
    await audit(pool, req, tid(req), 'change_plan', 'subscription', tid(req), b); res.json({ plan: b.plan, simulated: true });
  }));
  T.get('/audit-logs', need('audit:read'), wrap(async (req, res) => { const { limit, offset } = page(req); res.json({ data: (await pool.query('SELECT id,actor_user_id,action,resource,resource_id,detail,request_id,created_at FROM audit_logs WHERE tenant_id=$1 ORDER BY id DESC LIMIT $2 OFFSET $3', [tid(req), limit, offset])).rows, limit, offset }); }));
  T.post('/api-keys', need('apikey:manage'), wrap(async (req, res) => {
    const b = z.object({ name: z.string().min(1).max(80), scopes: z.array(z.enum(['agent:read', 'execution:run', 'execution:read', 'usage:read'])).min(1) }).parse(req.body); // keys can never carry write/admin scopes
    const key = `ask_${randomToken(24)}`;
    const k = (await pool.query('INSERT INTO api_keys (tenant_id,name,key_prefix,key_hash,scopes) VALUES ($1,$2,$3,$4,$5) RETURNING id', [tid(req), b.name, key.slice(0, 8), sha256(key), b.scopes])).rows[0];
    await audit(pool, req, tid(req), 'create', 'api_key', k.id, { scopes: b.scopes }); res.status(201).json({ id: k.id, key, note: 'shown once' });
  }));
  T.delete('/api-keys/:id', need('apikey:manage'), wrap(async (req, res) => { await pool.query('UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND tenant_id=$2', [String(req.params.id), tid(req)]); res.status(204).end(); }));
  T.put('/secrets/:name', need('tenant:manage'), wrap(async (req, res) => {
    const b = z.object({ value: z.string().min(1).max(4000) }).parse(req.body);
    await pool.query('INSERT INTO secrets (tenant_id,name,ciphertext) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,name) DO UPDATE SET ciphertext=EXCLUDED.ciphertext', [tid(req), String(req.params.name).slice(0, 80), encrypt(b.value)]);
    await audit(pool, req, tid(req), 'set', 'secret', String(req.params.name)); res.status(204).end(); // value is write-only: never returned
  }));

  // platform admin
  v1.get('/admin/tenants', wrap(async (req, res) => { await authUser(req); if (!req.isAdmin) throw forbidden('platform admin only'); res.json({ data: (await pool.query('SELECT t.id,t.name,t.status,t.created_at,(SELECT count(*)::int FROM executions e WHERE e.tenant_id=t.id) executions FROM tenants t ORDER BY created_at DESC LIMIT 200')).rows }); }));

  v1.get('/admin/overview', wrap(async (req, res) => { await authUser(req); if (!req.isAdmin) throw forbidden('platform admin only');
    const q = async (sql: string) => (await pool.query(sql)).rows[0];
    res.json({ tenants: (await q('SELECT count(*)::int n FROM tenants')).n, users: (await q('SELECT count(*)::int n FROM users')).n, executions: (await q('SELECT count(*)::int n FROM executions')).n, failedJobs: (await q(`SELECT count(*)::int n FROM jobs WHERE status='failed'`)).n, usage: await q(`SELECT COALESCE(SUM(tokens_in+tokens_out),0)::bigint tokens, COALESCE(SUM(cost_usd),0)::float cost FROM usage_records`), audit: (await pool.query('SELECT id,tenant_id,action,resource,created_at FROM audit_logs ORDER BY id DESC LIMIT 20')).rows }); }));
  v1.post('/admin/tenants/:id/status', wrap(async (req, res) => { await authUser(req); if (!req.isAdmin) throw forbidden('platform admin only');
    const b = z.object({ status: z.enum(['active', 'suspended']) }).parse(req.body);
    const r = await pool.query('UPDATE tenants SET status=$2 WHERE id=$1 RETURNING id', [String(req.params.id), b.status]); if (!r.rows[0]) throw notFound('tenant'); await audit(pool, req, String(req.params.id), 'set_status', 'tenant', String(req.params.id), b); res.json({ ok: true }); }));

  app.use((_req, _res, next) => next(notFound('route')));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    metrics.errors++;
    if (err instanceof ZodError) return void res.status(400).json({ error: { code: 'invalid_request', message: 'validation failed', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })), request_id: req.reqId } });
    if (err instanceof HttpError) return void res.status(err.status).json({ error: { code: err.code, message: err.message, request_id: req.reqId } });
    if ((err as any)?.type === 'entity.parse.failed') return void res.status(400).json({ error: { code: 'invalid_json', message: 'malformed JSON body', request_id: req.reqId } });
    if ((err as any)?.code === 'LIMIT_FILE_SIZE') return void res.status(413).json({ error: { code: 'too_large', message: 'file too large', request_id: req.reqId } });
    logger.error({ reqId: req.reqId, err: (err as Error)?.message }); // message only; no stack/secrets to the client
    res.status(500).json({ error: { code: 'internal', message: 'internal error', request_id: req.reqId } });
  });
  return app;
}
