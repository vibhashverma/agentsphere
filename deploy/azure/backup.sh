#!/usr/bin/env bash
# Daily dump + restore verification into a throwaway database. Keeps 7 days.
set -euo pipefail
cd /opt/agentsphere/deploy/azure
C="docker compose -f docker-compose.prod.yml --env-file .env"
OUT=/var/backups/agentsphere; mkdir -p "$OUT"; chmod 700 "$OUT"
F="$OUT/db-$(date +%F).dump"
$C exec -T postgres pg_dump -U agent -Fc agentsphere > "$F"
$C exec -T postgres psql -q -U agent -d postgres -c 'DROP DATABASE IF EXISTS restore_check' -c 'CREATE DATABASE restore_check'
$C exec -T postgres pg_restore -U agent -d restore_check --exit-on-error < "$F"
echo "backup $F ($(stat -c %s "$F") bytes); restored tenants=$($C exec -T postgres psql -tA -U agent -d restore_check -c 'SELECT count(*) FROM tenants') users=$($C exec -T postgres psql -tA -U agent -d restore_check -c 'SELECT count(*) FROM users')"
$C exec -T postgres psql -q -U agent -d postgres -c 'DROP DATABASE restore_check'
find "$OUT" -name 'db-*.dump' -mtime +7 -delete
