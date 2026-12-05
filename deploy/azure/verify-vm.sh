#!/usr/bin/env bash
# Runs ON the VM: signed-in smoke test through the public HTTPS endpoint, plus backup/restore check. Never prints secrets.
set -euo pipefail
cd /opt/agentsphere/deploy/azure
C="docker compose -f docker-compose.prod.yml --env-file .env"
val() { grep "^$1=" .env | cut -d= -f2; }
B="https://$(val SITE_DOMAIN)/api/v1"
J() { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }
login() { curl -sf -H 'content-type: application/json' -d "{\"email\":\"$1\",\"password\":\"$(val SEED_PASSWORD)\"}" "$B/auth/login" | J "d['accessToken']"; }
O=$(login owner@acme.test); A=$(login auditor@acme.test); P=$(login admin@platform.test)
H() { echo "authorization: Bearer $1"; }
T=$(curl -sf -H "$(H $O)" "$B/me" | J "[t['id'] for t in d['tenants'] if t['name']=='Acme Corp'][0]")
echo "signed in: owner, auditor, admin"

SRC=$(curl -sf -H "$(H $O)" -H 'content-type: application/json' -d '{"name":"smoke"}' "$B/tenants/$T/knowledge-sources" | J "d['id']")
printf 'Refunds are processed within 14 days.' > /tmp/smoke.txt
python3 -c "import docx" 2>/dev/null || true
curl -sf -H "$(H $O)" -F file=@/tmp/smoke.txt "$B/tenants/$T/knowledge-sources/$SRC/documents" >/dev/null
$C exec -T document-service python -c "import io,docx;d=docx.Document();d.add_paragraph('Docx warranty lasts two years.');b=io.BytesIO();d.save(b);import sys;sys.stdout.buffer.write(b.getvalue())" > /tmp/smoke.docx
curl -sf -H "$(H $O)" -F file=@/tmp/smoke.docx "$B/tenants/$T/knowledge-sources/$SRC/documents" >/dev/null
for i in $(seq 1 30); do S=$(curl -sf -H "$(H $O)" "$B/tenants/$T/knowledge-sources/$SRC/documents" | J "','.join(sorted(x['filename']+':'+x['status'] for x in d['data']))"); case "$S" in *pending*|*processing*) sleep 2;; *) break;; esac; done
echo "ingestion: $S"

ECHO=$(curl -sf -H "$(H $O)" "$B/tenants/$T/tools" | J "[x['id'] for x in d['data'] if x['name']=='echo'][0]")
AG=$(curl -sf -H "$(H $O)" -H 'content-type: application/json' -d "{\"name\":\"smoke bot\",\"toolIds\":[\"$ECHO\"],\"sourceIds\":[\"$SRC\"]}" "$B/tenants/$T/agents" | J "d['id']")
curl -sf -H "$(H $O)" -H 'content-type: application/json' -d '{"systemPrompt":"You are helpful."}' "$B/tenants/$T/agents/$AG/prompts" >/dev/null
run() { curl -sf -H "$(H $O)" -H 'content-type: application/json' -d "{\"agentId\":\"$AG\",\"input\":\"$1\"}" "$B/tenants/$T/executions"; }
echo "allowed tool run: $(run 'refunds [[tool:echo {\"text\":\"hi\"}]]' | J "d['status'], len(d['steps'][0]['detail']['hits']), 'retrieval hits'")"
echo "unauthorized tool: $(run 'x [[tool:lookup_order {\"order_id\":\"1\"}]]' | J "[s['detail']['event'] for s in d['steps'] if s['kind']=='guardrail']")"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
echo "auditor create agent: $(code -H "$(H $A)" -H 'content-type: application/json' -d '{"name":"x"}' "$B/tenants/$T/agents") (expect 403)"
OTHER=$(curl -s -H "$(H $P)" -H 'content-type: application/json' -d "{\"name\":\"Other Co\",\"slug\":\"other-$(date +%s)\"}" "$B/tenants" | J "d['id']")
echo "owner reads other tenant: $(code -H "$(H $O)" "$B/tenants/$OTHER/agents") (expect 403)"
rm -f /tmp/smoke.txt /tmp/smoke.docx
./backup.sh 2>&1 | grep '^backup'
echo "cron: $(ls /etc/cron.daily/agentsphere-backup)"
$C ps --format '{{.Service}}: {{.Status}}'
free -m | awk '/Mem|Swap/{print $1,$3"/"$2" MB"}'
