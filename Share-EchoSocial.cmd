@echo off
setlocal
chcp 65001 >nul
title EchoSocial - Private preview
cd /d "%~dp0" || exit /b 1
echo Starting EchoSocial private preview. Keep this window open.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is required.
  pause
  exit /b 1
)
node scripts\share\start.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
