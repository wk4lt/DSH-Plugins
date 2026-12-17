@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 LTS first.
  pause
  exit /b 1
)
start "" /b powershell.exe -NoProfile -Command "Start-Sleep -Seconds 1; $port = if ($env:PORT) { $env:PORT } else { '3900' }; Start-Process ('http://127.0.0.1:' + [int]$port + '/')"
node services/project-config-mcp/server.js
pause
