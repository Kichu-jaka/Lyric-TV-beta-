@echo off
setlocal
set "APP_DIR=%~dp0"
set "PORT=41937"

echo Starting LyricTV...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$up = $false; try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/state' -TimeoutSec 1 -UseBasicParsing; if ($r.StatusCode -eq 200) { $up = $true } } catch {}; " ^
  "if (-not $up) { Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"%APP_DIR%server.ps1\"','-Port','%PORT%' -WindowStyle Hidden } else { " ^
  "  $edge = \"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe\"; if (!(Test-Path $edge)) { $edge = \"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe\" }; " ^
  "  if (Test-Path $edge) { Start-Process $edge -ArgumentList '--app=http://127.0.0.1:%PORT%/','--window-size=1440,860' } else { Start-Process 'http://127.0.0.1:%PORT%/' } " ^
  "}"
exit /b 0
