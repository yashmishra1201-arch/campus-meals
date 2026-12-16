@echo off
title Campus Midnight Kitchen - local prototype
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node 18+ from https://nodejs.org and try again.
  pause
  exit /b 1
)
echo Starting Campus Midnight Kitchen on http://localhost:4173 ...
npm.cmd run start
pause
