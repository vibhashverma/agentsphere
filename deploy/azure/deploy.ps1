# Creates/updates AgentSphere in its OWN resource group. Only HTTP/HTTPS are opened; no SSH port (management via az vm run-command).
param(
  [string]$ResourceGroup = "agentsphere-rg",
  [string]$Location = "centralindia",
  [string]$Size = "Standard_B2als_v2",
  [string]$DnsLabel = "agentsphere-$(-join ((97..122) | Get-Random -Count 5 | ForEach-Object {[char]$_}))",
  [string]$Repo = "https://github.com/vibhashverma/agentsphere.git"
)
$ErrorActionPreference = "Continue"  # az writes warnings to stderr; failures are detected by exit code
$az = "C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd"
function Invoke-Az { & $az @args; if ($LASTEXITCODE -ne 0) { throw "az $($args[0..2] -join ' ') failed" } }

if ((& $az group exists -n $ResourceGroup) -ne "true") { Invoke-Az group create -n $ResourceGroup -l $Location -o none }
$exists = & $az vm list -g $ResourceGroup --query "[?name=='agentsphere-vm'] | length(@)" -o tsv
if ($exists -eq "0") {
  Invoke-Az vm create -g $ResourceGroup -n agentsphere-vm -l $Location --image Ubuntu2404 --size $Size `
    --admin-username azureuser --generate-ssh-keys --public-ip-sku Standard --public-ip-address-dns-name $DnsLabel `
    --nsg agentsphere-nsg --nsg-rule NONE --os-disk-size-gb 64 --storage-sku StandardSSD_LRS -o none
  Invoke-Az network nsg rule create -g $ResourceGroup --nsg-name agentsphere-nsg -n web --priority 100 --access Allow --protocol Tcp --destination-port-ranges 80 443 -o none
}
$fqdn = & $az vm show -d -g $ResourceGroup -n agentsphere-vm --query fqdns -o tsv
"Site: https://$fqdn"
$script = Join-Path $PSScriptRoot "setup-vm.sh"
Invoke-Az vm run-command invoke -g $ResourceGroup -n agentsphere-vm --command-id RunShellScript --scripts "@$script" --parameters $fqdn $Repo --query "value[0].message" -o tsv
