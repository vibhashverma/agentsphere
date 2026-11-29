// Generates docs/api/AgentSphere.postman_collection.json from docs/api/openapi.yaml
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const YAML = require('yaml');
const spec = YAML.parse(fs.readFileSync(new URL('../docs/api/openapi.yaml', import.meta.url), 'utf8'));
const items = [];
for (const [p, ops] of Object.entries(spec.paths)) {
  for (const [m, op] of Object.entries(ops)) {
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue;
    const path = p.replace(/\{(\w+)\}/g, ':$1');
    items.push({ name: `${m.toUpperCase()} ${p} - ${op.summary}`, request: { method: m.toUpperCase(), header: [{ key: 'content-type', value: 'application/json' }], url: { raw: `{{baseUrl}}${path}`, host: ['{{baseUrl}}'], path: path.split('/').filter(Boolean) }, ...(m !== 'get' && m !== 'delete' ? { body: { mode: 'raw', raw: '{}' } } : {}) } });
  }
}
const col = { info: { name: 'AgentSphere', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] }, variable: [{ key: 'baseUrl', value: 'http://localhost:4000/api/v1' }, { key: 'accessToken', value: '' }], item: items };
fs.writeFileSync(new URL('../docs/api/AgentSphere.postman_collection.json', import.meta.url), JSON.stringify(col, null, 2));
console.log('postman items:', items.length);
