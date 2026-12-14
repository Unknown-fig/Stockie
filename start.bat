@echo off
setlocal
title Stockie
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js 20 or newer is required.
  echo   Install it from https://nodejs.org, then run this file again.
  echo.
  pause
  exit /b 1
)

echo.
echo   STOCKIE  -  market structure terminal
echo   http://127.0.0.1:4180
echo.
echo   Press Ctrl+C to stop.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 90;$i++){try{$r=Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:4180/api/health' -TimeoutSec 2; if($r.StatusCode -eq 200){Start-Process 'http://127.0.0.1:4180'; break}}catch{}; Start-Sleep -Seconds 1}"
node server/index.js

echo.
echo   Server stopped.
pause
