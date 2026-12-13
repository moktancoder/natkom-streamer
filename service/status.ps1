<# Shows whether Natkom Streamer is running, its health, where the settings are, and the newest log lines. #>
param([string]$TaskName = 'NatkomStreamer')
$base = Join-Path $env:ProgramData 'NatkomStreamer'
$scheme = 'http'; $port = 5131; $dataDir = Join-Path $base 'data'; $logDir = Join-Path $base 'logs'; $ffExe = $null
$cfgFile = Join-Path $base 'install.json'
if (Test-Path $cfgFile) {
  $c = Get-Content $cfgFile -Raw | ConvertFrom-Json
  if ($c.port) { $port = $c.port }
  if ($c.https) {
    $scheme = 'https'
    if ($PSVersionTable.PSVersion.Major -lt 6) {
      if (-not ('TrustOwnCert' -as [type])) { Add-Type -TypeDefinition 'using System.Net; using System.Security.Cryptography.X509Certificates; public class TrustOwnCert : ICertificatePolicy { public bool CheckValidationResult(ServicePoint s, X509Certificate c, WebRequest r, int p) { return true; } }' }
      [Net.ServicePointManager]::CertificatePolicy = New-Object TrustOwnCert
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }
  }
  if ($c.dataDir) { $dataDir = $c.dataDir }
  if ($c.logDir) { $logDir = $c.logDir }
  $ffExe = $c.ffmpeg
}
$t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $t) { Write-Host 'Natkom Streamer service is NOT installed (run install.cmd).' -ForegroundColor Yellow; return }
$info = Get-ScheduledTaskInfo -TaskName $TaskName
Write-Host "Task state      : $($t.State)"
Write-Host "Last run        : $($info.LastRunTime)   (result $($info.LastTaskResult))"
try {
  $h = Invoke-RestMethod -Uri "${scheme}://127.0.0.1:$port/healthz" -TimeoutSec 3
  Write-Host "Server          : RUNNING on ${scheme}://localhost:$port  (uptime $($h.uptime) s, $($h.streams) stream(s) active)" -ForegroundColor Green
  if ($h.web -eq $false) { Write-Host 'Web files        : MISSING - install again from a complete copy (install.cmd)' -ForegroundColor Red } else { Write-Host 'Web files        : ok' }
} catch { Write-Host "Server          : NOT answering on port $port" -ForegroundColor Red }
$db = Join-Path $dataDir 'db.json'
if (Test-Path $db) {
  $f = Get-Item $db
  $nb = @(Get-ChildItem (Join-Path $dataDir 'backups') -Filter 'db-*.json' -ErrorAction SilentlyContinue).Count
  Write-Host "Settings        : $db  ($($f.Length) bytes, saved $($f.LastWriteTime), $nb daily backup(s))"
} else { Write-Host "Settings        : $db  NOT FOUND (a new empty configuration will be created on first start)" -ForegroundColor Yellow }
$n = @(Get-Process ffmpeg -ErrorAction SilentlyContinue).Count
Write-Host "ffmpeg processes: $n"
$log = Get-ChildItem $logDir -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($log) { Write-Host "`nNewest log: $($log.FullName)"; Get-Content $log.FullName -Tail 25 }
