import EmbeddedPostgres from 'embedded-postgres';
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
import { migrate } from '../src/migrate.js';

let pg: EmbeddedPostgres; let dir: string;
export async function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agsphere-test-'));
  pg = new EmbeddedPostgres({ databaseDir: dir, user: 'agent', password: 'agent', port: 54341, persistent: false });
  await pg.initialise(); await pg.start(); await pg.createDatabase('test');
  process.env.DATABASE_URL = 'postgres://agent:agent@localhost:54341/test';
  const c = pg.getPgClient('test'); await c.connect(); await migrate(c); await c.end();
}
export async function teardown() { await pg.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
