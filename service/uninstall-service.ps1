<#
  Removes the Natkom Streamer auto-start task and its firewall rule.
  Your streams and users (C:\ProgramData\NatkomStreamer\data) are KEPT unless you add -Purge, which deletes everything.
#>
param([string]$TaskName = 'NatkomStreamer', [switch]$Purge)
$ErrorActionPreference = 'Stop'
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Please run as Administrator.' }
$base = Join-Path $env:ProgramData 'NatkomStreamer'
foreach ($n in @($TaskName, 'StreamHub')) {
  if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $n -Confirm:$false
    Write-Host "Scheduled task '$n' removed."
  }
}
Start-Sleep -Seconds 2
$cfgFile = Join-Path $base 'install.json'
if (Test-Path $cfgFile) {   # stop only the ffmpeg that Natkom Streamer used
  $ff = (Get-Content $cfgFile -Raw | ConvertFrom-Json).ffmpeg
  if ($ff) { Get-Process ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $ff } | Stop-Process -Force -ErrorAction SilentlyContinue }
}
Get-NetFirewallRule -DisplayName "$TaskName ffmpeg*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName 'StreamHub ffmpeg*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Write-Host 'Firewall rule removed. Natkom Streamer no longer starts automatically.'
if ($Purge) {
  if (Test-Path $base) { Remove-Item -Recurse -Force $base; Write-Host "Deleted $base (program copy, settings, logs)." }
} else {
  Write-Host "Your streams, users and logs are still in $base  (run again with -Purge to delete them)."
}
