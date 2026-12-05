#!/usr/bin/env bash
# Runs ON the VM as root (via `az vm run-command`). Idempotent. Usage: setup-vm.sh <site-domain> <repo-url>
set -euo pipefail
DOMAIN="$1"; REPO="$2"; APP=/opt/agentsphere
export DEBIAN_FRONTEND=noninteractive

if ! command -v docker >/dev/null; then
  apt-get update -qq && apt-get install -y -qq docker.io docker-compose-v2 docker-buildx git >/dev/null
  systemctl enable --now docker
fi
# swap so the Next.js image build fits in 4 GB
if [ ! -f /swapfile ]; then fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi

if [ -d "$APP/.git" ]; then git -C "$APP" pull --ff-only -q; else git clone -q "$REPO" "$APP"; fi
cd "$APP/deploy/azure"
# secrets are generated on the VM and never leave it
if [ ! -f .env ]; then
  umask 077
  cat > .env <<EOF
SITE_DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
SECRET_ENC_KEY=$(openssl rand -hex 32)
SEED_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')
EOF
fi
C="docker compose -f docker-compose.prod.yml --env-file .env"
$C build -q
$C up -d --wait --wait-timeout 600
SEED=$(grep '^SEED_PASSWORD=' .env | cut -d= -f2)
$C exec -T -e SEED_PASSWORD="$SEED" api npx tsx scripts/seed.ts
$C exec -T api npx tsx scripts/seed-demo.ts
install -m 755 backup.sh /etc/cron.daily/agentsphere-backup
./backup.sh
$C ps --format 'table {{.Service}}\t{{.Status}}'
