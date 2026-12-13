<#
  Installs Natkom Streamer as an automatic background service on Windows.
    - starts at every boot, even if nobody is logged in (Windows Task Scheduler, runs as SYSTEM)
    - restarts itself after a crash or hang (service\supervisor.js)
    - resumes the streams that were running before a reboot
    - keeps your settings (streams, users) in C:\ProgramData\NatkomStreamer\data, OUTSIDE the program folder,
      so updating, re-installing or deleting the folder you downloaded never loses them
    - runs from its own verified copy in C:\ProgramData\NatkomStreamer\app (not from Downloads, OneDrive or a git clone)
    - cleans logs / leftover files / memory every day at 04:00 (no interruption of running streams)
  Run as Administrator:   double-click install.cmd     or     .\install-service.ps1
  Run it again after every update (git pull): it copies the new files and keeps all your settings.
  Options: -Port 5131  -Https (encrypted login; remembered on later runs)  -NoHttps (turn it off again)  -MaintHour 4 (-1 = off)  -DailyRestart  -KeepAwake  -TaskName NatkomStreamer
#>
param(
  [int]$Port = 5131,
  [switch]$Https,
  [switch]$NoHttps,
  [int]$MaintHour = 4,
  [switch]$DailyRestart,
  [switch]$KeepAwake,
  [string]$TaskName = 'NatkomStreamer'
)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot
$base = Join-Path $env:ProgramData 'NatkomStreamer'
$app = Join-Path $base 'app'
$dataDir = Join-Path $base 'data'
$logDir = Join-Path $base 'logs'

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Please run as Administrator (right-click install.cmd -> Run as administrator).'
}

# --- Node.js and FFmpeg: the service runs as SYSTEM and does not see your PATH, so store full paths ---
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) { throw 'Node.js was not found. Install Node.js 18 or newer, then open a NEW terminal and run this again.' }
$node = $nodeCmd.Source
$ffCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffCmd) { throw 'ffmpeg was not found. Install it (winget install Gyan.FFmpeg), then open a NEW terminal and run this again.' }
$ff = $ffCmd.Source
$item = Get-Item $ff
if ($item.LinkType -and $item.Target) {            # winget places a link in WinGet\Links: use the real file
  $t = @($item.Target)[0]
  if (Test-Path $t) { $ff = (Resolve-Path $t).Path }
}
if ($ff -match 'chocolatey\\bin|scoop\\shims') {   # launchers: prefer the real ffmpeg.exe (the firewall rule must name the real program)
  $cands = @('C:\ProgramData\chocolatey\lib\ffmpeg\tools\ffmpeg\bin\ffmpeg.exe', (Join-Path $env:USERPROFILE 'scoop\apps\ffmpeg\current\bin\ffmpeg.exe'))
  $real = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($real) { $ff = $real } else { Write-Warning "ffmpeg is a launcher ($ff). It will work, but if inbound streams are blocked, set the real ffmpeg.exe path in $base\install.json and $app\service\config.json." }
}
Write-Host "Node   : $node"
Write-Host "FFmpeg : $ff"

# --- the folder we install FROM must be complete (checked before anything is changed) ---
$required = @('server.js', 'monitor.js', 'package.json', 'service\supervisor.js', 'public\index.html', 'public\login.html', 'public\seal.js', 'public\logo.svg', 'public\monitor.js', 'public\monitor.css')
foreach ($f in $required) {
  if (-not (Test-Path (Join-Path $src $f))) {
    throw "This folder is incomplete: $f is missing in $src. Download or clone the WHOLE Natkom Streamer project again and run install.cmd from there."
  }
}

# --- stop any running copy (this name and the old 'StreamHub' name) and remember where it ran: its settings are kept ---
$oldRoots = @()
foreach ($n in @($TaskName, 'StreamHub')) {
  $tk = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
  if ($tk) {
    $wd = $tk.Actions[0].WorkingDirectory
    if ($wd) { $oldRoots += $wd }
    Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
  }
}
Start-Sleep -Seconds 3
if ($TaskName -ne 'StreamHub') {                    # older versions used the task name "StreamHub": remove it so only one copy runs
  if (Get-ScheduledTask -TaskName 'StreamHub' -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName 'StreamHub' -Confirm:$false
    Write-Host 'Removed the old "StreamHub" scheduled task (replaced by Natkom Streamer).'
  }
  Get-NetFirewallRule -DisplayName 'StreamHub ffmpeg*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
# HTTPS is remembered: running the installer again without -Https keeps the earlier choice. Use -NoHttps to turn it off.
if (-not $Https -and -not $NoHttps) {
  try { $prev = Get-Content (Join-Path $base 'install.json') -Raw -ErrorAction Stop | ConvertFrom-Json; if ($prev.https) { $Https = [switch]$true } } catch { }
}
if ($NoHttps) { $Https = [switch]$false }
$scheme = if ($Https) { 'https' } else { 'http' }
if ($Https -and $PSVersionTable.PSVersion.Major -lt 6) {   # Windows PowerShell 5.1: accept our own self-signed certificate for the local health check, and use TLS 1.2
  if (-not ('TrustOwnCert' -as [type])) { Add-Type -TypeDefinition 'using System.Net; using System.Security.Cryptography.X509Certificates; public class TrustOwnCert : ICertificatePolicy { public bool CheckValidationResult(ServicePoint s, X509Certificate c, WebRequest r, int p) { return true; } }' }
  [Net.ServicePointManager]::CertificatePolicy = New-Object TrustOwnCert
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) { throw "Port $Port is in use. Close any window where you ran 'npm start' (Ctrl+C), then run this again." }

# --- folders: only Administrators and the system may read them (the data holds password hashes and the login secret) ---
New-Item -ItemType Directory -Force -Path $base | Out-Null
& icacls $base /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
New-Item -ItemType Directory -Force -Path $app, $dataDir, $logDir | Out-Null

# --- keep the existing configuration: copy it from the folder it lived in, but never over a configuration that is already here ---
$dbNew = Join-Path $dataDir 'db.json'
if (-not (Test-Path $dbNew)) {
  $cands = @((Join-Path $src 'data'))
  foreach ($r in $oldRoots) { $cands += (Join-Path $r 'data') }
  foreach ($c in $cands) {
    $f = Join-Path $c 'db.json'
    if ((Test-Path $f) -and ((Get-Item $f).Length -gt 0)) {
      Copy-Item -Path (Join-Path $c '*') -Destination $dataDir -Recurse -Force
      Write-Host "Kept your existing streams and users: copied them from ${c} to ${dataDir}" -ForegroundColor Green
      break
    }
  }
}

# --- install a private copy of the program ---
if ((Resolve-Path $src).Path.TrimEnd('\') -ne (Resolve-Path $app).Path.TrimEnd('\')) {
  Write-Host "Copying the program to $app ..."
  & robocopy $src $app /MIR /XD '.git' '.github' 'data' 'logs' 'node_modules' /XF 'config.json' /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying the program files failed (robocopy exit code $LASTEXITCODE)." }
}
foreach ($f in $required) {
  if (-not (Test-Path (Join-Path $app $f))) { throw "The installed copy is incomplete: $f is missing in $app." }
}
Write-Host 'Installing the program libraries (npm install)...'
Push-Location $app
try { & npm.cmd install --omit=dev --no-audit --no-fund; $code = $LASTEXITCODE } finally { Pop-Location }
if ($code -ne 0) { throw 'npm install failed. Check the internet connection, then run this again.' }

# --- settings read by the supervisor (and by status / uninstall) ---
$cfg = @{ ffmpeg = $ff; port = $Port; https = [bool]$Https; maintHour = $MaintHour; maintRestart = [bool]$DailyRestart; memLimitMb = 1024; appDir = $app; dataDir = $dataDir; logDir = $logDir }
$json = $cfg | ConvertTo-Json
Set-Content -Path (Join-Path $app 'service\config.json') -Value $json -Encoding UTF8
Set-Content -Path (Join-Path $base 'install.json') -Value $json -Encoding UTF8

# --- Windows Firewall: a SYSTEM service cannot show the "Allow access?" pop-up, so allow ffmpeg explicitly (inbound SRT/UDP/RTMP/HLS) ---
Get-NetFirewallRule -DisplayName "$TaskName ffmpeg*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "$TaskName ffmpeg (inbound streams)" -Direction Inbound -Action Allow -Program $ff -Profile Any | Out-Null

# --- the scheduled task: at boot, as SYSTEM, unlimited run time, auto-restart ---
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + (Join-Path $app 'service\supervisor.js') + '"') -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -AtStartup
$trigger.Delay = 'PT30S'                                   # give the network cards 30 s to get their IPs
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description 'Natkom Streamer streaming relay (auto-start, auto-restart, daily maintenance)' | Out-Null

if ($KeepAwake) {
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  Write-Host 'Sleep and hibernate disabled on AC power.'
}

Start-ScheduledTask -TaskName $TaskName
Write-Host 'Starting Natkom Streamer...'
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  Start-Sleep -Seconds 1
  try { $r = Invoke-WebRequest -Uri "${scheme}://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true } } catch { }
}
$login = $false
if ($ok) {
  try { $r = Invoke-WebRequest -Uri "${scheme}://127.0.0.1:$Port/login.html" -UseBasicParsing -TimeoutSec 5; if ($r.StatusCode -eq 200) { $login = $true } } catch { }
}
Write-Host ''
if ($ok -and $login) {
  Write-Host "Natkom Streamer is running:  ${scheme}://localhost:$Port" -ForegroundColor Green
  Write-Host 'It starts automatically at every boot and restarts itself if it stops.'
  Write-Host 'Streams you have started (Start button) resume automatically after a reboot.'
  Write-Host "Your streams and users : $dataDir   (kept when you update, re-install or delete the downloaded folder)"
  Write-Host "Program copy           : $app"
  Write-Host "Logs                   : $logDir"
  Write-Host ("Daily maintenance      : " + $(if ($MaintHour -ge 0) { "$MaintHour`:00" } else { 'off' }) + $(if ($DailyRestart) { ' + server restart' } else { '' }))
  Write-Host 'To update later: git pull, then run install.cmd again.'
} elseif ($ok) {
  Write-Warning "The server runs but the login page is not served. Look at the newest file in $logDir"
} else {
  Write-Warning "Natkom Streamer did not answer on port $Port within 30 s. Look at the newest file in $logDir"
}
