# Deployment (Azure)

Live: https://agentsphere-pxnar.malaysiawest.cloudapp.azure.com (resource group `agentsphere-rg`, Malaysia West, one Standard_B2als_v2 VM, Ubuntu 24.04).
Caddy terminates HTTPS and proxies to Next.js; only ports 80/443 are open. Management uses `az vm run-command` (no SSH).

- Deploy/update: `deploy/azure/deploy.ps1 -Location malaysiawest`
- Smoke test: run `deploy/azure/verify-vm.sh` with `az vm run-command invoke`
- Demo password (generated on the VM, not in the repo):
  `az vm run-command invoke -g agentsphere-rg -n agentsphere-vm --command-id RunShellScript --scripts "grep SEED_PASSWORD /opt/agentsphere/deploy/azure/.env" --query "value[0].message" -o tsv`
- Backups: daily `pg_dump` with restore check, 7 days, stored on the same VM
- Stop compute billing: `az vm deallocate -g agentsphere-rg -n agentsphere-vm`. Remove everything: `az group delete -n agentsphere-rg`

## Limitations
Mock model provider; backups are not off-VM; no alerting or dashboards beyond container health checks and Azure VM metrics; deployment is manual (the CI `deploy` job is a placeholder); single VM, no high availability; Redis is not part of this stack.
