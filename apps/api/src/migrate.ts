import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import type pg from 'pg';
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../database/migrations');
export async function migrate(client: pg.Client | pg.Pool) {
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if ((await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f])).rowCount) continue;
    await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    console.log('applied', f);
  }
}
if (process.argv[1]?.endsWith('migrate.ts')) {
  const { pool } = await import('./db.js'); await migrate(pool); await pool.end();
}
