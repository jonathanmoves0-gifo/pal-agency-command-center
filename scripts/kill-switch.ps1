<#
.SYNOPSIS
  Emergency stop for PAL on Cloud Run: blocks all outside traffic and turns
  on the in-app kill switch so no paid AI call can run.

.EXAMPLE
  ./scripts/kill-switch.ps1 -Service pal -Region europe-west1           # stop
  ./scripts/kill-switch.ps1 -Service pal -Region europe-west1 -Restore  # start again

.NOTES
  Needs the gcloud CLI, signed in to the PAL Google Cloud project.
  Google Cloud budget alerts only send emails; this script is what stops spending.
#>
param(
  [Parameter(Mandatory = $true)][string]$Service,
  [Parameter(Mandatory = $true)][string]$Region,
  [switch]$Restore
)

$ErrorActionPreference = 'Stop'

if ($Restore) {
  gcloud run services update $Service --region $Region --ingress all --update-env-vars PAL_KILL_SWITCH=off
  Write-Host "PAL restored: traffic allowed and kill switch off."
} else {
  gcloud run services update $Service --region $Region --ingress internal --update-env-vars PAL_KILL_SWITCH=on
  Write-Host "PAL stopped: outside traffic blocked and every paid call refused."
}
