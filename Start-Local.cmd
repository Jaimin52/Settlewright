@echo off
setlocal
cd /d "%~dp0"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24 || (a===24 && b>=14) ? 0 : 1)"
if errorlevel 1 (
 echo Install Node.js 24.14 or newer from https://nodejs.org/
 pause
 exit /b 1
)
set "PORT=4280"
set "RF_OPEN=1"
echo Local SQLite mode. Keep this window open. Press Ctrl+C to stop.
node server.ts --local
if errorlevel 1 pause
