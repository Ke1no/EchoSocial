@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS and try again.
  pause
  exit /b 1
)
if not exist frontend\node_modules\next\dist\bin\next (
  call npm ci --prefix frontend
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node scripts\start.mjs --open
if errorlevel 1 pause
