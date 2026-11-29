"""Creates evidence/<assessment>/README.md listing only files that really exist, plus an honest status."""
import os, shutil

ROOT = os.path.join(os.path.dirname(__file__), '..')
A = {
 'assessment-01-frontend': ('01 AI SaaS frontend', 'Completed and verified (structured workflow builder, no visual canvas)', 'apps/web (6 Playwright E2E, 7 unit tests)', []),
 'assessment-02-backend': ('02 AI platform backend', 'Completed and verified', 'apps/api/src/app.ts; docs/api/openapi.yaml', ['docs/api/openapi.yaml']),
 'assessment-03-data-architecture': ('03 AI data architecture', 'Completed and verified (constraints tested; no load/EXPLAIN evidence)', 'database/migrations/*.sql', ['database/diagrams/er.png', 'database/diagrams/er.mmd', 'database/migrations/001_init.sql', 'database/migrations/002_workflows.sql']),
 'assessment-04-security': ('04 AI platform security', 'Completed and verified by automated tests', 'apps/api/src/{guard,crypto,rbac}.ts; test/platform.test.ts', []),
 'assessment-05-document-pipeline': ('05 Python document pipeline', 'Completed and verified; embeddings are a mock hash embedder', 'apps/document-service', []),
 'assessment-06-model-gateway': ('06 FastAPI model gateway', 'Implemented and tested; real provider unverified; no tool calling', 'apps/ai-gateway', []),
 'assessment-07-orchestration': ('07 Agent orchestration engine', 'Completed and verified', 'apps/api/src/{orchestrator,workflows}.ts', []),
 'assessment-08-integrations': ('08 AI provider integrations', 'Partially completed: mock adapter + in-Postgres vectors; Anthropic adapter unverified (no key)', 'apps/ai-gateway/gateway.py', []),
 'assessment-09-docker': ('09 Docker AI infrastructure', 'Implemented, NOT verified (Docker not installed)', 'docker-compose.yml, docker/', ['docker-compose.yml']),
 'assessment-10-governance': ('10 Git and prompt governance', 'Partially completed: prompt versions + rollback + audit; no branch protection or PR process configured', 'apps/api/src/app.ts (prompts routes)', []),
 'assessment-11-cicd-evaluations': ('11 AI CI/CD and evaluations', 'Implemented, NOT executed (no GitHub remote); no dedicated eval dataset', '.github/workflows/ci.yml', ['.github/workflows/ci.yml']),
 'assessment-12-safety-reliability': ('12 AI safety and reliability testing', 'Completed and verified (in API suite)', 'apps/api/test/platform.test.ts', []),
 'assessment-13-api-documentation': ('13 AI API documentation', 'Completed (hand-maintained; not auto-validated)', 'docs/api', []),
 'assessment-14-deployment': ('14 AI SaaS deployment', 'NOT completed: no deployment, HTTPS, backups or monitoring', '', []),
 'assessment-15-incidents': ('15 AI incident simulation', 'Simulated in tests; RCA written; no real incident or evaluator drill', 'docs/incidents/INCIDENTS.md', ['docs/incidents/INCIDENTS.md']),
 'capstone': ('Capstone challenge', 'Verified by automated tests (cross-tenant, unauthorized tool, injection, limits, approval); evaluator-injected failure not yet exercised', 'apps/api/test/platform.test.ts', []),
}
for folder, (title, status, where, copies) in A.items():
    d = os.path.join(ROOT, 'evidence', folder)
    os.makedirs(d, exist_ok=True)
    for c in copies:
        shutil.copy(os.path.join(ROOT, c), d)
    files = sorted(f for f in os.listdir(d) if f != 'README.md')
    lines = [f'# {title}', '', f'**Status:** {status}', '', f'**Implementation:** {where or "n/a"}', '', '## Evidence files (all real, generated on 2026-11-29)']
    lines += [f'- {f}' for f in files] or ['- none yet']
    lines += ['', 'Synthetic data only. No secrets. Test evidence is captured console output; screenshots come from the running app.']
    open(os.path.join(d, 'README.md'), 'w', encoding='utf8').write('\n'.join(lines) + '\n')
print('ok')
