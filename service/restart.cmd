@echo off
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -Command "Stop-ScheduledTask -TaskName NatkomStreamer; Start-Sleep 3; Start-ScheduledTask -TaskName NatkomStreamer; Write-Host \"Natkom Streamer restarted. Streams that were running resume automatically.\""
echo.
pause
