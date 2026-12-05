// Synthetic demo data only. Idempotent: safe to re-run.
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const password = process.env.SEED_PASSWORD ?? (process.env.NODE_ENV === 'production' ? '' : 'demo-password-123');
if (password.length < 12) throw new Error('SEED_PASSWORD (12+ characters) is required in production');
const hash = await bcrypt.hash(password, 10);
const users = [
  ['owner@acme.test', 'Olivia Owner', 'owner'], ['builder@acme.test', 'Ben Builder', 'builder'],
  ['operator@acme.test', 'Omar Operator', 'operator'], ['auditor@acme.test', 'Ava Auditor', 'auditor'],
];
for (const [email, name] of users) await pool.query('INSERT INTO users (email,password_hash,display_name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [email, hash, name]);
await pool.query(`INSERT INTO users (email,password_hash,display_name,is_platform_admin) VALUES ('admin@platform.test',$1,'Platform Admin',true) ON CONFLICT DO NOTHING`, [hash]);
const t = (await pool.query(`INSERT INTO tenants (name,slug) VALUES ('Acme Corp','acme-demo') ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name RETURNING id`)).rows[0].id;
await pool.query('INSERT INTO subscriptions (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING', [t]);
for (const [email, , role] of users) await pool.query('INSERT INTO memberships SELECT $1, id, $3 FROM users WHERE email=$2 ON CONFLICT DO NOTHING', [t, email, role]);
for (const [n, d, s, a] of [
  ['echo', 'Echo text back', { type: 'object', properties: { text: { type: 'string', maxLength: 500 } }, required: ['text'] }, false],
  ['lookup_order', 'Look up a (synthetic) order', { type: 'object', properties: { order_id: { type: 'string', maxLength: 40 } }, required: ['order_id'] }, false],
  ['send_email', 'Send an email (MOCK, no real delivery)', { type: 'object', properties: { to: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 2000 } }, required: ['to', 'body'] }, true],
] as const) await pool.query(`INSERT INTO tools (tenant_id,name,description,kind,input_schema,requires_approval) VALUES ($1,$2,$3,'builtin',$4,$5) ON CONFLICT DO NOTHING`, [t, n, d, JSON.stringify(s), a]);
console.log('seeded tenant acme-demo; users *@acme.test / admin@platform.test (password: SEED_PASSWORD, or the documented local default)');
await pool.end();
