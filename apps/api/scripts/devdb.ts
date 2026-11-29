// Persistent local PostgreSQL (real Postgres binaries via embedded-postgres) for Docker-free development.
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
const dir = new URL('../.pgdata', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'agent', password: 'agent', port: 54330, persistent: true });
const fresh = !fs.existsSync(dir + '/PG_VERSION');
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('agentsphere');
console.log('postgres ready on :54330 (db agentsphere, user agent)');
const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
