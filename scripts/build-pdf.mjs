// Markdown -> PDF via marked + headless Chromium. Images are inlined as data URIs so the PDF is self-contained.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const apiReq = createRequire(new URL('../apps/api/package.json', import.meta.url));
const webReq = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { marked } = apiReq('marked');
const { chromium } = webReq('@playwright/test');
const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const mdPath = path.join(root, 'reports/project-explanation/AgentSphere_Complete_Project_Explanation.md');
let html = marked.parse(fs.readFileSync(mdPath, 'utf8'));
html = html.replace(/src="([^"]+\.png)"/g, (_m, rel) => {
  const f = path.resolve(path.dirname(mdPath), rel);
  return `src="data:image/png;base64,${fs.readFileSync(f).toString('base64')}"`;
});
const toc = [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => `<li>${m[1]}</li>`).join('');
const doc = `<html><head><meta charset="utf-8"><style>
body{font:11pt/1.45 Georgia,serif;color:#111;margin:0}
h1{font:700 26pt Arial;color:#1e3a8a} h2{font:700 15pt Arial;color:#1e3a8a;border-bottom:1px solid #94a3b8;padding-bottom:3px;margin-top:22px;break-after:avoid}
table{border-collapse:collapse;width:100%;font:9.5pt Arial;margin:8px 0} th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left;vertical-align:top} th{background:#e2e8f0}
img{max-width:100%;border:1px solid #cbd5e1;margin:6px 0;break-inside:avoid} code{font:9pt Consolas,monospace;background:#f1f5f9;padding:0 2px}
.cover{height:240mm;display:flex;flex-direction:column;justify-content:center;text-align:center;break-after:page}
.cover h1{font-size:38pt}.toc{break-after:page}
</style></head><body>
<div class="cover"><h1>AgentSphere</h1><h3>Multi-Tenant AI Agent, Knowledge &amp; Workflow Automation Platform</h3><p>Project 09 - Complete Project Explanation</p><p>Prepared 2026-11-29. Synthetic data only. Honest status: see section 21.</p></div>
<div class="toc"><h2>Contents</h2><ol>${toc}</ol></div>
${html}</body></html>`;
const out = path.join(root, 'reports/project-explanation/AgentSphere_Complete_Project_Explanation.pdf');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(doc, { waitUntil: 'load' });
await page.pdf({ path: out, format: 'A4', margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' }, displayHeaderFooter: true,
  headerTemplate: '<div style="font:8px Arial;width:100%;text-align:right;padding-right:16mm;color:#64748b">AgentSphere - Project Explanation</div>',
  footerTemplate: '<div style="font:8px Arial;width:100%;text-align:center;color:#64748b">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>', printBackground: true });
await browser.close();
console.log('pdf', fs.statSync(out).size, 'bytes');
