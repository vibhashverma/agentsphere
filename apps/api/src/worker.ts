import { pool } from './db.js';
import { chunkText, hashEmbedder } from './retrieval.js';
import { config } from './config.js';
import { logger } from './logger.js';

// Postgres-backed job queue (FOR UPDATE SKIP LOCKED). Redis/BullMQ is the documented production option (see DECISIONS.md).
export async function processOne(): Promise<boolean> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const job = (await c.query(`SELECT * FROM jobs WHERE status='queued' AND run_at<=now() ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
    if (!job) { await c.query('COMMIT'); return false; }
    await c.query(`UPDATE jobs SET status='running', attempts=attempts+1 WHERE id=$1`, [job.id]); await c.query('COMMIT');
    try {
      if (job.kind === 'ingest') await ingest(job.tenant_id, job.payload.documentId);
      await pool.query(`UPDATE jobs SET status='done' WHERE id=$1`, [job.id]);
    } catch (e: any) {
      const dead = job.attempts + 1 >= 3; // retry with backoff, then park as failed for manual re-run
      await pool.query(`UPDATE jobs SET status=$2, last_error=$3, run_at=now()+interval '30 seconds' WHERE id=$1`, [job.id, dead ? 'failed' : 'queued', String(e.message).slice(0, 300)]);
      if (dead && job.kind === 'ingest') await pool.query(`UPDATE documents SET status='failed', error=$2 WHERE id=$1`, [job.payload.documentId, String(e.message).slice(0, 300)]);
    }
    return true;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// Idempotent: re-running deletes and rebuilds the document's chunks (also the re-index path).
export async function ingest(tenantId: string, documentId: string) {
  const d = (await pool.query('SELECT * FROM documents WHERE id=$1 AND tenant_id=$2', [documentId, tenantId])).rows[0]; if (!d) throw new Error('document missing');
  await pool.query(`UPDATE documents SET status='processing' WHERE id=$1`, [documentId]);
  let chunks: string[]; let vectors: number[][] | null = null;
  if (/pdf|wordprocessingml/.test(d.mime)) { // binary formats go through the Python document-service
    const fd = new FormData(); fd.append('file', new Blob([d.raw]), d.filename);
    const r = await fetch(`${config.docServiceUrl}/v1/process`, { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`document-service ${r.status}`);
    const out = await r.json() as { chunks: { content: string; embedding: number[] }[] }; chunks = out.chunks.map((c) => c.content); vectors = out.chunks.map((c) => c.embedding);
  } else chunks = chunkText((d.raw as Buffer).toString('utf8'));
  if (!chunks.length) throw new Error('document has no extractable text');
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query('DELETE FROM chunks WHERE document_id=$1', [documentId]);
    for (let i = 0; i < chunks.length; i++) await c.query('INSERT INTO chunks (tenant_id,source_id,document_id,ordinal,content,embedding,metadata) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tenantId, d.source_id, documentId, i, chunks[i], vectors?.[i] ?? hashEmbedder.embed(chunks[i]), JSON.stringify({ filename: d.filename, mime: d.mime })]);
    await c.query(`UPDATE documents SET status='ready', error=NULL WHERE id=$1`, [documentId]); await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

if (process.argv[1]?.endsWith('worker.ts')) {
  let stop = false; process.on('SIGTERM', () => { stop = true; }); process.on('SIGINT', () => { stop = true; });
  logger.info('worker started');
  while (!stop) { if (!(await processOne())) await new Promise((r) => setTimeout(r, 1000)); }
  await pool.end();
}
