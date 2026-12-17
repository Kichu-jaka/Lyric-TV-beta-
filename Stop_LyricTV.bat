@echo off
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:41937/api/shutdown' -Method Post -TimeoutSec 2 | Out-Null; Write-Host 'LyricTV stopped.' } catch { Write-Host 'LyricTV is not running.' }"
timeout /t 2 >nul
