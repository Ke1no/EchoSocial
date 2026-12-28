@echo off
setlocal
title EchoSocial
echo Starting EchoSocial. Keep this window open.
echo When ready, visit http://127.0.0.1:3002
cd /d "%~dp0" || (
  echo Cannot open the EchoSocial project directory.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS and try again.
  pause
  exit /b 1
)
if not exist frontend\node_modules\next\dist\bin\next (
  echo Installing frontend dependencies. This may take a few minutes.
  call npm ci --prefix frontend
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node scripts\start.mjs --open
if errorlevel 1 (
  echo EchoSocial could not start. Check the message above.
  pause
  exit /b 1
)
