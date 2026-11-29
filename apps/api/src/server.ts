import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './logger.js';

const server = createApp().listen(config.port, () => logger.info(`api listening on :${config.port}`));
const shutdown = () => { logger.info('shutting down'); server.close(async () => { await pool.end(); process.exit(0); }); setTimeout(() => process.exit(1), 10000).unref(); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
