// Renders Mermaid sources to PNG using headless Chromium (Playwright) and mermaid from npm (jsdelivr CDN).
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const browser = await chromium.launch();
for (const name of ['er', 'architecture']) {
  const src = fs.readFileSync(new URL(`../database/diagrams/${name}.mmd`, import.meta.url), 'utf8');
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.setContent(`<body style="background:white"><pre class="mermaid">${src.replace(/</g, '&lt;')}</pre><script type="module">import m from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs'; m.initialize({startOnLoad:false}); await m.run(); document.body.dataset.done='1';</script></body>`);
  await page.waitForSelector('body[data-done="1"] svg', { timeout: 30000 });
  await page.locator('svg').first().screenshot({ path: new URL(`../database/diagrams/${name}.png`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
  console.log('rendered', name);
}
await browser.close();
